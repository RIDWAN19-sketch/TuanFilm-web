const express = require('express');
const path = require('path');
const cors = require('cors');
const {
  isProdEnv,
  requireAuth,
  handleLogin,
  handleLogout,
  handleMe,
  handleSubscriptionInfo
} = require('./lib/auth');
const { checkAllEmbedSources } = require('./lib/embedChecker');
const { getCustomMovieSources } = require('./lib/customMovies');

const app = express();
const PORT = process.env.PORT || 3000;
const IS_PROD = isProdEnv();

app.disable('x-powered-by');
app.set('trust proxy', 1);

// Strict CORS: same-origin + optional ALLOWED_ORIGINS allowlist
const allowedOrigins = new Set(
  String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(o => o.trim())
    .filter(Boolean)
);

app.use(cors({
  origin(origin, callback) {
    // Allow same-origin / server-to-server requests without Origin header
    if (!origin) return callback(null, true);
    if (allowedOrigins.has(origin)) return callback(null, true);
    if (!IS_PROD && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  credentials: true
}));

app.use(express.json({ limit: '64kb' }));

const extraFrameOrigins = String(process.env.CUSTOM_FRAME_ORIGINS || '')
  .split(',')
  .map(o => o.trim())
  .filter((o) => {
    try {
      const parsed = new URL(o);
      return parsed.protocol === 'https:';
    } catch {
      return false;
    }
  })
  .map(o => new URL(o).origin);

// Security Headers
app.use((req, res, next) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  const frameSrc = [
    "'self'",
    'https://www.youtube.com',
    'https://www.youtube-nocookie.com',
    'https://vidlink.pro',
    'https://multiembed.mov',
    'https://embedwave.cc',
    'https://www.vidcore.org',
    'https://vidsrc.sh',
    'https://vidfast.vc',
    'https://www.2embed.cc',
    'https://autoembed.me',
    'https://drive.google.com',
    ...extraFrameOrigins
  ].join(' ');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "frame-ancestors 'self'",
      "script-src 'self' https://cdn.jsdelivr.net",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' https: data: blob:",
      "media-src 'self' https: http: blob:",
      "connect-src 'self' https: http:",
      `frame-src ${frameSrc}`
    ].join('; ')
  );
  if (IS_PROD) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
});

/* ================= HELPER CACHE & VALIDASI ================= */
class TTLCache {
  constructor(maxEntries = 300) {
    this.maxEntries = maxEntries;
    this.store = new Map();
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh recency
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key, value, ttlMs) {
    if (this.store.has(key)) this.store.delete(key);
    this.store.set(key, { value, expiresAt: Date.now() + ttlMs });
    while (this.store.size > this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest === undefined) break;
      this.store.delete(oldest);
    }
  }
}

const tmdbCache = new TTLCache(400);
const iptvCache = new TTLCache(80);
const embedCheckCache = new TTLCache(250);
const inFlightEmbedChecks = new Map();
const TMDB_CACHE_TTL_MS = 5 * 60 * 1000;
const IPTV_COUNTRIES_TTL_MS = 60 * 60 * 1000;
const IPTV_CHANNELS_TTL_MS = 15 * 60 * 1000;
const EMBED_CHECK_TTL_MS = 10 * 60 * 1000;
const EMBED_CHECK_FAIL_TTL_MS = 2 * 60 * 1000;

function parsePositiveInt(raw, fallback = null, max = 100000000) {
  const str = String(raw ?? '').trim();
  if (!/^\d+$/.test(str)) return fallback;
  const num = Number.parseInt(str, 10);
  if (!Number.isSafeInteger(num) || num < 1 || num > max) return fallback;
  return num;
}

function parsePage(raw) {
  return Math.min(parsePositiveInt(raw, 1, 500) || 1, 500);
}

function parseYear(raw) {
  const str = String(raw ?? '').trim();
  if (!/^\d{4}$/.test(str)) return null;
  const year = Number.parseInt(str, 10);
  const maxYear = new Date().getFullYear() + 2;
  return year >= 1900 && year <= maxYear ? year : null;
}

function parseMinRating(raw) {
  const str = String(raw ?? '').trim();
  if (!str) return null;
  const num = Number.parseFloat(str);
  if (!Number.isFinite(num) || num < 0 || num > 10) return null;
  return num;
}

function parseGenreParam(raw) {
  const str = String(raw ?? '').trim();
  return /^\d+(,\d+)*$/.test(str) ? str : '';
}

function parseCountryParam(raw) {
  const str = String(raw ?? '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(str) ? str : '';
}

function parseSearchQuery(raw) {
  return String(raw ?? '').trim().slice(0, 100);
}

const ALLOWED_MOVIE_SORTS = new Set([
  'popularity.desc',
  'vote_average.desc',
  'primary_release_date.desc',
  'primary_release_date.asc',
  'revenue.desc'
]);

const ALLOWED_TV_SORTS = new Set([
  'popularity.desc',
  'vote_average.desc',
  'first_air_date.desc',
  'first_air_date.asc'
]);

function resolveSortBy(raw, mediaType = 'movie') {
  const candidate = String(raw ?? '').trim();
  if (mediaType === 'tv') {
    if (candidate === 'primary_release_date.desc') return 'first_air_date.desc';
    if (candidate === 'primary_release_date.asc') return 'first_air_date.asc';
    return ALLOWED_TV_SORTS.has(candidate) ? candidate : 'popularity.desc';
  }
  return ALLOWED_MOVIE_SORTS.has(candidate) ? candidate : 'popularity.desc';
}

/* ================= HEALTH CHECK ================= */
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    env: IS_PROD ? 'production' : 'development',
    tmdbConfigured: Boolean(String(process.env.TMDB_KEY || '').trim()),
    uptimeSeconds: Math.floor(process.uptime())
  });
});

/* ================= ROUTES AUTENTIKASI & LANGGANAN ================= */
app.post('/api/auth/login', handleLogin);
app.post('/api/auth/logout', handleLogout);
app.get('/api/auth/me', handleMe);
app.get('/api/subscription/info', handleSubscriptionInfo);

// Wajib login & langganan aktif untuk seluruh fitur katalog & TV langsung
app.use(['/api/movies', '/api/tv', '/api/search', '/api/live-tv', '/api/person'], requireAuth);

// TMDB API Config (wajib disetel melalui Environment Variable)
const TMDB_BASE = 'https://api.tmdb.org/3';
const IPTV_COUNTRIES_URL = 'https://iptv-org.github.io/api/countries.json';
const IPTV_COUNTRY_M3U_BASE = 'https://iptv-org.github.io/iptv/countries';

function getTmdbKey() {
  return String(process.env.TMDB_KEY || '').trim();
}

if (!getTmdbKey()) {
  console.warn('[TMDB] TMDB_KEY belum disetel di environment variable. Endpoint katalog film/serial akan mengembalikan HTTP 503 sampai TMDB_KEY diisi.');
}

async function fetchTMDB(endpoint, query = {}, ttlMs = TMDB_CACHE_TTL_MS) {
  const apiKey = getTmdbKey();
  if (!apiKey) {
    const err = new Error('TMDB_KEY belum dikonfigurasi di server.');
    err.statusCode = 503;
    throw err;
  }

  const cleanEntries = Object.entries({ language: 'id-ID', ...query })
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .sort(([a], [b]) => a.localeCompare(b));

  const cacheKey = `${endpoint}?${cleanEntries.map(([k, v]) => `${k}=${v}`).join('&')}`;
  if (ttlMs > 0) {
    const cached = tmdbCache.get(cacheKey);
    if (cached !== undefined) return cached;
  }

  const params = new URLSearchParams({ api_key: apiKey });
  for (const [k, v] of cleanEntries) params.set(k, String(v));

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(`${TMDB_BASE}${endpoint}?${params}`, { signal: controller.signal });
    if (!response.ok) {
      const err = new Error(`HTTP error! status: ${response.status}`);
      err.statusCode = response.status === 404 ? 404 : 502;
      throw err;
    }
    const data = await response.json();
    if (ttlMs > 0) tmdbCache.set(cacheKey, data, ttlMs);
    return data;
  } catch (error) {
    console.error(`[TMDB Error] ${endpoint}:`, error.message);
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

function sendRouteError(res, err, fallbackMsg) {
  const status = err?.statusCode === 503 ? 503 : err?.statusCode === 404 ? 404 : 500;
  res.status(status).json({ error: status === 503 ? err.message : fallbackMsg });
}

/* ================= ROUTES FILM ================= */
app.get('/api/movies/home', async (req, res) => {
  try {
    const page = parsePage(req.query.page);
    const [trending, pop, now, top, up, idMovies, krMovies] = await Promise.all([
      fetchTMDB('/trending/movie/week', { page }),
      fetchTMDB('/movie/popular', { page }),
      fetchTMDB('/movie/now_playing', { page }),
      fetchTMDB('/movie/top_rated', { page }),
      fetchTMDB('/movie/upcoming', { page }),
      fetchTMDB('/discover/movie', { with_origin_country: 'ID', sort_by: 'popularity.desc', page }),
      fetchTMDB('/discover/movie', { with_origin_country: 'KR', sort_by: 'popularity.desc', page })
    ]);

    const filterPoster = (arr) => (arr?.results || []).filter(m => m.poster_path);

    res.json({
      featured: filterPoster(trending).filter(m => m.backdrop_path).slice(0, 5),
      rows: {
        trending: filterPoster(trending),
        popular: filterPoster(pop),
        nowPlaying: filterPoster(now),
        topRated: filterPoster(top),
        upcoming: filterPoster(up),
        indonesia: filterPoster(idMovies),
        korea: filterPoster(krMovies)
      }
    });
  } catch (e) {
    sendRouteError(res, e, 'Gagal memuat film home');
  }
});

app.get('/api/movies/popular', async (req, res) => {
  try {
    res.json(await fetchTMDB('/movie/popular', { page: parsePage(req.query.page) }));
  } catch (e) {
    sendRouteError(res, e, 'Gagal memuat film populer');
  }
});

app.get('/api/movies/now-playing', async (req, res) => {
  try {
    res.json(await fetchTMDB('/movie/now_playing', { page: parsePage(req.query.page) }));
  } catch (e) {
    sendRouteError(res, e, 'Gagal memuat film sedang tayang');
  }
});

app.get('/api/movies/top-rated', async (req, res) => {
  try {
    res.json(await fetchTMDB('/movie/top_rated', { page: parsePage(req.query.page) }));
  } catch (e) {
    sendRouteError(res, e, 'Gagal memuat film top rated');
  }
});

app.get('/api/movies/upcoming', async (req, res) => {
  try {
    res.json(await fetchTMDB('/movie/upcoming', { page: parsePage(req.query.page) }));
  } catch (e) {
    sendRouteError(res, e, 'Gagal memuat film segera tayang');
  }
});

app.get('/api/movies/search', async (req, res) => {
  const q = parseSearchQuery(req.query.q);
  if (!q) return res.json({ page: 1, total_pages: 1, total_results: 0, results: [] });
  try {
    res.json(await fetchTMDB('/search/movie', {
      query: q,
      page: parsePage(req.query.page),
      include_adult: false
    }));
  } catch (e) {
    sendRouteError(res, e, 'Gagal mencari film');
  }
});

app.get('/api/movies/discover', async (req, res) => {
  try {
    const sortBy = resolveSortBy(req.query.sort_by, 'movie');
    const params = {
      page: parsePage(req.query.page),
      sort_by: sortBy,
      include_adult: false
    };
    const genre = parseGenreParam(req.query.genre);
    const country = parseCountryParam(req.query.country);
    const year = parseYear(req.query.year);
    const minRating = parseMinRating(req.query.min_rating);

    if (genre) params.with_genres = genre;
    if (country) params.with_origin_country = country;
    if (year) params.primary_release_year = year;
    if (minRating !== null) params['vote_average.gte'] = minRating;
    if (sortBy === 'vote_average.desc') params['vote_count.gte'] = 100;

    res.json(await fetchTMDB('/discover/movie', params));
  } catch (e) {
    sendRouteError(res, e, 'Gagal filter film');
  }
});

app.get('/api/movies/country/:code', async (req, res) => {
  const code = parseCountryParam(req.params.code);
  if (!code) return res.status(400).json({ error: 'Kode negara tidak valid' });
  try {
    const params = {
      with_origin_country: code,
      page: parsePage(req.query.page),
      sort_by: resolveSortBy(req.query.sort_by, 'movie'),
      include_adult: false
    };
    const genre = parseGenreParam(req.query.genre);
    if (genre) params.with_genres = genre;

    res.json(await fetchTMDB('/discover/movie', params));
  } catch (e) {
    sendRouteError(res, e, 'Gagal memuat film berdasarkan negara');
  }
});

const TV_GENRE_MAP = {
  '28': '10759',
  '12': '10759',
  '14': '10765',
  '878': '10765',
  '27': '9648',
  '53': '80,9648',
  '10749': '18'
};

function mapTvGenre(genre) {
  if (!genre) return '';
  return TV_GENRE_MAP[String(genre)] || String(genre);
}

async function fetchTrailerKey(mediaType, id) {
  const pickYouTubeTrailer = (results = []) => {
    const yt = results.filter(v => v.site === 'YouTube' && /^[a-zA-Z0-9_-]{6,20}$/.test(String(v.key || '')));
    return (
      yt.find(v => v.type === 'Trailer' && v.official) ||
      yt.find(v => v.type === 'Trailer') ||
      yt.find(v => v.type === 'Teaser') ||
      yt[0] ||
      null
    );
  };

  try {
    const idVideos = await fetchTMDB(`/${mediaType}/${id}/videos`);
    let picked = pickYouTubeTrailer(idVideos.results);
    if (!picked) {
      const enVideos = await fetchTMDB(`/${mediaType}/${id}/videos`, { language: 'en-US' });
      picked = pickYouTubeTrailer(enVideos.results);
    }
    return picked ? picked.key : null;
  } catch {
    return null;
  }
}

async function fetchImdbId(mediaType, id) {
  try {
    const data = await fetchTMDB(`/${mediaType}/${id}/external_ids`);
    const imdbId = typeof data?.imdb_id === 'string' ? data.imdb_id.trim() : '';
    return /^tt\d+$/i.test(imdbId) ? imdbId : null;
  } catch {
    return null;
  }
}

function buildEmbedSources(mediaType, id, season = 1, episode = 1, imdbId = null) {
  const safeId = encodeURIComponent(String(id).trim());
  const safeSeason = Math.max(1, parsePositiveInt(season, 1, 500) || 1);
  const safeEpisode = Math.max(1, parsePositiveInt(episode, 1, 2000) || 1);
  const validImdb = typeof imdbId === 'string' && /^tt\d+$/i.test(imdbId.trim()) ? imdbId.trim() : null;

  const tmdbSources = mediaType === 'tv'
    ? [
        { label: 'Server 1 (VidLink Pro)', url: `https://vidlink.pro/tv/${safeId}/${safeSeason}/${safeEpisode}` },
        { label: 'Server 2 (MultiEmbed)',  url: `https://multiembed.mov/?video_id=${safeId}&tmdb=1&s=${safeSeason}&e=${safeEpisode}` },
        { label: 'Server 3 (EmbedWave)',   url: `https://embedwave.cc/embed/tv/${safeId}/${safeSeason}/${safeEpisode}` },
        { label: 'Server 4 (VidCore)',     url: `https://www.vidcore.org/embed/tv/${safeId}/${safeSeason}/${safeEpisode}` },
        { label: 'Server 5 (VidSrc)',      url: `https://vidsrc.sh/embed/tv/${safeId}/${safeSeason}/${safeEpisode}` },
        { label: 'Server 6 (VidFast)',     url: `https://vidfast.vc/tv/${safeId}/${safeSeason}/${safeEpisode}` },
        { label: 'Server 7 (2Embed)',      url: `https://www.2embed.cc/embedtv/${safeId}&s=${safeSeason}&e=${safeEpisode}` },
        { label: 'Server 8 (AutoEmbed)',   url: `https://autoembed.me/tv/tmdb/${safeId}-${safeSeason}-${safeEpisode}` }
      ]
    : [
        { label: 'Server 1 (VidLink Pro)', url: `https://vidlink.pro/movie/${safeId}` },
        { label: 'Server 2 (MultiEmbed)',  url: `https://multiembed.mov/?video_id=${safeId}&tmdb=1` },
        { label: 'Server 3 (EmbedWave)',   url: `https://embedwave.cc/embed/movie/${safeId}` },
        { label: 'Server 4 (VidCore)',     url: `https://www.vidcore.org/embed/movie/${safeId}` },
        { label: 'Server 5 (VidSrc)',      url: `https://vidsrc.sh/embed/movie/${safeId}` },
        { label: 'Server 6 (VidFast)',     url: `https://vidfast.vc/movie/${safeId}` },
        { label: 'Server 7 (2Embed)',      url: `https://www.2embed.cc/embed/${safeId}` },
        { label: 'Server 8 (AutoEmbed)',   url: `https://autoembed.me/movie/tmdb/${safeId}` }
      ];

  const customSources = mediaType === 'movie'
    ? getCustomMovieSources(id, { isProd: IS_PROD })
    : [];

  if (!validImdb) return [...customSources, ...tmdbSources];

  const imdbSources = mediaType === 'tv'
    ? [
        { label: 'Server 9 (MultiEmbed IMDb)', url: `https://multiembed.mov/?video_id=${validImdb}&s=${safeSeason}&e=${safeEpisode}` },
        { label: 'Server 10 (VidSrc IMDb)',    url: `https://vidsrc.sh/embed/tv/${validImdb}/${safeSeason}/${safeEpisode}` },
        { label: 'Server 11 (2Embed IMDb)',    url: `https://www.2embed.cc/embedtv?imdb=${validImdb}&s=${safeSeason}&e=${safeEpisode}` },
        { label: 'Server 12 (AutoEmbed IMDb)', url: `https://autoembed.me/tv/imdb/${validImdb}-${safeSeason}-${safeEpisode}` }
      ]
    : [
        { label: 'Server 9 (MultiEmbed IMDb)', url: `https://multiembed.mov/?video_id=${validImdb}` },
        { label: 'Server 10 (VidSrc IMDb)',    url: `https://vidsrc.sh/embed/movie/${validImdb}` },
        { label: 'Server 11 (2Embed IMDb)',    url: `https://www.2embed.cc/embed/${validImdb}` },
        { label: 'Server 12 (AutoEmbed IMDb)', url: `https://autoembed.me/movie/imdb/${validImdb}` }
      ];

  return [...customSources, ...tmdbSources, ...imdbSources];
}

app.get('/api/movies/detail/:id', async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ error: 'ID film tidak valid' });
  try {
    const [detail, recommendations, trailerKey] = await Promise.all([
      fetchTMDB(`/movie/${id}`),
      fetchTMDB(`/movie/${id}/recommendations`),
      fetchTrailerKey('movie', id)
    ]);
    res.json({
      ...detail,
      media_type: 'movie',
      trailerKey,
      recommendations: (recommendations.results || []).filter(m => m.poster_path).slice(0, 12)
    });
  } catch (e) {
    sendRouteError(res, e, 'Gagal memuat detail film');
  }
});

app.get('/api/movies/credits/:id', async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ error: 'ID film tidak valid' });
  try {
    res.json(await fetchTMDB(`/movie/${id}/credits`));
  } catch (e) {
    sendRouteError(res, e, 'Gagal memuat data pemeran');
  }
});

app.get('/api/movies/trailer/:id', async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ error: 'ID film tidak valid' });
  const trailerKey = await fetchTrailerKey('movie', id);
  res.json({ id, media_type: 'movie', trailerKey });
});

async function resolveCheckedSources(mediaType, id, season = 1, episode = 1, { refresh = false } = {}) {
  const imdbId = await fetchImdbId(mediaType, id);
  const sources = buildEmbedSources(mediaType, id, season, episode, imdbId);
  const customSig = sources
    .filter(s => s.custom)
    .map(s => `${s.label}|${s.type}|${s.url}|${s.subtitle || ''}`)
    .join(';');
  const cacheKey = `embed:${mediaType}:${id}:${season}:${episode}:${imdbId || 'none'}:${customSig}`;

  if (!refresh) {
    const cached = embedCheckCache.get(cacheKey);
    if (cached) return { ...cached, cached: true };
  }

  if (inFlightEmbedChecks.has(cacheKey)) {
    return inFlightEmbedChecks.get(cacheKey);
  }

  const promise = checkAllEmbedSources(sources, { localPublicDir: path.join(__dirname, 'public') })
    .then((result) => {
      const payload = {
        id,
        imdb_id: imdbId,
        media_type: mediaType,
        ...(mediaType === 'tv' ? { season, episode } : {}),
        ...result
      };
      const ttl = payload.availableCount > 0 || payload.onlineCount > 0
        ? EMBED_CHECK_TTL_MS
        : EMBED_CHECK_FAIL_TTL_MS;
      embedCheckCache.set(cacheKey, payload, ttl);
      return payload;
    })
    .finally(() => {
      inFlightEmbedChecks.delete(cacheKey);
    });

  inFlightEmbedChecks.set(cacheKey, promise);
  return promise;
}

app.get('/api/movies/play/:id', async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ error: 'ID film tidak valid' });
  const imdbId = await fetchImdbId('movie', id);
  res.json({
    id,
    imdb_id: imdbId,
    media_type: 'movie',
    sources: buildEmbedSources('movie', id, 1, 1, imdbId)
  });
});

app.get('/api/movies/check-servers/:id', async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ error: 'ID film tidak valid' });
  try {
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const result = await resolveCheckedSources('movie', id, 1, 1, { refresh });
    res.json(result);
  } catch (e) {
    sendRouteError(res, e, 'Gagal memeriksa ketersediaan server film');
  }
});

/* ================= ROUTES SERIAL TV / DRAMA ================= */
app.get('/api/tv/home', async (req, res) => {
  try {
    const page = parsePage(req.query.page);
    const [trending, pop, onAir, top, krTv, jpTv, idTv] = await Promise.all([
      fetchTMDB('/trending/tv/week', { page }),
      fetchTMDB('/tv/popular', { page }),
      fetchTMDB('/tv/on_the_air', { page }),
      fetchTMDB('/tv/top_rated', { page }),
      fetchTMDB('/discover/tv', { with_origin_country: 'KR', sort_by: 'popularity.desc', page }),
      fetchTMDB('/discover/tv', { with_origin_country: 'JP', sort_by: 'popularity.desc', page }),
      fetchTMDB('/discover/tv', { with_origin_country: 'ID', sort_by: 'popularity.desc', page })
    ]);

    const normalizeTv = (arr) => (arr?.results || [])
      .filter(s => s.poster_path)
      .map(s => ({ ...s, media_type: 'tv' }));

    res.json({
      featured: normalizeTv(trending).filter(s => s.backdrop_path).slice(0, 5),
      rows: {
        trending: normalizeTv(trending),
        popular: normalizeTv(pop),
        onTheAir: normalizeTv(onAir),
        topRated: normalizeTv(top),
        korea: normalizeTv(krTv),
        jepang: normalizeTv(jpTv),
        indonesia: normalizeTv(idTv)
      }
    });
  } catch (e) {
    sendRouteError(res, e, 'Gagal memuat katalog serial TV');
  }
});

app.get('/api/tv/popular', async (req, res) => {
  try {
    const data = await fetchTMDB('/tv/popular', { page: parsePage(req.query.page) });
    res.json({ ...data, results: (data.results || []).map(s => ({ ...s, media_type: 'tv' })) });
  } catch (e) {
    sendRouteError(res, e, 'Gagal memuat serial populer');
  }
});

app.get('/api/tv/on-the-air', async (req, res) => {
  try {
    const data = await fetchTMDB('/tv/on_the_air', { page: parsePage(req.query.page) });
    res.json({ ...data, results: (data.results || []).map(s => ({ ...s, media_type: 'tv' })) });
  } catch (e) {
    sendRouteError(res, e, 'Gagal memuat serial sedang tayang');
  }
});

app.get('/api/tv/top-rated', async (req, res) => {
  try {
    const data = await fetchTMDB('/tv/top_rated', { page: parsePage(req.query.page) });
    res.json({ ...data, results: (data.results || []).map(s => ({ ...s, media_type: 'tv' })) });
  } catch (e) {
    sendRouteError(res, e, 'Gagal memuat serial rating tinggi');
  }
});

app.get('/api/tv/discover', async (req, res) => {
  try {
    const sortBy = resolveSortBy(req.query.sort_by, 'tv');
    const params = {
      page: parsePage(req.query.page),
      sort_by: sortBy,
      include_adult: false
    };
    const genre = parseGenreParam(req.query.genre);
    const country = parseCountryParam(req.query.country);
    const year = parseYear(req.query.year);
    const minRating = parseMinRating(req.query.min_rating);

    if (genre) params.with_genres = mapTvGenre(genre);
    if (country) params.with_origin_country = country;
    if (year) params.first_air_date_year = year;
    if (minRating !== null) params['vote_average.gte'] = minRating;
    if (sortBy === 'vote_average.desc') params['vote_count.gte'] = 50;

    const data = await fetchTMDB('/discover/tv', params);
    res.json({ ...data, results: (data.results || []).map(s => ({ ...s, media_type: 'tv' })) });
  } catch (e) {
    sendRouteError(res, e, 'Gagal filter serial TV');
  }
});

app.get('/api/tv/detail/:id', async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ error: 'ID serial tidak valid' });
  try {
    const [detail, recommendations, trailerKey] = await Promise.all([
      fetchTMDB(`/tv/${id}`),
      fetchTMDB(`/tv/${id}/recommendations`),
      fetchTrailerKey('tv', id)
    ]);
    res.json({
      ...detail,
      media_type: 'tv',
      trailerKey,
      recommendations: (recommendations.results || [])
        .filter(s => s.poster_path)
        .slice(0, 12)
        .map(s => ({ ...s, media_type: 'tv' }))
    });
  } catch (e) {
    sendRouteError(res, e, 'Gagal memuat detail serial TV');
  }
});

app.get('/api/tv/credits/:id', async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ error: 'ID serial tidak valid' });
  try {
    res.json(await fetchTMDB(`/tv/${id}/credits`));
  } catch (e) {
    sendRouteError(res, e, 'Gagal memuat data pemeran serial');
  }
});

app.get('/api/tv/trailer/:id', async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ error: 'ID serial tidak valid' });
  const trailerKey = await fetchTrailerKey('tv', id);
  res.json({ id, media_type: 'tv', trailerKey });
});

app.get('/api/tv/season/:id/:season', async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  const season = parsePositiveInt(req.params.season, null, 500);
  if (!id || !season) return res.status(400).json({ error: 'ID serial atau nomor season tidak valid' });
  try {
    res.json(await fetchTMDB(`/tv/${id}/season/${season}`));
  } catch (e) {
    sendRouteError(res, e, 'Gagal memuat daftar episode');
  }
});

app.get('/api/tv/play/:id/:season/:episode', async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  const season = parsePositiveInt(req.params.season, null, 500);
  const episode = parsePositiveInt(req.params.episode, null, 2000);
  if (!id || !season || !episode) {
    return res.status(400).json({ error: 'Parameter pemutaran serial tidak valid' });
  }
  const imdbId = await fetchImdbId('tv', id);
  res.json({
    id,
    imdb_id: imdbId,
    season,
    episode,
    media_type: 'tv',
    sources: buildEmbedSources('tv', id, season, episode, imdbId)
  });
});

app.get('/api/tv/check-servers/:id/:season/:episode', async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  const season = parsePositiveInt(req.params.season, null, 500);
  const episode = parsePositiveInt(req.params.episode, null, 2000);
  if (!id || !season || !episode) {
    return res.status(400).json({ error: 'Parameter pengecekan server serial tidak valid' });
  }
  try {
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const result = await resolveCheckedSources('tv', id, season, episode, { refresh });
    res.json(result);
  } catch (e) {
    sendRouteError(res, e, 'Gagal memeriksa ketersediaan server serial');
  }
});

/* ================= PROFIL & FILMOGRAFI PEMERAN ================= */
app.get('/api/person/:id', async (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ error: 'ID pemeran tidak valid' });
  try {
    const [person, credits] = await Promise.all([
      fetchTMDB(`/person/${id}`),
      fetchTMDB(`/person/${id}/combined_credits`)
    ]);
    const unique = new Map();
    for (const item of (credits?.cast || [])) {
      if ((item.media_type !== 'movie' && item.media_type !== 'tv') || !item.poster_path) continue;
      const key = `${item.media_type}:${item.id}`;
      if (!unique.has(key)) unique.set(key, item);
    }
    const filmography = Array.from(unique.values())
      .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
      .slice(0, 36);

    res.json({
      id: person.id,
      name: person.name,
      profile_path: person.profile_path,
      biography: person.biography,
      birthday: person.birthday,
      place_of_birth: person.place_of_birth,
      known_for_department: person.known_for_department,
      filmography
    });
  } catch (e) {
    sendRouteError(res, e, 'Gagal memuat profil pemeran');
  }
});

/* ================= PENCARIAN MULTI (FILM + SERIAL TV) ================= */
app.get('/api/search/multi', async (req, res) => {
  const q = parseSearchQuery(req.query.q);
  if (!q) return res.json({ page: 1, total_pages: 1, total_results: 0, results: [] });
  try {
    const data = await fetchTMDB('/search/multi', {
      query: q,
      page: parsePage(req.query.page),
      include_adult: false
    });
    const results = (data.results || []).filter(
      item => (item.media_type === 'movie' || item.media_type === 'tv') && item.poster_path
    );
    res.json({ ...data, results });
  } catch (e) {
    sendRouteError(res, e, 'Gagal mencari film & serial');
  }
});

/* ================= SIARAN TV LANGSUNG (IPTV-ORG SELURUH NEGARA) ================= */
async function fetchWithTimeout(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
    return response;
  } finally {
    clearTimeout(timeoutId);
  }
}

function parseM3U(content, httpsOnly = true) {
  const lines = content.split(/\r?\n/);
  const channels = [];
  const seenUrls = new Set();
  let currentMeta = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF:')) {
      const commaIdx = line.lastIndexOf(',');
      const attrPart = commaIdx !== -1 ? line.slice(0, commaIdx) : line;
      const name = commaIdx !== -1 ? line.slice(commaIdx + 1).trim() : 'Saluran TV';

      const logoMatch = attrPart.match(/tvg-logo="([^"]*)"/i);
      const groupMatch = attrPart.match(/group-title="([^"]*)"/i);
      const idMatch = attrPart.match(/tvg-id="([^"]*)"/i);

      const rawLogo = logoMatch ? logoMatch[1].trim() : '';
      const safeLogo = rawLogo.startsWith('https://') ? rawLogo : '';
      const group = (groupMatch && groupMatch[1].trim()) ? groupMatch[1].split(';')[0].trim() : 'Umum';

      currentMeta = {
        id: idMatch ? idMatch[1].trim() : '',
        name: name || 'Saluran TV',
        logo: safeLogo,
        category: group
      };
    } else if (!line.startsWith('#') && currentMeta) {
      const isHttps = line.startsWith('https://');
      const isHttp = line.startsWith('http://');
      if ((isHttps || (!httpsOnly && isHttp)) && !seenUrls.has(line)) {
        seenUrls.add(line);
        channels.push({
          ...currentMeta,
          url: line,
          isHttps
        });
      }
      currentMeta = null;
    }
  }
  return channels;
}

app.get('/api/live-tv/countries', async (req, res) => {
  try {
    const cached = iptvCache.get('countries');
    if (cached) return res.json(cached);

    const response = await fetchWithTimeout(IPTV_COUNTRIES_URL, 8000);
    const countries = await response.json();
    const list = (Array.isArray(countries) ? countries : [])
      .filter(c => c.code && c.name)
      .sort((a, b) => a.name.localeCompare(b.name));
    const payload = { countries: list };
    iptvCache.set('countries', payload, IPTV_COUNTRIES_TTL_MS);
    res.json(payload);
  } catch (e) {
    console.error('[LiveTV Countries Error]:', e.message);
    res.status(500).json({ error: 'Gagal memuat daftar negara siaran TV' });
  }
});

const POPULAR_CHANNELS_BY_COUNTRY = {
  ID: [
    /^sctv\b/i,
    /^indosiar\b/i,
    /^rcti\b/i,
    /^trans\s*tv\b/i,
    /^trans\s*7\b/i,
    /^gtv\b/i,
    /^mnctv\b|^mnc\s*tv\b/i,
    /^antv\b/i,
    /^metro\s*tv\b/i,
    /^tvone\b|^tv\s*one\b/i,
    /^kompas\s*tv\b/i,
    /^cnn\s*indonesia\b/i,
    /^cnbc\s*indonesia\b/i,
    /^mdtv\b|^net\.(?:\s|$)|^net\s*tv\b/i,
    /^moji\b/i,
    /^rtv\b|^rajawali\s*tv\b/i,
    /^inews\b/i,
    /^btv\b|^beritasatu\b/i,
    /^tvri(?:\s*(?:\(|\[|$|hd\b|nasional\b))/i,
    /^tvri\s*(?:sport|world|jakarta)\b/i,
    /^jak\s*tv\b/i,
    /^nusantara\s*tv\b/i,
    /^garuda\s*tv\b/i,
    /^daai\s*tv\b/i
  ],
  MY: [
    /^tv1\b/i, /^tv2\b/i, /^tv3\b/i, /^ntv7\b/i, /^8tv\b/i, /^tv9\b/i,
    /^tv\s*alhijrah\b/i, /^berita\s*rtm\b/i, /^bernama\b/i, /^astro\s*awani\b/i, /^okey\b/i
  ],
  SG: [
    /^channel\s*5\b/i, /^channel\s*8\b/i, /^channel\s*u\b/i, /^suria\b/i,
    /^vasantham\b/i, /^cna\b/i, /^mewatch\b/i
  ],
  KR: [
    /^kbs\s*1\b|^kbs1\b/i, /^kbs\s*2\b|^kbs2\b/i, /^kbs\b/i, /^mbc\b/i, /^sbs\b/i,
    /^ebs\s*1/i, /^ebs\s*2/i, /^jtbc\b/i, /^tvn\b/i, /^ytn\b/i,
    /^channel\s*a\b/i, /^tv\s*chosun\b/i, /^mbn\b/i, /^arirang\s*tv\b/i
  ],
  JP: [
    /^nhk\s*general\b/i, /^nhk\s*e\b/i, /^nhk\s*world\b/i, /^nhk\b/i,
    /^nippon\s*tv\b/i, /^tv\s*asahi\b/i, /^tbs\b/i, /^tv\s*tokyo\b/i, /^fuji\s*tv\b/i, /^cnnj\b/i
  ],
  US: [
    /^abc\b/i, /^cbs\b/i, /^nbc\b/i, /^fox\b/i, /^pbs\b/i,
    /^cnn\b/i, /^cnbc\b/i, /^bloomberg\b/i, /^espn\b/i, /^hbo\b/i
  ],
  UK: [
    /^bbc\s*one(?:\s*(?:\(|\[|$|hd\b))/i, /^bbc\s*two(?:\s*(?:\(|\[|$|hd\b))/i,
    /^bbc\s*three\b/i, /^bbc\s*four\b/i,
    /^bbc\s*news(?:\s*(?:uk\b|hd\b|\(|\[|$))/i, /^itv\s*1?\b/i,
    /^channel\s*4\b/i, /^channel\s*5\b/i, /^sky\s*news\b/i
  ],
  IN: [
    /^dd\s*national\b/i, /^dd\s*news\b/i, /^aaj\s*tak\b/i, /^abp\s*news\b/i,
    /^ndtv\b/i, /^zee\s*news\b/i, /^sony\b/i, /^star\b/i, /^colors\b/i
  ],
  TH: [
    /^channel\s*3\b|^3hd\b/i, /^channel\s*7\b|^7hd\b/i, /^one\s*31\b/i,
    /^workpoint\b/i, /^thairath\b/i, /^amarin\b/i, /^pptv\b/i, /^mcot\b/i, /^thai\s*pbs\b/i
  ],
  SA: [
    /^al\s*saudiya\b|^saudi\b/i, /^al\s*arabiya\b/i, /^al\s*hadath\b/i,
    /^al\s*ekhbariya\b/i, /^sbc\b/i, /^rotana\b/i, /^mbc\b/i
  ]
};

const GENERAL_POPULAR_CATEGORIES = new Set(['general', 'news', 'entertainment', 'sports']);

function getChannelPopularityRank(name, country) {
  const patterns = POPULAR_CHANNELS_BY_COUNTRY[country];
  if (!patterns) return -1;
  return patterns.findIndex((regex) => regex.test(name));
}

function getChannelQualityScore(channel) {
  const name = channel.name || '';
  const isGeoBlocked = /\[geo-blocked\]/i.test(name);
  const isNot247 = /\[not\s*24\/7\]/i.test(name);
  return (channel.isHttps ? 4 : 0) + (isGeoBlocked ? 0 : 2) + (isNot247 ? 0 : 1);
}

function sortChannelsByPopularity(channels, country) {
  return channels
    .map((ch) => {
      const rank = getChannelPopularityRank(ch.name, country);
      return { ...ch, isPopular: rank !== -1, _rank: rank };
    })
    .sort((a, b) => {
      if (a.isPopular !== b.isPopular) return a.isPopular ? -1 : 1;
      if (a.isPopular && b.isPopular && a._rank !== b._rank) {
        return a._rank - b._rank;
      }

      const qa = getChannelQualityScore(a);
      const qb = getChannelQualityScore(b);
      if (a.isPopular && b.isPopular && qa !== qb) {
        return qb - qa;
      }

      if (!a.isPopular && !b.isPopular) {
        const catA = GENERAL_POPULAR_CATEGORIES.has((a.category || '').toLowerCase()) ? 1 : 0;
        const catB = GENERAL_POPULAR_CATEGORIES.has((b.category || '').toLowerCase()) ? 1 : 0;
        if (catA !== catB) return catB - catA;
        if (qa !== qb) return qb - qa;
      }

      return a.name.localeCompare(b.name);
    })
    .map(({ _rank, ...ch }) => ch);
}

app.get('/api/live-tv/channels', async (req, res) => {
  try {
    const country = parseCountryParam(req.query.country || 'ID');
    if (!country) {
      return res.status(400).json({ error: 'Kode negara tidak valid' });
    }
    const httpsOnly = req.query.protocol !== 'all';
    const cacheKey = `channels:${country}:${httpsOnly ? 'https' : 'all'}`;
    const cached = iptvCache.get(cacheKey);
    if (cached) return res.json(cached);

    const response = await fetchWithTimeout(`${IPTV_COUNTRY_M3U_BASE}/${country.toLowerCase()}.m3u`, 9000);
    const text = await response.text();
    const parsedChannels = parseM3U(text, httpsOnly);
    const channels = sortChannelsByPopularity(parsedChannels, country);
    const categories = Array.from(new Set(channels.map(c => c.category))).sort();

    const payload = {
      country,
      total: channels.length,
      categories,
      channels
    };
    iptvCache.set(cacheKey, payload, IPTV_CHANNELS_TTL_MS);
    res.json(payload);
  } catch (e) {
    console.error('[LiveTV Channels Error]:', e.message);
    res.status(500).json({ error: 'Gagal memuat saluran TV untuk negara ini' });
  }
});

// Nonaktifkan /docs di produksi kecuali ENABLE_DOCS=true
app.use('/docs', (req, res, next) => {
  if (IS_PROD && process.env.ENABLE_DOCS !== 'true') {
    return res.status(404).send('Not Found');
  }
  next();
});

// Static Middleware
app.use(express.static(path.join(__dirname, 'public')));

// Catch-All Routing Single Page App
app.get(/^\/(?!api|docs).*/, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`[TuanFilm] Berjalan di http://localhost:${PORT}`);
  });
}

module.exports = app;
