const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const {
  classifyEmbedResponse,
  pickRecommendedServerIndex,
  checkAllEmbedSources
} = require('../lib/embedChecker');

describe('embedChecker classifyEmbedResponse', () => {
  it('classifies VidLink Pro healthy vs 500 error', () => {
    const src = { label: 'Server 1 (VidLink Pro)', url: 'https://vidlink.pro/movie/550' };
    const ok = classifyEmbedResponse(src, { httpStatus: 200, html: '<html><title>VidLink</title>' + 'a'.repeat(15000) + '</html>' });
    assert.equal(ok.status, 'available');
    assert.equal(ok.available, true);

    const err = classifyEmbedResponse(src, { httpStatus: 500, html: '<html><title>VidLink</title></html>' });
    assert.equal(err.status, 'unavailable');
    assert.equal(err.available, false);
  });

  it('classifies AutoEmbed available vs 404 Media not found', () => {
    const src = { label: 'Server 8 (AutoEmbed)', url: 'https://autoembed.me/movie/tmdb/550' };
    const ok = classifyEmbedResponse(src, { httpStatus: 200, html: '<html><title>Watch Movie 550 — AutoEmbed</title></html>' });
    assert.equal(ok.status, 'available');

    const missing = classifyEmbedResponse(src, { httpStatus: 404, html: '<html><title>Media not found</title></html>' });
    assert.equal(missing.status, 'unavailable');
  });

  it('classifies 2Embed real title vs generic fallback', () => {
    const src = { label: 'Server 7 (2Embed)', url: 'https://www.2embed.cc/embed/550' };
    const ok = classifyEmbedResponse(src, { httpStatus: 200, html: '<html><title>Fight Club (1999)</title></html>' });
    assert.equal(ok.status, 'available');

    const fallback = classifyEmbedResponse(src, { httpStatus: 200, html: '<html><title>2Embed.cc - Player</title></html>' });
    assert.equal(fallback.status, 'unavailable');
  });

  it('classifies MultiEmbed TMDB available vs missing, and IMDb as online', () => {
    const tmdbSrc = { label: 'Server 2 (MultiEmbed)', url: 'https://multiembed.mov/?video_id=550&tmdb=1' };
    const ok = classifyEmbedResponse(tmdbSrc, {
      httpStatus: 200,
      finalUrl: 'https://streamingnow.mov/?play=abc',
      html: '<html><title>Streaming...</title>' + 'x'.repeat(60000) + '</html>'
    });
    assert.equal(ok.status, 'available');

    const missing = classifyEmbedResponse(tmdbSrc, {
      httpStatus: 200,
      finalUrl: 'https://streamingnow.mov/?play=xyz',
      html: "<html><title>Streaming...</title>Not Found! This video doesn't exist.</html>"
    });
    assert.equal(missing.status, 'unavailable');

    const imdbSrc = { label: 'Server 9 (MultiEmbed IMDb)', url: 'https://multiembed.mov/?video_id=tt0137523' };
    const imdbOk = classifyEmbedResponse(imdbSrc, {
      httpStatus: 200,
      finalUrl: 'https://streamingnow.mov/?play=imdb',
      html: '<html><title>Streaming...</title>' + 'x'.repeat(60000) + '</html>'
    });
    assert.equal(imdbOk.status, 'online');
  });

  it('treats SPA shells as online, 403 as unknown, timeout as unknown, and network error as unavailable', () => {
    const spa = { label: 'Server 3 (EmbedWave)', url: 'https://embedwave.cc/embed/movie/550' };
    assert.equal(classifyEmbedResponse(spa, { httpStatus: 200, html: '<html><title>Embed</title></html>' }).status, 'online');
    assert.equal(classifyEmbedResponse(spa, { httpStatus: 403, html: 'cf' }).status, 'unknown');
    assert.equal(classifyEmbedResponse(spa, { error: Object.assign(new Error('Aborted'), { name: 'AbortError' }) }).status, 'unknown');
    assert.equal(classifyEmbedResponse(spa, { error: new Error('ENOTFOUND') }).status, 'unavailable');
  });
});

describe('embedChecker pickRecommendedServerIndex & checkAllEmbedSources', () => {
  it('picks first available server and skips unavailable preferred server', () => {
    const list = [
      { label: 'S1', status: 'unavailable' },
      { label: 'S2', status: 'online' },
      { label: 'S3', status: 'available' },
      { label: 'S4', status: 'available' }
    ];
    assert.equal(pickRecommendedServerIndex(list), 2);
    assert.equal(pickRecommendedServerIndex(list, 'S1'), 2);
    assert.equal(pickRecommendedServerIndex(list, 'S4'), 3);
  });

  it('falls back to online then unknown when none are confirmed available', () => {
    assert.equal(
      pickRecommendedServerIndex([
        { label: 'S1', status: 'unavailable' },
        { label: 'S2', status: 'unknown' },
        { label: 'S3', status: 'online' }
      ]),
      2
    );
    assert.equal(
      pickRecommendedServerIndex([
        { label: 'S1', status: 'unavailable' },
        { label: 'S2', status: 'unknown' }
      ]),
      1
    );
  });

  it('probes sources in parallel via injected fetchImpl', async () => {
    const sources = [
      { label: 'Server 1 (VidLink Pro)', url: 'https://vidlink.pro/movie/550' },
      { label: 'Server 7 (2Embed)', url: 'https://www.2embed.cc/embed/550' },
      { label: 'Server 3 (EmbedWave)', url: 'https://embedwave.cc/embed/movie/550' }
    ];
    const mockFetch = async (url) => {
      if (url.includes('vidlink.pro')) {
        return new Response('<html><title>VidLink</title></html>', { status: 500 });
      }
      if (url.includes('2embed.cc')) {
        return new Response('<html><title>Fight Club (1999)</title></html>', { status: 200 });
      }
      return new Response('<html><title>EmbedWave</title></html>', { status: 200 });
    };

    const result = await checkAllEmbedSources(sources, { fetchImpl: mockFetch, timeoutMs: 2000 });
    assert.equal(result.recommendedIndex, 1);
    assert.equal(result.availableCount, 1);
    assert.equal(result.onlineCount, 1);
    assert.equal(result.allUnavailable, false);
    assert.equal(result.sources[0].status, 'unavailable');
    assert.equal(result.sources[1].status, 'available');
    assert.equal(result.sources[2].status, 'online');
  });
});

describe('check-servers HTTP endpoint security & validation', () => {
  let server;
  let baseUrl;

  before(async () => {
    process.env.AUTH_SECRET = 'test_secret_key_that_is_at_least_32_characters_long';
    process.env.SUBSCRIPTION_LOCK = 'true';
    const { hashPassword } = require('../lib/auth');
    process.env.AUTH_USERS = `checkeruser:${hashPassword('pw123')}:vip`;
    const app = require('../server');
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('requires auth and validates IDs on check-servers routes', async () => {
    const unauth = await fetch(`${baseUrl}/api/movies/check-servers/550`);
    assert.equal(unauth.status, 401);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'checkeruser', password: 'pw123' })
    });
    assert.equal(loginRes.status, 200);
    const cookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];

    const badMovie = await fetch(`${baseUrl}/api/movies/check-servers/notanid`, { headers: { Cookie: cookie } });
    assert.equal(badMovie.status, 400);

    const badTv = await fetch(`${baseUrl}/api/tv/check-servers/1396/0/1`, { headers: { Cookie: cookie } });
    assert.equal(badTv.status, 400);
  });
});
