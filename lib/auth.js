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
const IS_PROD_ENV = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';

let warnedDefaultUsers = false;

function getRawUsersConfig() {
  const raw = String(process.env.AUTH_USERS || '').trim();
  if (raw) return raw;
  if (!warnedDefaultUsers) {
    warnedDefaultUsers = true;
    console.warn('[Auth] AUTH_USERS belum disetel — memakai akun default (admin / tuanfilm123).');
  }
  return 'admin:tuanfilm123';
}

function getConfiguredUsers() {
  const raw = getRawUsersConfig();
  const users = new Map();

  for (const part of raw.split(',')) {
    const entry = part.trim();
    const colonIdx = entry.indexOf(':');
    if (colonIdx <= 0) continue;

    const username = entry.slice(0, colonIdx).trim();
    const password = entry.slice(colonIdx + 1).trim();
    if (!username || !password) continue;

    users.set(username.toLowerCase(), { username, password });
  }

  return users;
}

function getSigningSecret() {
  const envSecret = String(process.env.AUTH_SECRET || '').trim();
  if (envSecret) return envSecret;
  // Derivasi deterministik agar konsisten di seluruh instance serverless Vercel
  return crypto
    .createHash('sha256')
    .update(`tuanfilm-stateless-session:${getRawUsersConfig()}`)
    .digest('hex');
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
  return Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https' || IS_PROD_ENV);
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
function checkLoginRateLimit(req, res) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const maxAttempts = 25;

  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + windowMs });
    return true;
  }
  entry.count += 1;
  if (entry.count > maxAttempts) {
    res.status(429).json({ error: 'Terlalu banyak percobaan login. Silakan coba lagi beberapa menit.' });
    return false;
  }
  return true;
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
  req.user = { username: payload.sub };
  next();
}

function handleLogin(req, res) {
  if (!checkLoginRateLimit(req, res)) return;

  const usernameInput = String(req.body?.username || '').trim();
  const passwordInput = String(req.body?.password || '');

  if (!usernameInput || !passwordInput) {
    return res.status(400).json({ error: 'Username dan password wajib diisi.' });
  }

  const users = getConfiguredUsers();
  const matched = users.get(usernameInput.toLowerCase());
  if (!matched || !safeEqualText(passwordInput, matched.password)) {
    return res.status(401).json({ error: 'Username atau password salah.' });
  }

  const token = signSessionToken(matched.username);
  setSessionCookie(res, token, req);
  res.json({ user: { username: matched.username } });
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
  res.json({ user: { username: payload.sub } });
}

module.exports = {
  requireAuth,
  handleLogin,
  handleLogout,
  handleMe
};
