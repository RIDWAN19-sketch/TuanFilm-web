const fs = require('fs');
const path = require('path');

const DEFAULT_CUSTOM_MOVIES_FILE = path.join(__dirname, '..', 'data', 'custom-movies.json');
const DIRECT_VIDEO_EXT_RE = /\.(mp4|webm|ogg|ogv|mov|m4v|m3u8)$/i;
const MAX_SOURCES_PER_MOVIE = 10;

let fileCache = {
  filePath: '',
  mtimeMs: -1,
  entries: {}
};

function sanitizeMediaUrl(rawUrl, { isProd = false } = {}) {
  const str = String(rawUrl ?? '').trim();
  if (!str) return '';

  // Allow safe same-origin relative paths (e.g., /videos/dan-bandung-2026.mp4)
  if (str.startsWith('/') && !str.startsWith('//')) {
    if (/[\r\n\\\0]/.test(str)) return '';
    return str;
  }

  try {
    const parsed = new URL(str);
    if (parsed.protocol === 'https:') {
      return parsed.href;
    }
    if (!isProd && parsed.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/i.test(parsed.hostname)) {
      return parsed.href;
    }
    return '';
  } catch {
    return '';
  }
}

function getPathname(rawUrl) {
  const str = String(rawUrl ?? '').trim();
  if (str.startsWith('/')) {
    return str.split('?')[0].split('#')[0];
  }
  try {
    return new URL(str).pathname;
  } catch {
    return '';
  }
}

function detectSourceType(url, explicitType = '') {
  const normalized = String(explicitType ?? '').trim().toLowerCase();
  if (normalized === 'direct' || normalized === 'embed') {
    return normalized;
  }
  const pathname = getPathname(url);
  return DIRECT_VIDEO_EXT_RE.test(pathname) ? 'direct' : 'embed';
}

function normalizeCustomEntry(rawEntry, idx, total, { isProd = false } = {}) {
  if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) return null;

  const url = sanitizeMediaUrl(rawEntry.url, { isProd });
  if (!url) return null;

  const type = detectSourceType(url, rawEntry.type);
  const rawLabel = String(rawEntry.label ?? '').trim();
  const defaultLabel = total > 1 ? `Server Pribadi ${idx + 1}` : 'Server Pribadi';
  const label = (rawLabel || defaultLabel).slice(0, 60);

  const normalized = {
    label,
    url,
    type,
    custom: true
  };

  if (type === 'direct' && rawEntry.subtitle) {
    const subtitle = sanitizeMediaUrl(rawEntry.subtitle, { isProd });
    if (subtitle) normalized.subtitle = subtitle;
  }

  return normalized;
}

function normalizeMovieMap(rawMap, { isProd = false } = {}) {
  const result = {};
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return result;

  for (const [key, value] of Object.entries(rawMap)) {
    const movieId = String(key).trim();
    // Ignore metadata/comment keys (e.g., _readme, _example) and non-numeric IDs
    if (!/^\d+$/.test(movieId)) continue;

    const rawList = Array.isArray(value) ? value : [value];
    const limited = rawList.slice(0, MAX_SOURCES_PER_MOVIE);
    const entries = limited
      .map((item, idx) => normalizeCustomEntry(item, idx, limited.length, { isProd }))
      .filter(Boolean);

    if (entries.length) {
      result[movieId] = entries;
    }
  }

  return result;
}

function readCustomMoviesFile(filePath) {
  try {
    const stat = fs.statSync(filePath);
    if (fileCache.filePath === filePath && fileCache.mtimeMs === stat.mtimeMs) {
      return fileCache.entries;
    }
    const content = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(content);
    fileCache = {
      filePath,
      mtimeMs: stat.mtimeMs,
      entries: (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {}
    };
    return fileCache.entries;
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      console.error('[CustomMovies] Gagal membaca file mapping:', err.message);
    }
    fileCache = { filePath, mtimeMs: -1, entries: {} };
    return {};
  }
}

function readCustomMoviesEnv() {
  const raw = String(process.env.CUSTOM_MOVIES_JSON || '').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
  } catch (err) {
    console.error('[CustomMovies] Format CUSTOM_MOVIES_JSON tidak valid:', err.message);
    return {};
  }
}

function getCustomMovieMap({ filePath, isProd = false } = {}) {
  const resolvedPath = filePath || process.env.CUSTOM_MOVIES_FILE || DEFAULT_CUSTOM_MOVIES_FILE;
  const fromFile = readCustomMoviesFile(resolvedPath);
  const fromEnv = readCustomMoviesEnv();
  return normalizeMovieMap({ ...fromFile, ...fromEnv }, { isProd });
}

function getCustomMovieSources(movieId, options = {}) {
  const id = String(movieId ?? '').trim();
  if (!/^\d+$/.test(id)) return [];
  const map = getCustomMovieMap(options);
  return (map[id] || []).map(src => ({ ...src }));
}

function resetCustomMoviesCache() {
  fileCache = { filePath: '', mtimeMs: -1, entries: {} };
}

module.exports = {
  DEFAULT_CUSTOM_MOVIES_FILE,
  sanitizeMediaUrl,
  detectSourceType,
  normalizeMovieMap,
  getCustomMovieMap,
  getCustomMovieSources,
  resetCustomMoviesCache
};
