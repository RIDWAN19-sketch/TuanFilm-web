const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Muat file .env secara opsional untuk development lokal
(function loadLocalEnv() {
  try {
    const envPath = path.join(__dirname, '..', '.env');
    if (!fs.existsSync(envPath)) return;
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch {
    // Abaikan jika .env tidak tersedia
  }
})();

const SESSION_COOKIE_NAME = 'tuanfilm_session';
const TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 hari
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 25;
const LOGIN_MAP_MAX_SIZE = 5000;

function isProdEnv() {
  return process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';
}

let warnedDefaultUsers = false;
let warnedMissingSecret = false;
let ephemeralSecret = null;

function getRawUsersConfig() {
  const raw = String(process.env.AUTH_USERS || '').trim();
  if (raw) return raw;

  if (isProdEnv()) {
    if (!warnedDefaultUsers) {
      warnedDefaultUsers = true;
      console.error('[Auth] KRITIS: AUTH_USERS belum disetel di produksi. Semua login dinonaktifkan.');
    }
    return '';
  }

  if (!warnedDefaultUsers) {
    warnedDefaultUsers = true;
    console.warn('[Auth] AUTH_USERS belum disetel — mode lokal memakai akun default (admin / tuanfilm123).');
  }
  return 'admin:tuanfilm123';
}

function evaluateSubscription(planTag = null) {
  if (String(process.env.SUBSCRIPTION_LOCK || '').trim().toLowerCase() === 'false') {
    return { active: true, status: 'active', expiresAt: null, daysLeft: null };
  }
  if (!planTag) {
    return { active: false, status: 'unpaid', expiresAt: null, daysLeft: 0 };
  }
  const normalized = String(planTag).trim().toLowerCase();
  if (normalized === 'active' || normalized === 'paid' || normalized === 'vip') {
    return { active: true, status: normalized === 'vip' ? 'vip' : 'active', expiresAt: null, daysLeft: null };
  }
  if (normalized === 'unpaid' || normalized === 'expired') {
    return { active: false, status: normalized, expiresAt: null, daysLeft: 0 };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    const endOfDayMs = new Date(`${normalized}T23:59:59+07:00`).getTime();
    if (!Number.isNaN(endOfDayMs)) {
      const diffMs = endOfDayMs - Date.now();
      const active = diffMs >= 0;
      const daysLeft = active ? Math.max(1, Math.ceil(diffMs / (24 * 60 * 60 * 1000))) : 0;
      return {
        active,
        status: active ? 'active' : 'expired',
        expiresAt: normalized,
        daysLeft
      };
    }
  }
  return { active: false, status: 'unpaid', expiresAt: null, daysLeft: 0 };
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(inputPassword, storedPassword) {
  const stored = String(storedPassword || '');
  if (stored.startsWith('scrypt$')) {
    const parts = stored.split('$');
    if (parts.length !== 3) return false;
    const [, salt, hexHash] = parts;
    if (!salt || !hexHash) return false;
    try {
      const expectedBuf = Buffer.from(hexHash, 'hex');
      if (!expectedBuf.length) return false;
      const actualBuf = crypto.scryptSync(String(inputPassword), salt, expectedBuf.length);
      return crypto.timingSafeEqual(actualBuf, expectedBuf);
    } catch {
      return false;
    }
  }
  return safeEqualText(inputPassword, stored);
}

function getConfiguredUsers() {
  const raw = getRawUsersConfig();
  const users = new Map();
  if (!raw) return users;

  for (const part of raw.split(',')) {
    const entry = part.trim();
    const colonIdx = entry.indexOf(':');
    if (colonIdx <= 0) continue;

    const username = entry.slice(0, colonIdx).trim();
    const rest = entry.slice(colonIdx + 1).trim();
    if (!username || !rest) continue;

    let password = rest;
    let planTag = null;
    const lastColonIdx = rest.lastIndexOf(':');
    if (lastColonIdx > 0) {
      const maybeTag = rest.slice(lastColonIdx + 1).trim();
      if (/^(\d{4}-\d{2}-\d{2}|unpaid|expired|active|paid|vip)$/i.test(maybeTag)) {
        password = rest.slice(0, lastColonIdx).trim();
        planTag = maybeTag;
      }
    }

    if (!password) continue;
    users.set(username.toLowerCase(), {
      username,
      password,
      subscription: evaluateSubscription(planTag)
    });
  }

  return users;
}

function getSigningSecret() {
  const envSecret = String(process.env.AUTH_SECRET || '').trim();
  if (envSecret && envSecret.length >= 16) return envSecret;

  if (!warnedMissingSecret) {
    warnedMissingSecret = true;
    console.warn(
      '[Auth] AUTH_SECRET belum disetel atau kurang dari 16 karakter. Menggunakan kunci acak sementara per instance — setel AUTH_SECRET (>=32 karakter) di Vercel agar sesi tidak ter-logout saat redeploy/cold start.'
    );
  }
  if (!ephemeralSecret) {
    ephemeralSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralSecret;
}

function safeEqualText(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a)).digest();
  const hashB = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

function signSessionToken(username, expiresInSeconds = TOKEN_TTL_SECONDS) {
  const secret = getSigningSecret();
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify({ sub: username, iat: now, exp: now + expiresInSeconds }));
  const data = `${header}.${body}`;
  const sig = base64UrlEncode(crypto.createHmac('sha256', secret).update(data).digest());
  return `${data}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [header, body, sig] = parts;
  const secret = getSigningSecret();
  const expectedSig = base64UrlEncode(crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest());

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const headerObj = JSON.parse(base64UrlDecode(header));
    if (headerObj?.alg !== 'HS256' || headerObj?.typ !== 'JWT') return null;
    const payload = JSON.parse(base64UrlDecode(body));
    const now = Math.floor(Date.now() / 1000);
    if (!payload.sub || !payload.exp || payload.exp <= now) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader = '') {
  const result = {};
  if (!cookieHeader) return result;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function isSecureRequest(req) {
  return Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https' || isProdEnv());
}

function setSessionCookie(res, token, req) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${TOKEN_TTL_SECONDS}`
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res, req) {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    'Max-Age=0'
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

const loginAttempts = new Map();

function pruneLoginAttempts(now = Date.now()) {
  for (const [key, entry] of loginAttempts.entries()) {
    if (now > entry.resetAt) loginAttempts.delete(key);
  }
  while (loginAttempts.size > LOGIN_MAP_MAX_SIZE) {
    const oldestKey = loginAttempts.keys().next().value;
    if (oldestKey === undefined) break;
    loginAttempts.delete(oldestKey);
  }
}

function checkLoginRateLimit(req, res) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  const now = Date.now();

  if (loginAttempts.size > 200) pruneLoginAttempts(now);

  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return true;
  }
  entry.count += 1;
  if (entry.count > LOGIN_MAX_ATTEMPTS) {
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(429).json({ error: 'Terlalu banyak percobaan login. Silakan coba lagi beberapa menit.' });
    return false;
  }
  return true;
}

function resetLoginRateLimit(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  loginAttempts.delete(ip);
}

function extractSessionToken(req) {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) return cookies[SESSION_COOKIE_NAME];

  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

function requireAuth(req, res, next) {
  const token = extractSessionToken(req);
  const payload = verifySessionToken(token);
  if (!payload) {
    return res.status(401).json({
      error: 'Silakan login terlebih dahulu untuk mengakses fitur ini.',
      code: 'AUTH_REQUIRED'
    });
  }

  const matched = getConfiguredUsers().get(String(payload.sub).toLowerCase());
  if (!matched) {
    return res.status(401).json({
      error: 'Akun tidak lagi aktif. Silakan login kembali.',
      code: 'AUTH_REQUIRED'
    });
  }

  if (!matched.subscription.active) {
    return res.status(402).json({
      error: 'Wajib berlangganan 1 bulan (Rp 30.000) via QRIS untuk mengakses tayangan.',
      code: 'SUBSCRIPTION_REQUIRED',
      subscription: matched.subscription
    });
  }

  req.user = { username: matched.username, subscription: matched.subscription };
  next();
}

function handleLogin(req, res) {
  if (!checkLoginRateLimit(req, res)) return;

  const usernameInput = String(req.body?.username || '').trim();
  const passwordInput = String(req.body?.password || '');

  if (!usernameInput || !passwordInput) {
    return res.status(400).json({ error: 'Username dan password wajib diisi.' });
  }
  if (usernameInput.length > 64 || passwordInput.length > 256) {
    return res.status(400).json({ error: 'Format username atau password tidak valid.' });
  }

  const users = getConfiguredUsers();
  if (users.size === 0) {
    return res.status(503).json({ error: 'Konfigurasi akun server belum tersedia. Hubungi admin.' });
  }

  const matched = users.get(usernameInput.toLowerCase());
  if (!matched || !verifyPassword(passwordInput, matched.password)) {
    return res.status(401).json({ error: 'Username atau password salah.' });
  }

  resetLoginRateLimit(req);
  const token = signSessionToken(matched.username);
  setSessionCookie(res, token, req);
  res.json({
    user: {
      username: matched.username,
      subscription: matched.subscription
    }
  });
}

function handleLogout(req, res) {
  clearSessionCookie(res, req);
  res.json({ ok: true });
}

function handleMe(req, res) {
  const token = extractSessionToken(req);
  const payload = verifySessionToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'Belum login', code: 'AUTH_REQUIRED' });
  }

  const matched = getConfiguredUsers().get(String(payload.sub).toLowerCase());
  if (!matched) {
    clearSessionCookie(res, req);
    return res.status(401).json({ error: 'Akun tidak ditemukan', code: 'AUTH_REQUIRED' });
  }

  res.json({
    user: {
      username: matched.username,
      subscription: matched.subscription
    }
  });
}

function handleSubscriptionInfo(req, res) {
  const rawWa = String(process.env.ADMIN_WHATSAPP || '').replace(/[^\d]/g, '');
  res.json({
    price: 30000,
    priceFormatted: 'Rp 30.000',
    durationLabel: '1 Bulan (30 Hari)',
    merchantName: 'RDWN',
    nmid: 'ID1026538863709',
    qrisImage: '/qris-rdwn.jpg',
    whatsappNumber: rawWa
  });
}

module.exports = {
  isProdEnv,
  evaluateSubscription,
  hashPassword,
  verifyPassword,
  signSessionToken,
  verifySessionToken,
  requireAuth,
  handleLogin,
  handleLogout,
  handleMe,
  handleSubscriptionInfo
};
