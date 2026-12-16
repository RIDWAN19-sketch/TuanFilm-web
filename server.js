const express = require('express');
const path = require('path');
const cors = require('cors');
const {
  requireAuth,
  handleLogin,
  handleLogout,
  handleMe,
  handleSubscriptionInfo
} = require('./lib/auth');

const app  = express();
const PORT = process.env.PORT || 3000;

app.set('trust proxy', 1);
app.use(cors());
app.use(express.json());

// Security Headers & Cache Control
const IS_PROD = process.env.NODE_ENV === 'production';

app.use((req, res, next) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

app.use('/api', (req, res, next) => {
  // Semua endpoint API terproteksi auth atau endpoint auth tidak boleh di-cache publik oleh CDN
  res.setHeader('Cache-Control', 'private, no-store');
  next();
});

/* ================= ROUTES AUTENTIKASI & LANGGANAN (MODEL 1) ================= */
app.post('/api/auth/login', handleLogin);
app.post('/api/auth/logout', handleLogout);
app.get('/api/auth/me', handleMe);
app.get('/api/subscription/info', handleSubscriptionInfo);

// Wajib login untuk seluruh fitur API film, series, pencarian, dan TV langsung
app.use(['/api/movies', '/api/tv', '/api/search', '/api/live-tv'], requireAuth);

// TMDB API Config (prioritaskan Environment Variable di Vercel)
const TMDB_KEY  = process.env.TMDB_KEY || '4f599baa15d072c9de346b2816a131b8';
const TMDB_BASE = 'https://api.tmdb.org/3';
const IPTV_COUNTRIES_URL = 'https://iptv-org.github.io/api/countries.json';
const IPTV_COUNTRY_M3U_BASE = 'https://iptv-org.github.io/iptv/countries';

async function fetchTMDB(endpoint, query = {}) {
  try {
    const params = new URLSearchParams({
      api_key: TMDB_KEY,
      language: 'id-ID',
      ...query
    });
    
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    const response = await fetch(`${TMDB_BASE}${endpoint}?${params}`, { signal: controller.signal });
    clearTimeout(timeoutId);

    if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
    return await response.json();
  } catch (error) {
    console.error(`[TMDB Error] ${endpoint}:`, error.message);
    throw error;
  }
}

// Routes API
app.get('/api/movies/home', async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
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
    res.status(500).json({ error: 'Gagal memuat film home' }); 
  }
});

app.get('/api/movies/popular', async (req, res) => {
  try {
    const data = await fetchTMDB('/movie/popular', { page: req.query.page || 1 });
    res.json(data);
  } catch (e) { res.status(500).json({ error: 'Gagal memuat film populer' }); }
});

app.get('/api/movies/now-playing', async (req, res) => {
  try {
    const data = await fetchTMDB('/movie/now_playing', { page: req.query.page || 1 });
    res.json(data);
  } catch (e) { res.status(500).json({ error: 'Gagal memuat film sedang tayang' }); }
});

app.get('/api/movies/top-rated', async (req, res) => {
  try {
    const data = await fetchTMDB('/movie/top_rated', { page: req.query.page || 1 });
    res.json(data);
  } catch (e) { res.status(500).json({ error: 'Gagal memuat film top rated' }); }
});

app.get('/api/movies/upcoming', async (req, res) => {
  try {
    const data = await fetchTMDB('/movie/upcoming', { page: req.query.page || 1 });
    res.json(data);
  } catch (e) { res.status(500).json({ error: 'Gagal memuat film segera tayang' }); }
});

app.get('/api/movies/search', async (req, res) => {
  try {
    const data = await fetchTMDB('/search/movie', { 
      query: req.query.q, 
      page: req.query.page || 1,
      include_adult: false
    });
    res.json(data);
  } catch (e) { res.status(500).json({ error: 'Gagal mencari film' }); }
});

app.get('/api/movies/discover', async (req, res) => {
  try {
    const params = {
      page: req.query.page || 1,
      sort_by: 'popularity.desc'
    };
    if (req.query.genre) params.with_genres = req.query.genre;
    if (req.query.country) params.with_origin_country = String(req.query.country).toUpperCase();

    const data = await fetchTMDB('/discover/movie', params);
    res.json(data);
  } catch (e) { res.status(500).json({ error: 'Gagal filter film' }); }
});

// Filter Film Berdasarkan Negara (mendukung filter genre opsional)
app.get('/api/movies/country/:code', async (req, res) => {
  try {
    const { code } = req.params;
    const params = {
      with_origin_country: code.toUpperCase(),
      page: req.query.page || 1,
      sort_by: 'popularity.desc'
    };
    if (req.query.genre) params.with_genres = req.query.genre;

    const data = await fetchTMDB('/discover/movie', params);
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: 'Gagal memuat film berdasarkan negara' });
  }
});

const TV_GENRE_MAP = {
  '28': '10759',   // Action -> Action & Adventure
  '12': '10759',   // Adventure -> Action & Adventure
  '14': '10765',   // Fantasy -> Sci-Fi & Fantasy
  '878': '10765',  // Sci-Fi -> Sci-Fi & Fantasy
  '27': '9648',    // Horror -> Mystery
  '53': '80,9648', // Thriller -> Crime / Mystery
  '10749': '18'    // Romance -> Drama
};

function mapTvGenre(genre) {
  if (!genre) return '';
  return TV_GENRE_MAP[String(genre)] || String(genre);
}

async function fetchTrailerKey(mediaType, id) {
  const pickYouTubeTrailer = (results = []) => {
    const yt = results.filter(v => v.site === 'YouTube' && v.key);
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
    const data = await fetchTMDB(`/${mediaType}/${encodeURIComponent(id)}/external_ids`);
    const imdbId = typeof data?.imdb_id === 'string' ? data.imdb_id.trim() : '';
    return /^tt\d+$/i.test(imdbId) ? imdbId : null;
  } catch {
    return null;
  }
}

function buildEmbedSources(mediaType, id, season = 1, episode = 1, imdbId = null) {
  const safeId = encodeURIComponent(String(id).trim());
  const safeSeason = Math.max(1, parseInt(season, 10) || 1);
  const safeEpisode = Math.max(1, parseInt(episode, 10) || 1);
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

  if (!validImdb) return tmdbSources;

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

  return [...tmdbSources, ...imdbSources];
}

app.get('/api/movies/detail/:id', async (req, res) => {
  try {
    const { id } = req.params;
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
  } catch (e) { res.status(500).json({ error: 'Gagal memuat detail film' }); }
});

app.get('/api/movies/credits/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const data = await fetchTMDB(`/movie/${id}/credits`);
    res.json(data);
  } catch (e) { res.status(500).json({ error: 'Gagal memuat data pemeran' }); }
});

app.get('/api/movies/play/:id', async (req, res) => {
  const { id } = req.params;
  const imdbId = await fetchImdbId('movie', id);
  res.json({
    id,
    imdb_id: imdbId,
    media_type: 'movie',
    sources: buildEmbedSources('movie', id, 1, 1, imdbId)
  });
});

/* ================= ROUTES SERIAL TV / DRAMA ================= */
app.get('/api/tv/home', async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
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
    res.status(500).json({ error: 'Gagal memuat katalog serial TV' });
  }
});

app.get('/api/tv/popular', async (req, res) => {
  try {
    const data = await fetchTMDB('/tv/popular', { page: req.query.page || 1 });
    res.json({ ...data, results: (data.results || []).map(s => ({ ...s, media_type: 'tv' })) });
  } catch (e) { res.status(500).json({ error: 'Gagal memuat serial populer' }); }
});

app.get('/api/tv/on-the-air', async (req, res) => {
  try {
    const data = await fetchTMDB('/tv/on_the_air', { page: req.query.page || 1 });
    res.json({ ...data, results: (data.results || []).map(s => ({ ...s, media_type: 'tv' })) });
  } catch (e) { res.status(500).json({ error: 'Gagal memuat serial sedang tayang' }); }
});

app.get('/api/tv/top-rated', async (req, res) => {
  try {
    const data = await fetchTMDB('/tv/top_rated', { page: req.query.page || 1 });
    res.json({ ...data, results: (data.results || []).map(s => ({ ...s, media_type: 'tv' })) });
  } catch (e) { res.status(500).json({ error: 'Gagal memuat serial rating tinggi' }); }
});

app.get('/api/tv/discover', async (req, res) => {
  try {
    const params = {
      page: req.query.page || 1,
      sort_by: 'popularity.desc'
    };
    if (req.query.genre) params.with_genres = mapTvGenre(req.query.genre);
    if (req.query.country) params.with_origin_country = String(req.query.country).toUpperCase();

    const data = await fetchTMDB('/discover/tv', params);
    res.json({ ...data, results: (data.results || []).map(s => ({ ...s, media_type: 'tv' })) });
  } catch (e) { res.status(500).json({ error: 'Gagal filter serial TV' }); }
});

app.get('/api/tv/detail/:id', async (req, res) => {
  try {
    const { id } = req.params;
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
  } catch (e) { res.status(500).json({ error: 'Gagal memuat detail serial TV' }); }
});

app.get('/api/tv/credits/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const data = await fetchTMDB(`/tv/${id}/credits`);
    res.json(data);
  } catch (e) { res.status(500).json({ error: 'Gagal memuat data pemeran serial' }); }
});

app.get('/api/tv/season/:id/:season', async (req, res) => {
  try {
    const { id, season } = req.params;
    const data = await fetchTMDB(`/tv/${id}/season/${season}`);
    res.json(data);
  } catch (e) { res.status(500).json({ error: 'Gagal memuat daftar episode' }); }
});

app.get('/api/tv/play/:id/:season/:episode', async (req, res) => {
  const { id, season, episode } = req.params;
  const imdbId = await fetchImdbId('tv', id);
  res.json({
    id,
    imdb_id: imdbId,
    season: Number(season) || 1,
    episode: Number(episode) || 1,
    media_type: 'tv',
    sources: buildEmbedSources('tv', id, season, episode, imdbId)
  });
});

/* ================= PENCARIAN MULTI (FILM + SERIAL TV) ================= */
app.get('/api/search/multi', async (req, res) => {
  try {
    const data = await fetchTMDB('/search/multi', {
      query: req.query.q,
      page: req.query.page || 1,
      include_adult: false
    });
    const results = (data.results || []).filter(
      item => (item.media_type === 'movie' || item.media_type === 'tv') && item.poster_path
    );
    res.json({ ...data, results });
  } catch (e) { res.status(500).json({ error: 'Gagal mencari film & serial' }); }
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
    const response = await fetchWithTimeout(IPTV_COUNTRIES_URL, 8000);
    const countries = await response.json();
    const list = (Array.isArray(countries) ? countries : [])
      .filter(c => c.code && c.name)
      .sort((a, b) => a.name.localeCompare(b.name));
    res.json({ countries: list });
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
    const country = String(req.query.country || 'ID').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) {
      return res.status(400).json({ error: 'Kode negara tidak valid' });
    }
    const httpsOnly = req.query.protocol !== 'all';

    const response = await fetchWithTimeout(`${IPTV_COUNTRY_M3U_BASE}/${country.toLowerCase()}.m3u`, 9000);
    const text = await response.text();
    const parsedChannels = parseM3U(text, httpsOnly);
    const channels = sortChannelsByPopularity(parsedChannels, country);
    const categories = Array.from(new Set(channels.map(c => c.category))).sort();

    res.json({
      country,
      total: channels.length,
      categories,
      channels
    });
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
