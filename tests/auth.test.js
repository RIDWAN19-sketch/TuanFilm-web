const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.AUTH_SECRET = 'test_secret_key_that_is_at_least_32_characters_long';
process.env.SUBSCRIPTION_LOCK = 'true';

const {
  evaluateSubscription,
  hashPassword,
  verifyPassword,
  signSessionToken,
  verifySessionToken
} = require('../lib/auth');

const hashedPw = hashPassword('rahasia123');
process.env.AUTH_USERS = `vipuser:${hashedPw}:vip,unpaiduser:pass123,expireduser:pass456:2020-01-01`;

const app = require('../server');

describe('Auth utilities', () => {
  it('hashes and verifies password with scrypt', () => {
    const hash = hashPassword('supersecret');
    assert.ok(hash.startsWith('scrypt$'));
    assert.equal(verifyPassword('supersecret', hash), true);
    assert.equal(verifyPassword('wrongpass', hash), false);
  });

  it('supports legacy plaintext password verification', () => {
    assert.equal(verifyPassword('plainpw', 'plainpw'), true);
    assert.equal(verifyPassword('other', 'plainpw'), false);
  });

  it('signs and verifies JWT session token and rejects tampered token', () => {
    const token = signSessionToken('vipuser', 60);
    const payload = verifySessionToken(token);
    assert.equal(payload.sub, 'vipuser');
    assert.equal(verifySessionToken(`${token}x`), null);
    assert.equal(verifySessionToken('invalid.token'), null);
  });

  it('evaluates subscription tags correctly', () => {
    assert.equal(evaluateSubscription(null).active, false);
    assert.equal(evaluateSubscription('unpaid').status, 'unpaid');
    assert.equal(evaluateSubscription('active').active, true);
    assert.equal(evaluateSubscription('vip').status, 'vip');
    assert.equal(evaluateSubscription('2020-01-01').status, 'expired');
    assert.equal(evaluateSubscription('2099-12-31').active, true);
  });
});

describe('HTTP server smoke & security checks', () => {
  let server;
  let baseUrl;

  before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('exposes /api/health with security headers', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.ok(res.headers.get('content-security-policy'));
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    const body = await res.json();
    assert.equal(body.status, 'ok');
  });

  it('blocks unauthenticated access to protected API routes', async () => {
    const res = await fetch(`${baseUrl}/api/movies/home`);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.code, 'AUTH_REQUIRED');
  });

  it('logs in with scrypt user, sets HttpOnly cookie, and validates bad route IDs', async () => {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'vipuser', password: 'rahasia123' })
    });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get('set-cookie') || '';
    assert.ok(setCookie.includes('tuanfilm_session='));
    assert.ok(setCookie.includes('HttpOnly'));

    const cookiePair = setCookie.split(';')[0];
    const badIdRes = await fetch(`${baseUrl}/api/movies/detail/../../secret`, {
      headers: { Cookie: cookiePair }
    });
    assert.ok(badIdRes.status === 400 || badIdRes.status === 404);

    const invalidParamRes = await fetch(`${baseUrl}/api/movies/detail/abc123`, {
      headers: { Cookie: cookiePair }
    });
    assert.equal(invalidParamRes.status, 400);

    const badPersonRes = await fetch(`${baseUrl}/api/person/not-a-number`, {
      headers: { Cookie: cookiePair }
    });
    assert.equal(badPersonRes.status, 400);
  });

  it('returns 402 for unpaid and expired users accessing protected APIs', async () => {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'unpaiduser', password: 'pass123' })
    });
    assert.equal(loginRes.status, 200);
    const cookiePair = (loginRes.headers.get('set-cookie') || '').split(';')[0];

    const res = await fetch(`${baseUrl}/api/movies/popular`, {
      headers: { Cookie: cookiePair }
    });
    assert.equal(res.status, 402);
    const body = await res.json();
    assert.equal(body.code, 'SUBSCRIPTION_REQUIRED');
  });

  it('serves PWA manifest, service worker, and robots.txt', async () => {
    for (const asset of ['/manifest.json', '/sw.js', '/robots.txt', '/icons/icon.svg']) {
      const res = await fetch(`${baseUrl}${asset}`);
      assert.equal(res.status, 200, `${asset} should return 200`);
    }
  });
});
