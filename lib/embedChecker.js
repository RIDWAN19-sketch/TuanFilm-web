const fs = require('fs');
const path = require('path');

const DEFAULT_PROBE_TIMEOUT_MS = 3800;
const MAX_HTML_READ_BYTES = 131072; // 128 KB cukup untuk mendeteksi judul & pesan "not found"
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const STATUS_PRIORITY = {
  available: 3,
  online: 2,
  unknown: 1,
  unavailable: 0
};

function extractTitle(html) {
  const match = String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!match) return '';
  return match[1].replace(/\s+/g, ' ').trim();
}

function getHostname(rawUrl) {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function classifyEmbedResponse(source, { httpStatus = 0, finalUrl = '', html = '', error = null } = {}) {
  if (error) {
    const isTimeout = error.name === 'AbortError' || /timeout|aborted/i.test(String(error.message || ''));
    return {
      status: isTimeout ? 'unknown' : 'unavailable',
      available: false,
      httpStatus: 0,
      reason: isTimeout ? 'Timeout (lambat merespons)' : 'Server tidak dapat dijangkau'
    };
  }

  const host = getHostname(source?.url || finalUrl);

  if (httpStatus === 404 || httpStatus === 410) {
    // VidBolt sengaja mengembalikan 404 jika dibuka di luar iframe
    if (host.includes('vidbolt.xyz') && httpStatus === 404) {
      return { status: 'unknown', available: false, httpStatus, reason: 'Perlu dibuka di iframe' };
    }
    return { status: 'unavailable', available: false, httpStatus, reason: 'Film/episode tidak ditemukan' };
  }
  if (httpStatus === 403 || httpStatus === 429) {
    return { status: 'unknown', available: false, httpStatus, reason: 'Perlu verifikasi browser' };
  }
  if (httpStatus >= 500 || httpStatus === 0) {
    return { status: 'unavailable', available: false, httpStatus, reason: `Server error (HTTP ${httpStatus || 'ERR'})` };
  }
  if (httpStatus < 200 || httpStatus >= 400) {
    return { status: 'unknown', available: false, httpStatus, reason: `Status HTTP ${httpStatus}` };
  }

  const title = extractTitle(html);
  const bodyLen = String(html || '').length;
  const urlStr = String(source?.url || '');

  // AutoEmbed: 404 ditangani di atas; cek judul & pesan "Media not found"
  if (host.includes('autoembed.me')) {
    if (/media not found|this title isn.?t available/i.test(title) || /this title isn.?t available yet/i.test(html)) {
      return { status: 'unavailable', available: false, httpStatus, reason: 'Judul belum tersedia' };
    }
    if (/^watch\s+/i.test(title)) {
      return { status: 'available', available: true, httpStatus, reason: 'Tersedia' };
    }
    return { status: 'online', available: false, httpStatus, reason: 'Server aktif' };
  }

  // 2Embed: judul asli film/serial muncul di <title>; jika tidak ada, hanya "2Embed.cc - Player"
  if (host.includes('2embed.cc')) {
    if (!title || /^2embed\.cc\s*-\s*player$/i.test(title)) {
      return { status: 'unavailable', available: false, httpStatus, reason: 'Judul tidak ditemukan' };
    }
    return { status: 'available', available: true, httpStatus, reason: 'Tersedia' };
  }

  // MultiEmbed (redirect ke streamingnow.mov): halaman missing berisi "This video doesn't exist"
  if (host.includes('multiembed.mov') || host.includes('streamingnow.mov')) {
    if (/this video doesn.?t exist|not\s*found!\s*this video/i.test(html)) {
      return { status: 'unavailable', available: false, httpStatus, reason: 'Video tidak ditemukan' };
    }
    // Varian TMDB terbukti memberi payload besar saat tersedia & kecil/not-found saat kosong
    if (urlStr.includes('tmdb=1') && bodyLen > 50000) {
      return { status: 'available', available: true, httpStatus, reason: 'Tersedia' };
    }
    return { status: 'online', available: false, httpStatus, reason: 'Server aktif' };
  }

  // VidLink Pro: mengembalikan HTTP 500 saat ID tidak ada, 200 dengan HTML besar saat ada
  if (host.includes('vidlink.pro')) {
    if (bodyLen > 10000) {
      return { status: 'available', available: true, httpStatus, reason: 'Tersedia' };
    }
    return { status: 'online', available: false, httpStatus, reason: 'Server aktif' };
  }

  // Google Drive preview embed: deteksi file privat (redirect login), kuota/missing, atau judul file
  if (host === 'drive.google.com') {
    if (/accounts\.google\.com/i.test(String(finalUrl || ''))) {
      return { status: 'unavailable', available: false, httpStatus, reason: 'File Google Drive masih privat' };
    }
    if (/quota exceeded|too many users|number of allowed playbacks|sorry, the file you have requested does not exist/i.test(html)) {
      return { status: 'unavailable', available: false, httpStatus, reason: 'Kuota atau akses Google Drive dibatasi' };
    }
    if (/-\s*google drive$/i.test(title) && !/^google drive$/i.test(title)) {
      return { status: 'available', available: true, httpStatus, reason: 'Tersedia di Google Drive' };
    }
    return { status: 'online', available: false, httpStatus, reason: 'Server Google Drive aktif' };
  }

  // Provider SPA (EmbedWave, VidCore, VidSrc, VidFast): hanya bisa konfirmasi server aktif via HTTP 2xx
  return { status: 'online', available: false, httpStatus, reason: 'Server aktif' };
}

function classifyDirectResponse(source, { httpStatus = 0, contentType = '', error = null } = {}) {
  if (error) {
    const isTimeout = error.name === 'AbortError' || /timeout|aborted/i.test(String(error.message || ''));
    return {
      status: isTimeout ? 'unknown' : 'unavailable',
      available: false,
      httpStatus: 0,
      reason: isTimeout ? 'Timeout (lambat merespons)' : 'File video tidak dapat dijangkau'
    };
  }

  if (httpStatus === 404 || httpStatus === 410) {
    return { status: 'unavailable', available: false, httpStatus, reason: 'File video tidak ditemukan' };
  }
  if (httpStatus === 403 || httpStatus === 429) {
    return { status: 'unknown', available: false, httpStatus, reason: 'Perlu cek akses di browser' };
  }
  if (httpStatus >= 500 || httpStatus === 0) {
    return { status: 'unavailable', available: false, httpStatus, reason: `Server error (HTTP ${httpStatus || 'ERR'})` };
  }
  if (httpStatus !== 200 && httpStatus !== 206) {
    return { status: 'unknown', available: false, httpStatus, reason: `Status HTTP ${httpStatus}` };
  }

  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('text/html')) {
    return { status: 'unavailable', available: false, httpStatus, reason: 'URL mengarah ke halaman HTML, bukan file video' };
  }

  const isVideoContent =
    ct.startsWith('video/') ||
    ct.includes('mpegurl') ||
    ct.includes('mp2t') ||
    ct.includes('octet-stream') ||
    ct === '';

  if (isVideoContent) {
    return { status: 'available', available: true, httpStatus, reason: 'File video siap diputar' };
  }

  return { status: 'online', available: false, httpStatus, reason: 'Server aktif' };
}

function checkLocalPublicFile(rawUrl, localPublicDir) {
  if (!localPublicDir) {
    return { status: 'online', available: false, httpStatus: 0, reason: 'Server lokal' };
  }

  const cleanPath = String(rawUrl || '').split('?')[0].split('#')[0];
  let decoded;
  try {
    decoded = decodeURIComponent(cleanPath);
  } catch {
    return { status: 'unavailable', available: false, httpStatus: 400, reason: 'Path file tidak valid' };
  }

  const relativePath = decoded.replace(/^\/+/, '');
  const resolvedRoot = path.resolve(localPublicDir);
  const target = path.resolve(resolvedRoot, relativePath);
  const rel = path.relative(resolvedRoot, target);

  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return { status: 'unavailable', available: false, httpStatus: 403, reason: 'Akses path ditolak' };
  }

  try {
    const stat = fs.statSync(target);
    if (!stat.isFile() || stat.size <= 0) {
      return { status: 'unavailable', available: false, httpStatus: 404, reason: 'File video kosong/tidak ditemukan' };
    }
    return { status: 'available', available: true, httpStatus: 200, reason: 'File lokal siap diputar' };
  } catch {
    return { status: 'unavailable', available: false, httpStatus: 404, reason: 'File video tidak ditemukan di server lokal' };
  }
}

function pickRecommendedServerIndex(checkedSources = [], preferredLabel = '') {
  if (!Array.isArray(checkedSources) || !checkedSources.length) return 0;

  // Prioritaskan server pribadi milik sendiri jika terkonfirmasi tersedia
  const customAvailableIdx = checkedSources.findIndex(
    (s) => s.custom && s.status === 'available'
  );
  if (customAvailableIdx >= 0) return customAvailableIdx;

  // Hormati preferensi pengguna hanya jika server tersebut terkonfirmasi tersedia
  if (preferredLabel) {
    const prefIdx = checkedSources.findIndex(
      (s) => s.label === preferredLabel && s.status === 'available'
    );
    if (prefIdx >= 0) return prefIdx;
  }

  const availableIdx = checkedSources.findIndex((s) => s.status === 'available');
  if (availableIdx >= 0) return availableIdx;

  // Jika tidak ada yang terkonfirmasi, cek apakah preferensi pengguna masih online
  if (preferredLabel) {
    const prefOnlineIdx = checkedSources.findIndex(
      (s) => s.label === preferredLabel && s.status === 'online'
    );
    if (prefOnlineIdx >= 0) return prefOnlineIdx;
  }

  const onlineIdx = checkedSources.findIndex((s) => s.status === 'online');
  if (onlineIdx >= 0) return onlineIdx;

  const unknownIdx = checkedSources.findIndex((s) => s.status === 'unknown');
  if (unknownIdx >= 0) return unknownIdx;

  return 0;
}

async function readTextPrefix(response, maxBytes = MAX_HTML_READ_BYTES) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const full = await response.text();
    return full.slice(0, maxBytes);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let received = 0;
  let result = '';

  try {
    while (received < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        received += value.byteLength;
        result += decoder.decode(value, { stream: true });
      }
    }
    result += decoder.decode();
  } finally {
    reader.cancel().catch(() => {});
  }

  return result;
}

async function probeEmbedSource(source, { fetchImpl = fetch, timeoutMs = DEFAULT_PROBE_TIMEOUT_MS, localPublicDir = '' } = {}) {
  const isDirect = source?.type === 'direct';
  const rawUrl = String(source?.url || '');

  // Untuk file lokal relatif (mis. /videos/film.mp4), cek langsung di folder public
  if (rawUrl.startsWith('/') && !rawUrl.startsWith('//')) {
    const startedAt = Date.now();
    const verdict = checkLocalPublicFile(rawUrl, localPublicDir);
    return {
      ...source,
      ...verdict,
      latencyMs: Date.now() - startedAt
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();

  try {
    const headers = {
      'User-Agent': BROWSER_USER_AGENT,
      Accept: isDirect
        ? 'video/*,application/vnd.apple.mpegurl,application/octet-stream,*/*;q=0.8'
        : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7'
    };
    if (isDirect) {
      headers.Range = 'bytes=0-1';
    }

    const response = await fetchImpl(rawUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers
    });

    if (isDirect) {
      const contentType = response.headers?.get?.('content-type') || '';
      if (response.body && typeof response.body.cancel === 'function') {
        response.body.cancel().catch(() => {});
      }
      const latencyMs = Date.now() - startedAt;
      const verdict = classifyDirectResponse(source, {
        httpStatus: response.status,
        contentType
      });
      return {
        ...source,
        ...verdict,
        latencyMs
      };
    }

    const html = await readTextPrefix(response);
    const latencyMs = Date.now() - startedAt;
    const verdict = classifyEmbedResponse(source, {
      httpStatus: response.status,
      finalUrl: response.url || rawUrl,
      html
    });

    return {
      ...source,
      ...verdict,
      latencyMs
    };
  } catch (error) {
    const latencyMs = Date.now() - startedAt;
    const verdict = isDirect
      ? classifyDirectResponse(source, { error })
      : classifyEmbedResponse(source, { error });
    return {
      ...source,
      ...verdict,
      latencyMs
    };
  } finally {
    clearTimeout(timer);
  }
}

async function checkAllEmbedSources(sources = [], options = {}) {
  const checked = await Promise.all(
    sources.map((source) => probeEmbedSource(source, options))
  );

  const availableCount = checked.filter((s) => s.status === 'available').length;
  const onlineCount = checked.filter((s) => s.status === 'online').length;
  const allUnavailable = checked.length > 0 && checked.every((s) => s.status === 'unavailable');
  const recommendedIndex = pickRecommendedServerIndex(checked);

  return {
    checkedAt: Date.now(),
    recommendedIndex,
    availableCount,
    onlineCount,
    allUnavailable,
    sources: checked
  };
}

module.exports = {
  STATUS_PRIORITY,
  extractTitle,
  classifyEmbedResponse,
  classifyDirectResponse,
  checkLocalPublicFile,
  pickRecommendedServerIndex,
  probeEmbedSource,
  checkAllEmbedSources
};
