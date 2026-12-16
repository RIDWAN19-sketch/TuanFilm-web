const API_BASE = '';
let currentSources = [];
let currentSourceIndex = 0;
let currentBrowseType = 'movie';
let gridPagination = { endpoint: null, page: 1, totalPages: 1, loading: false };
let currentDetailMedia = null;
let currentTvSeasonData = null;

// Hero Slider State
let heroItems = [];
let heroIndex = 0;
let heroTimer = null;

// Live TV State
let liveTvCountriesCache = null;
let liveTvState = { country: 'ID', category: 'Semua', query: '', channels: [], categories: [] };
let liveTvHls = null;

function escapeHTML(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

async function fetchJSON(url) {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (res.status === 401) {
        if (typeof window.forceAuthLogout === 'function') {
            window.forceAuthLogout('Sesi login Anda berakhir. Silakan masuk kembali.');
        }
        throw new Error('AUTH_REQUIRED');
    }
    if (res.status === 402) {
        const data = await res.json().catch(() => ({}));
        if (typeof window.openSubscriptionModal === 'function') {
            window.openSubscriptionModal({ locked: true, reason: data.error });
        }
        throw new Error('SUBSCRIPTION_REQUIRED');
    }
    if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
    }
    return res.json();
}

const COUNTRIES = {
    ID: '🇮🇩 Indonesia',
    KR: '🇰🇷 Korea Selatan',
    JP: '🇯🇵 Jepang',
    US: '🇺🇸 Amerika Serikat',
    TH: '🇹🇭 Thailand',
    IN: '🇮🇳 India',
    GB: '🇬🇧 Inggris',
    FR: '🇫🇷 Prancis',
    CN: '🇨🇳 Tiongkok',
    HK: '🇭🇰 Hong Kong'
};

const views = {
    netflixHome: document.getElementById('netflix-home-view'),
    grid: document.getElementById('grid-view'),
    detail: document.getElementById('detail-view'),
    player: document.getElementById('player-view'),
    liveTv: document.getElementById('live-tv-view')
};

const navbar = document.getElementById('navbar');
const searchInput = document.getElementById('search-input');
const searchBtn = document.getElementById('search-btn');
const genreSelect = document.getElementById('genre-select');
const countrySelect = document.getElementById('country-select');
const movieGrid = document.getElementById('movie-grid');
const sectionTitle = document.getElementById('section-title');
const countryPills = document.getElementById('country-pills');
const navLinks = document.querySelectorAll('.nav-links a');
const mylistBadge = document.getElementById('mylist-badge');
const loadMoreWrap = document.getElementById('load-more-wrap');
const loadMoreBtn = document.getElementById('load-more-btn');

let appListenersInitialized = false;

document.addEventListener('DOMContentLoaded', () => {
    updateMyListBadge();
    if (typeof window.initAuthGate === 'function') {
        window.initAuthGate(() => {
            if (!appListenersInitialized) {
                initEventListeners();
                appListenersInitialized = true;
            }
            handleRouting();
        });
    } else {
        initEventListeners();
        appListenersInitialized = true;
        handleRouting();
    }
});

function initEventListeners() {
    // Navbar transparent to solid on scroll
    let scrollTicking = false;
    window.addEventListener('scroll', () => {
        if (scrollTicking) return;
        scrollTicking = true;
        requestAnimationFrame(() => {
            navbar.classList.toggle('scrolled', window.scrollY > 40);
            scrollTicking = false;
        });
    }, { passive: true });

    navLinks.forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            const category = link.dataset.category;
            const route = link.dataset.route;

            setActiveNav(link);
            countrySelect.value = '';
            genreSelect.value = '';

            if (category) {
                currentBrowseType = 'movie';
                window.location.hash = `#category/${category}`;
            } else if (route === 'tv') {
                currentBrowseType = 'tv';
                window.location.hash = '#tv';
            } else if (route === 'live-tv') {
                window.location.hash = '#live-tv';
            } else if (route === 'mylist') {
                window.location.hash = '#mylist';
            } else {
                currentBrowseType = 'movie';
                window.location.hash = '';
            }
        });
    });

    searchBtn.addEventListener('click', handleSearch);
    searchInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') handleSearch();
    });

    // Filter Negara & Genre (bisa dipilih salah satu atau digabung keduanya)
    countrySelect.addEventListener('change', navigateWithFilters);
    genreSelect.addEventListener('change', navigateWithFilters);

    if (loadMoreBtn) {
        loadMoreBtn.addEventListener('click', () => {
            if (!gridPagination.loading && gridPagination.endpoint && gridPagination.page < gridPagination.totalPages) {
                fetchPaginatedGrid(gridPagination.endpoint, { reset: false });
            }
        });
    }

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeTrailerModal();
    });

    initHeroInteractions();
    window.addEventListener('hashchange', handleRouting);
}

function initHeroInteractions() {
    const heroEl = document.getElementById('hero-billboard');
    if (!heroEl) return;

    heroEl.addEventListener('mouseenter', stopHeroAutoSlide);
    heroEl.addEventListener('mouseleave', () => {
        if (views.netflixHome && views.netflixHome.style.display !== 'none') {
            startHeroAutoSlide();
        }
    });

    let touchStartX = 0;
    let touchStartY = 0;
    heroEl.addEventListener('touchstart', (e) => {
        if (!e.touches.length) return;
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
    }, { passive: true });

    heroEl.addEventListener('touchend', (e) => {
        if (!e.changedTouches.length || heroItems.length <= 1) return;
        const dx = e.changedTouches[0].clientX - touchStartX;
        const dy = e.changedTouches[0].clientY - touchStartY;
        if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) {
            goToHeroSlide(dx < 0 ? heroIndex + 1 : heroIndex - 1);
            startHeroAutoSlide();
        }
    }, { passive: true });
}

function navigateWithFilters(overrideType = null) {
    const code = countrySelect.value;
    const genreId = genreSelect.value;
    const type = overrideType || currentBrowseType || 'movie';
    currentBrowseType = type;
    setActiveNav(null);

    if (type === 'tv' && (code || genreId)) {
        const params = new URLSearchParams({ type: 'tv' });
        if (code) params.set('country', code);
        if (genreId) params.set('genre', genreId);
        window.location.hash = `#discover?${params.toString()}`;
    } else if (code && genreId) {
        window.location.hash = `#discover?country=${encodeURIComponent(code)}&genre=${encodeURIComponent(genreId)}`;
    } else if (code) {
        window.location.hash = `#country/${code}`;
    } else if (genreId) {
        window.location.hash = `#genre/${genreId}`;
    } else {
        window.location.hash = type === 'tv' ? '#tv' : '';
    }
}

function setActiveNav(activeLink) {
    navLinks.forEach(l => l.classList.remove('active'));
    if (activeLink) {
        activeLink.classList.add('active');
        if (window.innerWidth <= 768) {
            activeLink.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
        }
    }
}

async function handleRouting() {
    if (!window.currentAuthUser) return;
    if (window.currentAuthUser.subscription?.active === false) {
        if (typeof window.openSubscriptionModal === 'function') {
            window.openSubscriptionModal({ locked: true });
        }
        return;
    }
    const hash = window.location.hash;
    countryPills.style.display = 'none';
    resetPagination();
    closeTrailerModal();

    if (hash.startsWith('#movie/')) {
        const id = hash.replace('#movie/', '');
        showView('detail');
        loadMediaDetail('movie', id);
    } else if (hash.startsWith('#tv/')) {
        const id = hash.replace('#tv/', '');
        showView('detail');
        loadMediaDetail('tv', id);
    } else if (hash.startsWith('#play-tv/')) {
        const parts = hash.replace('#play-tv/', '').split('/');
        const id = parts[0];
        const season = parseInt(parts[1], 10) || 1;
        const episode = parseInt(parts[2], 10) || 1;
        showView('player');
        loadPlayer('tv', id, season, episode);
    } else if (hash.startsWith('#play/')) {
        const id = hash.replace('#play/', '');
        showView('player');
        loadPlayer('movie', id);
    } else if (hash === '#live-tv') {
        setActiveNav(document.querySelector('.nav-links a[data-route="live-tv"]'));
        showView('liveTv');
        loadLiveTvPage(liveTvState.country);
    } else if (hash === '#tv') {
        currentBrowseType = 'tv';
        countrySelect.value = '';
        genreSelect.value = '';
        setActiveNav(document.querySelector('.nav-links a[data-route="tv"]'));
        showView('netflixHome');
        loadHomeCatalog('tv');
    } else if (hash.startsWith('#category/')) {
        currentBrowseType = 'movie';
        const cat = hash.replace('#category/', '');
        setActiveNav(document.querySelector(`.nav-links a[data-category="${cat}"]`));
        showView('grid');
        loadCategoryMovies(cat);
    } else if (hash.startsWith('#discover?')) {
        const params = new URLSearchParams(hash.slice('#discover?'.length));
        const type = params.get('type') === 'tv' ? 'tv' : 'movie';
        const code = (params.get('country') || '').toUpperCase();
        const genreId = params.get('genre') || '';
        currentBrowseType = type;
        countrySelect.value = code;
        genreSelect.value = genreId;
        setActiveNav(null);
        showView('grid');
        loadDiscoverMovies({ type, country: code, genre: genreId });
    } else if (hash.startsWith('#country/')) {
        currentBrowseType = 'movie';
        const code = hash.replace('#country/', '').toUpperCase();
        countrySelect.value = code;
        genreSelect.value = '';
        setActiveNav(null);
        showView('grid');
        loadDiscoverMovies({ type: 'movie', country: code, genre: '' });
    } else if (hash.startsWith('#genre/')) {
        currentBrowseType = 'movie';
        const genreId = hash.replace('#genre/', '');
        countrySelect.value = '';
        genreSelect.value = genreId;
        setActiveNav(null);
        showView('grid');
        loadDiscoverMovies({ type: 'movie', country: '', genre: genreId });
    } else if (hash.startsWith('#search/')) {
        const query = decodeURIComponent(hash.replace('#search/', ''));
        setActiveNav(null);
        showView('grid');
        loadSearchResults(query);
    } else if (hash === '#mylist') {
        setActiveNav(document.querySelector('.nav-links a[data-route="mylist"]'));
        showView('grid');
        loadMyList();
    } else if (hash === '#history') {
        setActiveNav(null);
        showView('grid');
        loadWatchHistory();
    } else if (hash === '#continue') {
        setActiveNav(null);
        showView('grid');
        loadContinueWatching();
    } else {
        currentBrowseType = 'movie';
        countrySelect.value = '';
        genreSelect.value = '';
        setActiveNav(document.querySelector('.nav-links a[data-route="home"]'));
        showView('netflixHome');
        loadHomeCatalog('movie');
    }
}

function showView(viewName) {
    if (viewName !== 'player' && views.player) {
        const iframe = views.player.querySelector('iframe');
        if (iframe) iframe.src = '';
    }
    if (viewName !== 'liveTv') {
        stopLiveTvPlayer();
    }
    if (viewName !== 'netflixHome') {
        stopHeroAutoSlide();
    }

    Object.keys(views).forEach(key => {
        if (views[key]) {
            const active = key === viewName;
            views[key].style.display = active ? 'block' : 'none';
            views[key].classList.toggle('view-enter', active);
        }
    });
    window.scrollTo({ top: 0, behavior: 'instant' });
}

/* ================= STORAGE: DAFTAR SAYA & LANJUTKAN MENONTON ================= */
function getStoredList(key) {
    try {
        return JSON.parse(localStorage.getItem(key)) || [];
    } catch {
        return [];
    }
}

function saveStoredList(key, list) {
    localStorage.setItem(key, JSON.stringify(list));
}

function refreshMyListButtons() {
    document.querySelectorAll('.card-mylist-btn[data-id][data-type]').forEach(btn => {
        const saved = isInMyList(btn.dataset.id, btn.dataset.type);
        btn.classList.toggle('saved', saved);
        btn.textContent = saved ? '✓' : '+';
    });
    document.querySelectorAll('[data-mylist-detail-id][data-mylist-detail-type]').forEach(btn => {
        const saved = isInMyList(btn.dataset.mylistDetailId, btn.dataset.mylistDetailType);
        btn.textContent = saved ? '✓ Tersimpan di Daftar Saya' : '+ Tambah ke Daftar Saya';
    });
}

function normalizeMediaItem(raw) {
    const mediaType = raw?.media_type === 'tv' || (!raw?.title && raw?.name) ? 'tv' : 'movie';
    return {
        id: raw?.id,
        media_type: mediaType,
        title: raw?.title || raw?.name || 'Tanpa Judul',
        poster_path: raw?.poster_path || null,
        backdrop_path: raw?.backdrop_path || null,
        vote_average: raw?.vote_average || 0,
        release_date: raw?.release_date || raw?.first_air_date || '',
        overview: raw?.overview || '',
        season: raw?.season || null,
        episode: raw?.episode || null
    };
}

function getMediaPlayHash(item) {
    const media = normalizeMediaItem(item);
    return media.media_type === 'tv'
        ? `#play-tv/${media.id}/${media.season || 1}/${media.episode || 1}`
        : `#play/${media.id}`;
}

function getMediaDetailHash(item) {
    const media = normalizeMediaItem(item);
    return `#${media.media_type === 'tv' ? 'tv' : 'movie'}/${media.id}`;
}

function isInMyList(id, mediaType = 'movie') {
    return getStoredList('rdwn_mylist').some(
        m => String(m.id) === String(id) && (m.media_type || 'movie') === mediaType
    );
}

function toggleMyList(movieObj, event) {
    if (event) event.stopPropagation();
    const media = normalizeMediaItem(movieObj);
    let list = getStoredList('rdwn_mylist');
    const exists = list.some(
        m => String(m.id) === String(media.id) && (m.media_type || 'movie') === media.media_type
    );

    if (exists) {
        list = list.filter(
            m => !(String(m.id) === String(media.id) && (m.media_type || 'movie') === media.media_type)
        );
        showToast(`Dihapus dari Daftar Saya: ${media.title}`);
    } else {
        list.unshift({
            id: media.id,
            media_type: media.media_type,
            title: media.title,
            poster_path: media.poster_path,
            vote_average: media.vote_average,
            release_date: media.release_date
        });
        showToast(`Ditambahkan ke Daftar Saya: ${media.title}`);
    }

    saveStoredList('rdwn_mylist', list);
    updateMyListBadge();

    document.querySelectorAll(`.card-mylist-btn[data-id="${media.id}"][data-type="${media.media_type}"]`).forEach(btn => {
        const saved = !exists;
        btn.classList.toggle('saved', saved);
        btn.textContent = saved ? '✓' : '+';
    });

    document.querySelectorAll(`[data-mylist-detail-id="${media.id}"][data-mylist-detail-type="${media.media_type}"]`).forEach(btn => {
        const saved = !exists;
        btn.textContent = saved ? '✓ Tersimpan di Daftar Saya' : '+ Tambah ke Daftar Saya';
    });

    if (window.location.hash === '#mylist') {
        loadMyList();
    }
}

function addToContinueWatching(movie, extra = {}) {
    if (!movie || !movie.id) return;
    const media = normalizeMediaItem({ ...movie, ...extra });
    const item = {
        id: media.id,
        media_type: media.media_type,
        title: media.title,
        poster_path: media.poster_path,
        vote_average: media.vote_average,
        release_date: media.release_date,
        season: media.season,
        episode: media.episode,
        lastOpenedAt: Date.now(),
        positionSeconds: 0
    };
    const isSame = m => String(m.id) === String(item.id) && (m.media_type || 'movie') === item.media_type;
    let queue = getStoredList('rdwn_continue').filter(m => !isSame(m));
    queue.unshift(item);
    saveStoredList('rdwn_continue', queue.slice(0, 15));

    let history = getStoredList('rdwn_history').filter(m => !isSame(m));
    history.unshift(item);
    saveStoredList('rdwn_history', history.slice(0, 50));
}

function loadWatchHistory() {
    sectionTitle.textContent = 'Riwayat Tontonan';
    const history = getStoredList('rdwn_history');
    if (!history.length) {
        movieGrid.innerHTML = '<div class="no-results">Belum ada riwayat tontonan.</div>';
        return;
    }
    renderMovieGrid(history);
}

function loadContinueWatching() {
    sectionTitle.textContent = 'Lanjutkan Menonton';
    const queue = getStoredList('rdwn_continue');
    if (!queue.length) {
        movieGrid.innerHTML = '<div class="no-results">Belum ada film untuk dilanjutkan.</div>';
        return;
    }
    renderMovieGrid(queue);
}

function updateMyListBadge() {
    const count = getStoredList('rdwn_mylist').length;
    if (mylistBadge) mylistBadge.textContent = count;
}

function showToast(msg) {
    const toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(window._toastTimer);
    window._toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}

/* ================= NETFLIX HOME (FILM & SERIAL TV + HERO SLIDER) ================= */
function stopHeroAutoSlide() {
    if (heroTimer) {
        clearInterval(heroTimer);
        heroTimer = null;
    }
}

function startHeroAutoSlide() {
    stopHeroAutoSlide();
    if (heroItems.length > 1) {
        heroTimer = setInterval(() => {
            goToHeroSlide((heroIndex + 1) % heroItems.length);
        }, 7000);
    }
}

function goToHeroSlide(index) {
    if (!heroItems.length) return;
    heroIndex = ((index % heroItems.length) + heroItems.length) % heroItems.length;
    const heroEl = document.getElementById('hero-billboard');
    renderHeroBillboard(heroEl, heroItems[heroIndex]);
}

async function loadHomeCatalog(type = 'movie') {
    const heroEl = document.getElementById('hero-billboard');
    const rowsEl = document.getElementById('netflix-rows-container');
    rowsEl.innerHTML = `<div class="loading">Menyiapkan katalog ${type === 'tv' ? 'serial TV & drama' : 'film'} ala Netflix...</div>`;

    try {
        const endpoint = type === 'tv' ? '/api/tv/home' : '/api/movies/home';
        const data = await fetchJSON(`${API_BASE}${endpoint}`);

        const featuredList = data.featured || [];
        const fallbackRow = data.rows?.popular || [];
        heroItems = featuredList.length ? featuredList.slice(0, 5) : fallbackRow.slice(0, 5);
        heroItems.forEach(item => {
            if (item?.backdrop_path) {
                const img = new Image();
                img.src = `https://image.tmdb.org/t/p/original${item.backdrop_path}`;
            }
        });
        heroIndex = 0;
        renderHeroBillboard(heroEl, heroItems[0]);
        startHeroAutoSlide();

        const continueList = getStoredList('rdwn_continue');
        const continueRow = continueList.length
            ? [{ title: '⏯ Lanjutkan Menonton', movies: continueList, tag: 'Riwayat Anda' }]
            : [];

        const rowsConfig = type === 'tv'
            ? [
                ...continueRow,
                { title: '🔥 Serial Tren Minggu Ini', movies: data.rows.trending, tag: 'Top 20' },
                { title: '🇰🇷 K-Drama Populer', movies: data.rows.korea, tag: 'Korea Selatan' },
                { title: '🇯🇵 Anime & Serial Jepang', movies: data.rows.jepang, tag: 'Jepang' },
                { title: '🇮🇩 Serial Pilihan Indonesia', movies: data.rows.indonesia, tag: 'Indonesia' },
                { title: '📺 Serial Paling Populer', movies: data.rows.popular },
                { title: '📡 Sedang Tayang (On Air)', movies: data.rows.onTheAir },
                { title: '⭐ Rating Tertinggi', movies: data.rows.topRated }
            ]
            : [
                ...continueRow,
                { title: '🔥 Sedang Tren Minggu Ini', movies: data.rows.trending, tag: 'Top 20' },
                { title: '🇮🇩 Film Pilihan Indonesia', movies: data.rows.indonesia, tag: 'Kategori Negara' },
                { title: '🇰🇷 Sinema Populer Korea Selatan', movies: data.rows.korea, tag: 'Kategori Negara' },
                { title: '🎬 Paling Populer', movies: data.rows.popular },
                { title: '🍿 Sedang Tayang di Bioskop', movies: data.rows.nowPlaying },
                { title: '⭐ Rating Tertinggi Sepanjang Masa', movies: data.rows.topRated },
                { title: '📅 Segera Tayang', movies: data.rows.upcoming }
            ];

        rowsEl.innerHTML = rowsConfig.map((row, idx) => renderHorizontalRow(row, idx)).join('');
    } catch (err) {
        stopHeroAutoSlide();
        rowsEl.innerHTML = err.message === 'SUBSCRIPTION_REQUIRED'
            ? '<div class="error">🔒 Akses terkunci — wajib langganan 1 bulan Rp 30.000 via QRIS.</div>'
            : '<div class="error">Gagal memuat katalog. Periksa koneksi Anda.</div>';
    }
}

function renderHeroBillboard(container, rawMedia) {
    if (!container || !rawMedia) return;
    const media = normalizeMediaItem(rawMedia);
    const backdrop = media.backdrop_path
        ? `https://image.tmdb.org/t/p/original${media.backdrop_path}`
        : '';
    const matchPercent = media.vote_average ? Math.round(media.vote_average * 10) : 88;
    const year = media.release_date ? media.release_date.split('-')[0] : '2026';
    const badgeLabel = media.media_type === 'tv' ? 'N SERIES UNGGULAN' : 'N FILM UNGGULAN';

    const sliderControls = heroItems.length > 1
        ? `
            <button class="hero-arrow prev" type="button" onclick="goToHeroSlide(${heroIndex - 1}); startHeroAutoSlide();" aria-label="Slide sebelumnya">‹</button>
            <button class="hero-arrow next" type="button" onclick="goToHeroSlide(${heroIndex + 1}); startHeroAutoSlide();" aria-label="Slide berikutnya">›</button>
            <div class="hero-dots">
                ${heroItems.map((_, idx) => `<button type="button" class="hero-dot ${idx === heroIndex ? 'active' : ''}" onclick="goToHeroSlide(${idx}); startHeroAutoSlide();" aria-label="Slide ${idx + 1}"></button>`).join('')}
            </div>
        `
        : '';

    container.style.backgroundImage = `url('${backdrop}')`;
    container.innerHTML = `
        <div class="hero-content">
            <span class="hero-badge">${badgeLabel}</span>
            <h1 class="hero-title">${escapeHTML(media.title)}</h1>
            <div class="hero-meta">
                <span class="match-score">${matchPercent}% Cocok</span>
                <span>${escapeHTML(year)}</span>
                <span>★ ${media.vote_average ? Number(media.vote_average).toFixed(1) : 'N/A'}</span>
                <span>HD</span>
            </div>
            <p class="hero-overview">${escapeHTML(media.overview || 'Saksikan kisah seru dan sinematografi memukau hanya di TuanFilm.')}</p>
            <div class="hero-actions">
                <button class="btn-netflix-play" onclick="location.hash='${getMediaPlayHash(media)}'">
                    ▶ Putar
                </button>
                <button class="btn-netflix-info" onclick="location.hash='${getMediaDetailHash(media)}'">
                    ⓘ Info Selengkapnya
                </button>
            </div>
        </div>
        ${sliderControls}
    `;
}

function renderHorizontalRow(row, idx) {
    if (!row.movies || !row.movies.length) return '';
    const rowId = `row-track-${idx}`;
    const cards = row.movies.map(m => createMovieCardHTML(m)).join('');

    return `
        <div class="row-section">
            <div class="row-header">
                <h2 class="row-title">
                    ${row.title}
                    ${row.tag ? `<span class="tag-transparent">${row.tag}</span>` : ''}
                </h2>
            </div>
            <div class="slider-wrapper">
                <button class="slider-arrow left" onclick="scrollRow('${rowId}', -1)" aria-label="Geser Kiri">‹</button>
                <div class="row-posters" id="${rowId}">
                    ${cards}
                </div>
                <button class="slider-arrow right" onclick="scrollRow('${rowId}', 1)" aria-label="Geser Kanan">›</button>
            </div>
        </div>
    `;
}

function scrollRow(rowId, direction) {
    const track = document.getElementById(rowId);
    if (!track) return;
    const scrollAmount = track.clientWidth * 0.8;
    track.scrollBy({ left: direction * scrollAmount, behavior: 'smooth' });
}

function createMovieCardHTML(rawItem) {
    const media = normalizeMediaItem(rawItem);
    const poster = media.poster_path
        ? `https://image.tmdb.org/t/p/w500${media.poster_path}`
        : 'https://via.placeholder.com/500x750?text=No+Poster';
    const rating = media.vote_average ? Number(media.vote_average).toFixed(1) : 'N/A';
    const year = media.release_date ? media.release_date.split('-')[0] : '';
    const saved = isInMyList(media.id, media.media_type);
    const safeMovieData = JSON.stringify({
        id: media.id,
        media_type: media.media_type,
        title: media.title,
        poster_path: media.poster_path,
        vote_average: media.vote_average,
        release_date: media.release_date
    }).replace(/'/g, "&apos;");
    const tvTag = media.media_type === 'tv'
        ? `<span class="media-badge">${media.season && media.episode ? `TV • S${media.season} E${media.episode}` : 'SERIES'}</span>`
        : '';

    return `
        <div class="movie-card" onclick="location.hash='${getMediaDetailHash(media)}'">
            <div class="poster-wrapper">
                <img src="${poster}" alt="${escapeHTML(media.title)}" loading="lazy">
                <span class="rating">★ ${rating}</span>
                ${tvTag}
                <button class="card-mylist-btn ${saved ? 'saved' : ''}"
                        data-id="${escapeHTML(media.id)}"
                        data-type="${media.media_type}"
                        title="Simpan ke Daftar Saya"
                        onclick='toggleMyList(${safeMovieData}, event)'>
                    ${saved ? '✓' : '+'}
                </button>
            </div>
            <div class="movie-info">
                <h3 class="movie-title">${escapeHTML(media.title)}</h3>
                <span class="movie-year">${escapeHTML(year)}</span>
            </div>
        </div>
    `;
}

/* ================= PAGINATION & GRID VIEWS ================= */
function resetPagination() {
    gridPagination = { endpoint: null, page: 1, totalPages: 1, loading: false };
    if (loadMoreWrap) loadMoreWrap.style.display = 'none';
    if (loadMoreBtn) {
        loadMoreBtn.disabled = false;
        loadMoreBtn.textContent = 'Muat Lebih Banyak';
    }
}

function updatePaginationUI() {
    if (!loadMoreWrap || !loadMoreBtn) return;
    const hasMore = gridPagination.endpoint && gridPagination.page < gridPagination.totalPages;
    loadMoreWrap.style.display = hasMore ? 'flex' : 'none';
    loadMoreBtn.disabled = gridPagination.loading;
    loadMoreBtn.textContent = gridPagination.loading ? 'Memuat...' : 'Muat Lebih Banyak';
}

async function fetchPaginatedGrid(endpoint, { reset = true } = {}) {
    if (gridPagination.loading) return;
    const nextPage = reset ? 1 : gridPagination.page + 1;
    gridPagination.endpoint = endpoint;
    gridPagination.loading = true;

    if (reset) {
        movieGrid.innerHTML = '<div class="loading">Memuat daftar tontonan...</div>';
        if (loadMoreWrap) loadMoreWrap.style.display = 'none';
    } else {
        updatePaginationUI();
    }

    try {
        const separator = endpoint.includes('?') ? '&' : '?';
        const data = await fetchJSON(`${API_BASE}${endpoint}${separator}page=${nextPage}`);
        const items = data.results || [];

        gridPagination.page = data.page || nextPage;
        gridPagination.totalPages = Math.min(data.total_pages || 1, 500);

        if (reset) {
            renderMovieGrid(items);
        } else if (items.length) {
            movieGrid.insertAdjacentHTML('beforeend', items.map(createMovieCardHTML).join(''));
        }
    } catch (err) {
        if (reset) {
            movieGrid.innerHTML = '<div class="error">Gagal memuat daftar film.</div>';
        } else {
            showToast('Gagal memuat halaman berikutnya.');
        }
    } finally {
        gridPagination.loading = false;
        updatePaginationUI();
    }
}

async function loadCategoryMovies(category) {
    const titles = {
        'popular': 'Film Populer',
        'now-playing': 'Sedang Tayang',
        'top-rated': 'Rating Tinggi',
        'upcoming': 'Segera Tayang'
    };
    sectionTitle.textContent = titles[category] || 'Daftar Film';
    await fetchPaginatedGrid(`/api/movies/${category}`, { reset: true });
}

async function loadDiscoverMovies({ type = 'movie', country = '', genre = '' }) {
    const countryLabel = country ? (COUNTRIES[country] || country) : '';
    const genreName = genre
        ? (Array.from(genreSelect.options).find(opt => opt.value === String(genre))?.text || 'Genre')
        : '';
    const prefix = type === 'tv' ? 'Series & Drama' : 'Film';

    if (country && genre) {
        sectionTitle.textContent = `${prefix} • ${countryLabel} • ${genreName}`;
    } else if (country) {
        sectionTitle.textContent = `${prefix} Negara: ${countryLabel}`;
    } else if (genre) {
        sectionTitle.textContent = `${prefix} • Genre: ${genreName}`;
    } else {
        sectionTitle.textContent = `Daftar ${prefix}`;
    }

    renderCountryPills(country, type);

    const params = new URLSearchParams();
    if (country) params.set('country', country);
    if (genre) params.set('genre', genre);
    const endpoint = type === 'tv'
        ? `/api/tv/discover?${params.toString()}`
        : `/api/movies/discover?${params.toString()}`;

    await fetchPaginatedGrid(endpoint, { reset: true });
}

function selectCountryPill(code) {
    countrySelect.value = (code && countrySelect.value === code && genreSelect.value) ? '' : code;
    navigateWithFilters();
}

function switchDiscoverType(type) {
    navigateWithFilters(type);
}

function renderCountryPills(activeCode, activeType = 'movie') {
    countryPills.style.display = 'flex';
    const typeToggle = `
        <button class="country-pill ${activeType === 'movie' ? 'active' : ''}" onclick="switchDiscoverType('movie')">🎬 Film</button>
        <button class="country-pill ${activeType === 'tv' ? 'active' : ''}" onclick="switchDiscoverType('tv')">📺 Series</button>
    `;
    const allPill = genreSelect.value
        ? `<button class="country-pill ${!activeCode ? 'active' : ''}" onclick="selectCountryPill('')">🌍 Semua Negara</button>`
        : '';
    const countryButtons = Object.entries(COUNTRIES).map(([code, name]) => `
        <button class="country-pill ${code === activeCode ? 'active' : ''}"
                onclick="selectCountryPill('${code}')">
            ${name}
        </button>
    `).join('');
    countryPills.innerHTML = typeToggle + allPill + countryButtons;
}

function handleSearch() {
    const query = searchInput.value.trim();
    if (query) {
        window.location.hash = `#search/${encodeURIComponent(query)}`;
    }
}

async function loadSearchResults(query) {
    sectionTitle.textContent = `Hasil Pencarian: "${query}"`;
    await fetchPaginatedGrid(`/api/search/multi?q=${encodeURIComponent(query)}`, { reset: true });
}

function loadMyList() {
    sectionTitle.textContent = 'Daftar Saya (Watchlist)';
    const savedMovies = getStoredList('rdwn_mylist');
    if (!savedMovies.length) {
        movieGrid.innerHTML = '<div class="no-results">Daftar Saya masih kosong. Klik tombol <strong>+</strong> pada poster film untuk menyimpannya.</div>';
        return;
    }
    renderMovieGrid(savedMovies);
}

function renderMovieGrid(movies) {
    if (!movies || movies.length === 0) {
        movieGrid.innerHTML = '<div class="no-results">Film tidak ditemukan.</div>';
        return;
    }
    movieGrid.innerHTML = movies.map(movie => createMovieCardHTML(movie)).join('');
}

/* ================= MODAL TRAILER YOUTUBE ================= */
function openTrailerModal(youtubeKey) {
    const modal = document.getElementById('trailer-modal');
    const wrap = document.getElementById('trailer-embed-wrap');
    if (!modal || !wrap || !youtubeKey) return;
    wrap.innerHTML = `<iframe src="https://www.youtube.com/embed/${encodeURIComponent(youtubeKey)}?autoplay=1" allowfullscreen allow="autoplay; encrypted-media"></iframe>`;
    modal.hidden = false;
}

function closeTrailerModal() {
    const modal = document.getElementById('trailer-modal');
    const wrap = document.getElementById('trailer-embed-wrap');
    if (wrap) wrap.innerHTML = '';
    if (modal) modal.hidden = true;
}

/* ================= DETAIL FILM / SERIAL TV + TRAILER + EPISODE ================= */
async function loadMediaDetail(mediaType, id) {
    const isTv = mediaType === 'tv';
    views.detail.innerHTML = `<div class="loading" style="padding-top: 8rem;">Memuat detail ${isTv ? 'serial TV' : 'film'}...</div>`;
    try {
        const prefix = isTv ? '/api/tv' : '/api/movies';
        const [detail, credits] = await Promise.all([
            fetchJSON(`${API_BASE}${prefix}/detail/${id}`),
            fetchJSON(`${API_BASE}${prefix}/credits/${id}`)
        ]);
        const media = normalizeMediaItem({ ...detail, media_type: mediaType });
        currentDetailMedia = detail;

        const backdrop = media.backdrop_path
            ? `https://image.tmdb.org/t/p/original${media.backdrop_path}`
            : '';
        const poster = media.poster_path
            ? `https://image.tmdb.org/t/p/w500${media.poster_path}`
            : 'https://via.placeholder.com/500x750?text=No+Poster';

        const cast = credits.cast ? credits.cast.slice(0, 8).map(c => c.name).join(', ') : '-';
        const genres = detail.genres ? detail.genres.map(g => g.name).join(', ') : '-';
        const countries = detail.production_countries ? detail.production_countries.map(c => c.name).join(', ') : '-';
        const saved = isInMyList(media.id, mediaType);

        const safeMovieData = JSON.stringify({
            id: media.id,
            media_type: mediaType,
            title: media.title,
            poster_path: media.poster_path,
            vote_average: media.vote_average,
            release_date: media.release_date
        }).replace(/'/g, "&apos;");

        const continueMatch = getStoredList('rdwn_continue').find(
            m => String(m.id) === String(media.id) && (m.media_type || 'movie') === mediaType
        );
        const validSeasons = isTv
            ? (detail.seasons || []).filter(s => s.season_number > 0)
            : [];
        const defaultSeason = continueMatch?.season || validSeasons[0]?.season_number || 1;
        const defaultEpisode = continueMatch?.episode || 1;
        const playHash = isTv ? `#play-tv/${media.id}/${defaultSeason}/${defaultEpisode}` : `#play/${media.id}`;
        const playBtnLabel = isTv
            ? (continueMatch ? `▶ Lanjutkan S${defaultSeason} E${defaultEpisode}` : `▶ Putar S${defaultSeason} E1`)
            : '▶ Tonton Sekarang';

        const runtimeText = isTv
            ? (detail.number_of_seasons ? `${detail.number_of_seasons} Season` : '')
            : (detail.runtime ? `${detail.runtime} Menit` : '');

        const trailerBtn = detail.trailerKey
            ? `<button class="btn-trailer" type="button" onclick="openTrailerModal('${detail.trailerKey}')">🎬 Tonton Trailer</button>`
            : '';

        const seasonsSection = isTv && validSeasons.length
            ? `
                <div class="episodes-section">
                    <div class="season-header">
                        <h3>Daftar Season & Episode</h3>
                        <select id="season-select" class="glass-select" onchange="loadSeasonEpisodes('${media.id}', this.value)">
                            ${validSeasons.map(s => `<option value="${s.season_number}" ${s.season_number === defaultSeason ? 'selected' : ''}>Season ${s.season_number} (${s.episode_count || 0} Episode)</option>`).join('')}
                        </select>
                    </div>
                    <div id="episodes-grid" class="episodes-grid">
                        <div class="loading">Memuat daftar episode...</div>
                    </div>
                </div>
            `
            : '';

        views.detail.innerHTML = `
            <div class="detail-header" style="background-image: linear-gradient(to bottom, rgba(20,20,20,0.65), #141414), url('${backdrop}')">
                <div class="detail-container">
                    <button class="back-btn" onclick="history.back()">← Kembali</button>
                    <div class="detail-content">
                        <img src="${poster}" alt="${escapeHTML(media.title)}" class="detail-poster">
                        <div class="detail-info">
                            <h1>${escapeHTML(media.title)}</h1>
                            <div class="meta">
                                <span class="match-score">★ ${media.vote_average ? Number(media.vote_average).toFixed(1) : 'N/A'}</span>
                                <span>${media.release_date ? escapeHTML(media.release_date.split('-')[0]) : ''}</span>
                                ${runtimeText ? `<span>${escapeHTML(runtimeText)}</span>` : ''}
                                <span>🌍 ${escapeHTML(countries)}</span>
                            </div>
                            <p class="genres"><strong>Genre:</strong> ${escapeHTML(genres)}</p>
                            <p class="overview">${escapeHTML(media.overview || 'Deskripsi tidak tersedia.')}</p>
                            <p class="cast"><strong>Pemeran:</strong> ${escapeHTML(cast)}</p>

                            <div class="detail-actions">
                                <button class="play-btn" onclick="location.hash='${playHash}'">
                                    ${playBtnLabel}
                                </button>
                                ${trailerBtn}
                                <button class="btn-netflix-info"
                                        data-mylist-detail-id="${escapeHTML(media.id)}"
                                        data-mylist-detail-type="${mediaType}"
                                        onclick='toggleMyList(${safeMovieData})'>
                                    ${saved ? '✓ Tersimpan di Daftar Saya' : '+ Tambah ke Daftar Saya'}
                                </button>
                            </div>
                        </div>
                    </div>

                    ${seasonsSection}

                    ${detail.recommendations && detail.recommendations.length ? `
                        <div style="margin-top: 3rem;">
                            <h3 style="margin-bottom: 1.2rem; font-size: 1.35rem;">${isTv ? 'Serial Serupa Lainnya' : 'Film Serupa Lainnya'}</h3>
                            <div class="movie-grid">
                                ${detail.recommendations.map(rec => createMovieCardHTML({ ...rec, media_type: mediaType })).join('')}
                            </div>
                        </div>
                    ` : ''}
                </div>
            </div>
        `;

        if (isTv && validSeasons.length) {
            loadSeasonEpisodes(media.id, defaultSeason);
        }
    } catch (err) {
        views.detail.innerHTML = `<div class="error" style="padding-top: 8rem;">Gagal memuat detail ${isTv ? 'serial TV' : 'film'}.</div>`;
    }
}

async function loadSeasonEpisodes(tvId, seasonNumber) {
    const grid = document.getElementById('episodes-grid');
    if (!grid) return;
    grid.innerHTML = '<div class="loading">Memuat episode...</div>';

    try {
        const data = await fetchJSON(`${API_BASE}/api/tv/season/${tvId}/${seasonNumber}`);
        const episodes = data.episodes || [];
        currentTvSeasonData = data;

        if (!episodes.length) {
            grid.innerHTML = '<div class="no-results">Belum ada daftar episode untuk season ini.</div>';
            return;
        }

        grid.innerHTML = episodes.map(ep => `
            <button class="episode-card" type="button" onclick="location.hash='#play-tv/${escapeHTML(tvId)}/${escapeHTML(seasonNumber)}/${ep.episode_number}'">
                <div class="episode-card-top">
                    <span>Episode ${ep.episode_number}</span>
                    <span>${ep.runtime ? ep.runtime + ' mnt' : ''}</span>
                </div>
                <div class="episode-card-title">${escapeHTML(ep.name || 'Episode ' + ep.episode_number)}</div>
                <div class="episode-card-overview">${escapeHTML(ep.overview || 'Klik untuk memutar episode ini.')}</div>
            </button>
        `).join('');
    } catch (err) {
        grid.innerHTML = '<div class="error">Gagal memuat daftar episode.</div>';
    }
}

/* ================= PLAYER VIDEO (FILM & SERIAL TV) ================= */
async function loadPlayer(mediaType, id, season = 1, episode = 1) {
    const isTv = mediaType === 'tv';
    views.player.innerHTML = '<div class="loading">Memuat pemutar video...</div>';
    try {
        const playUrl = isTv ? `/api/tv/play/${id}/${season}/${episode}` : `/api/movies/play/${id}`;
        const detailUrl = isTv ? `/api/tv/detail/${id}` : `/api/movies/detail/${id}`;
        const requests = [fetchJSON(`${API_BASE}${playUrl}`), fetchJSON(`${API_BASE}${detailUrl}`)];
        if (isTv) requests.push(fetchJSON(`${API_BASE}/api/tv/season/${id}/${season}`));

        const [playData, detail, seasonData = null] = await Promise.all(requests);

        addToContinueWatching({ ...detail, media_type: mediaType }, isTv ? { season, episode } : {});

        currentSources = playData.sources || [];
        currentSourceIndex = 0;

        renderPlayerUI({ mediaType, detail, season, episode, seasonData });
    } catch (err) {
        views.player.innerHTML = '<div class="error">Gagal memuat pemutar video.</div>';
    }
}

function renderPlayerUI({ mediaType, detail, season = 1, episode = 1, seasonData = null }) {
    if (!currentSources.length) {
        views.player.innerHTML = '<div class="error">Server tidak tersedia.</div>';
        return;
    }

    const isTv = mediaType === 'tv';
    const media = normalizeMediaItem({ ...detail, media_type: mediaType });
    const currentSource = currentSources[currentSourceIndex];

    const serverButtons = currentSources.map((src, idx) => `
        <button class="server-btn ${idx === currentSourceIndex ? 'active' : ''}" 
                onclick="changeServer(${idx})">
            ${src.label}
        </button>
    `).join('');

    const totalEpisodes = seasonData?.episodes?.length || 0;
    const episodeNav = isTv
        ? `
            <div class="player-episode-nav">
                <button type="button" ${episode <= 1 ? 'disabled' : ''} onclick="location.hash='#play-tv/${media.id}/${season}/${episode - 1}'">
                    ← Episode Sebelumnya
                </button>
                <button type="button" ${totalEpisodes && episode >= totalEpisodes ? 'disabled' : ''} onclick="location.hash='#play-tv/${media.id}/${season}/${episode + 1}'">
                    Episode Berikutnya →
                </button>
            </div>
        `
        : '';

    const playingTitle = isTv
        ? `${media.title} — Season ${season} Episode ${episode}`
        : media.title;

    views.player.innerHTML = `
        <div class="player-container">
            <button class="back-btn" onclick="location.hash='${getMediaDetailHash(media)}'">← Kembali ke Detail</button>
            <h2 style="margin-bottom: 0.75rem;">Sedang Memutar: ${escapeHTML(playingTitle)}</h2>
            ${episodeNav}
            
            <div class="iframe-wrapper">
                <iframe src="${currentSource.url}" 
                        allowfullscreen 
                        frameborder="0" 
                        scrolling="no"
                        allow="autoplay; encrypted-media">
                </iframe>
            </div>

            <div class="server-selector">
                <h3>Pilih Server Streaming (Ganti jika pemutar error atau blank):</h3>
                <div class="server-list">
                    ${serverButtons}
                </div>
            </div>
        </div>
    `;
}

function changeServer(index) {
    currentSourceIndex = index;
    const iframe = document.querySelector('.iframe-wrapper iframe');
    if (iframe) {
        iframe.src = currentSources[index].url;
    }

    document.querySelectorAll('.server-btn').forEach((btn, idx) => {
        btn.classList.toggle('active', idx === index);
    });
}

/* ================= SIARAN TV LANGSUNG (SELURUH NEGARA) ================= */
const PINNED_TV_COUNTRIES = ['ID', 'MY', 'SG', 'KR', 'JP', 'US', 'UK', 'SA', 'IN', 'TH'];

function stopLiveTvPlayer() {
    if (liveTvHls) {
        liveTvHls.destroy();
        liveTvHls = null;
    }
    const video = document.getElementById('livetv-video');
    if (video) {
        video.pause();
        video.removeAttribute('src');
        video.load();
    }
}

async function loadLiveTvPage(countryCode = 'ID') {
    const container = views.liveTv;
    if (!container) return;

    liveTvState.country = (countryCode || 'ID').toUpperCase();
    liveTvState.category = 'Semua';
    liveTvState.query = '';
    stopLiveTvPlayer();

    container.innerHTML = '<div class="loading">Memuat daftar negara & saluran TV langsung...</div>';

    try {
        const [countriesData, channelsData] = await Promise.all([
            liveTvCountriesCache
                ? Promise.resolve(liveTvCountriesCache)
                : fetchJSON(`${API_BASE}/api/live-tv/countries`),
            fetchJSON(`${API_BASE}/api/live-tv/channels?country=${encodeURIComponent(liveTvState.country)}&protocol=all`)
        ]);

        liveTvCountriesCache = countriesData;
        liveTvState.channels = channelsData.channels || [];
        const hasPopular = liveTvState.channels.some(ch => ch.isPopular);
        liveTvState.categories = [
            'Semua',
            ...(hasPopular ? ['Populer'] : []),
            ...(channelsData.categories || [])
        ];

        renderLiveTvShell(countriesData.countries || []);
        renderLiveTvCategories();
        renderLiveTvChannels();

        if (liveTvState.channels.length) {
            const initialIdx = window.location.protocol === 'https:'
                ? Math.max(0, liveTvState.channels.findIndex(ch => ch.isHttps))
                : 0;
            playLiveTvChannel(initialIdx, false);
        }
    } catch (err) {
        container.innerHTML = '<div class="error">Gagal memuat siaran TV langsung. Silakan coba negara lain atau muat ulang.</div>';
    }
}

function renderLiveTvShell(countries) {
    const pinned = PINNED_TV_COUNTRIES
        .map(code => countries.find(c => c.code === code))
        .filter(Boolean);
    const pinnedSet = new Set(PINNED_TV_COUNTRIES);
    const others = countries.filter(c => !pinnedSet.has(c.code));

    const buildOption = c => `<option value="${escapeHTML(c.code)}" ${c.code === liveTvState.country ? 'selected' : ''}>${escapeHTML(c.flag || '🌍')} ${escapeHTML(c.name)} (${escapeHTML(c.code)})</option>`;

    views.liveTv.innerHTML = `
        <div class="livetv-header">
            <h2 id="section-title">📡 Siaran TV Langsung Seluruh Negara</h2>
            <div class="livetv-controls">
                <select id="livetv-country-select" class="glass-select" aria-label="Pilih Negara TV" onchange="loadLiveTvPage(this.value)">
                    <optgroup label="Negara Populer">
                        ${pinned.map(buildOption).join('')}
                    </optgroup>
                    <optgroup label="Seluruh Negara">
                        ${others.map(buildOption).join('')}
                    </optgroup>
                </select>
                <input id="livetv-search-input" class="livetv-search" type="search" placeholder="Cari saluran TV..." oninput="filterLiveTvSearch(this.value)">
            </div>
        </div>

        <div class="livetv-player-box">
            <div class="livetv-player-bar">
                <div class="livetv-now-title">
                    <span class="channel-live-dot"></span>
                    <span id="livetv-now-name">${liveTvState.channels.length ? 'Pilih saluran TV' : 'Tidak ada saluran HTTPS aktif'}</span>
                </div>
                <span id="livetv-channel-count" style="font-size:0.85rem;color:#aaa;">${liveTvState.channels.length} saluran tersedia</span>
            </div>
            <video id="livetv-video" class="livetv-video" controls playsinline></video>
            <div id="livetv-status" class="livetv-status">Pilih salah satu saluran TV di bawah untuk menonton siaran langsung.</div>
        </div>

        <div id="livetv-categories" class="livetv-categories"></div>
        <div id="livetv-grid" class="livetv-grid"></div>
    `;
}

function renderLiveTvCategories() {
    const catWrap = document.getElementById('livetv-categories');
    if (!catWrap) return;
    catWrap.innerHTML = liveTvState.categories.map(cat => `
        <button type="button" class="country-pill ${cat === liveTvState.category ? 'active' : ''}" onclick="selectLiveTvCategory('${escapeHTML(cat)}')">
            ${escapeHTML(cat)}
        </button>
    `).join('');
}

function selectLiveTvCategory(cat) {
    liveTvState.category = cat;
    renderLiveTvCategories();
    renderLiveTvChannels();
}

function filterLiveTvSearch(q) {
    liveTvState.query = (q || '').trim().toLowerCase();
    renderLiveTvChannels();
}

function getFilteredLiveChannels() {
    return liveTvState.channels
        .map((ch, idx) => ({ ...ch, _idx: idx }))
        .filter(ch => {
            const matchCat = liveTvState.category === 'Semua'
                || (liveTvState.category === 'Populer' ? ch.isPopular : ch.category === liveTvState.category);
            const matchQuery = !liveTvState.query || ch.name.toLowerCase().includes(liveTvState.query);
            return matchCat && matchQuery;
        });
}

function renderLiveTvChannels() {
    const grid = document.getElementById('livetv-grid');
    if (!grid) return;

    const list = getFilteredLiveChannels();
    if (!list.length) {
        grid.innerHTML = '<div class="no-results">Saluran TV tidak ditemukan untuk filter ini.</div>';
        return;
    }

    grid.innerHTML = list.map(ch => `
        <button type="button" class="channel-card" data-channel-idx="${ch._idx}" onclick="playLiveTvChannel(${ch._idx}, true)">
            ${ch.isPopular ? '<span class="channel-popular-badge">Populer</span>' : ''}
            <div class="channel-logo-wrap">
                ${ch.logo
                    ? `<img src="${escapeHTML(ch.logo)}" alt="${escapeHTML(ch.name)}" loading="lazy" onerror="this.style.display='none'">`
                    : '<span>📺</span>'}
            </div>
            <div class="channel-name">${escapeHTML(ch.name)}</div>
            <div class="channel-cat">${escapeHTML(ch.category)}${ch.isHttps ? '' : ' • HTTP'}</div>
        </button>
    `).join('');
}

function playLiveTvChannel(channelIdx, scrollToPlayer = true) {
    const channel = liveTvState.channels[channelIdx];
    const video = document.getElementById('livetv-video');
    const nowName = document.getElementById('livetv-now-name');
    const statusEl = document.getElementById('livetv-status');
    if (!channel || !video || !nowName || !statusEl) return;

    document.querySelectorAll('.channel-card').forEach(card => {
        card.classList.toggle('active', Number(card.dataset.channelIdx) === channelIdx);
    });

    nowName.textContent = `${channel.name} (${channel.category})`;
    statusEl.className = 'livetv-status';
    statusEl.textContent = `Menghubungkan ke siaran ${channel.name}...`;

    stopLiveTvPlayer();

    if (window.Hls && window.Hls.isSupported()) {
        liveTvHls = new window.Hls({ enableWorker: true, lowLatencyMode: true });
        liveTvHls.loadSource(channel.url);
        liveTvHls.attachMedia(video);
        liveTvHls.on(window.Hls.Events.MANIFEST_PARSED, () => {
            statusEl.textContent = `Siaran langsung aktif: ${channel.name}`;
            video.play().catch(() => {
                statusEl.textContent = `Siap diputar: klik tombol Play pada pemutar untuk menonton ${channel.name}.`;
            });
        });
        liveTvHls.on(window.Hls.Events.ERROR, (_, data) => {
            if (data?.fatal) {
                statusEl.className = 'livetv-status error';
                statusEl.textContent = (window.location.protocol === 'https:' && !channel.isHttps)
                    ? `Siaran ${channel.name} menggunakan stream HTTP yang diblokir browser pada halaman HTTPS. Silakan pilih saluran HTTPS lain.`
                    : `Siaran ${channel.name} sedang offline atau tidak mengizinkan pemutaran web. Silakan pilih saluran lain.`;
                stopLiveTvPlayer();
            }
        });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = channel.url;
        video.onloadedmetadata = () => {
            statusEl.textContent = `Siaran langsung aktif: ${channel.name}`;
            video.play().catch(() => {});
        };
        video.onerror = () => {
            statusEl.className = 'livetv-status error';
            statusEl.textContent = `Siaran ${channel.name} gagal dimuat. Silakan pilih saluran lain.`;
        };
    } else {
        statusEl.className = 'livetv-status error';
        statusEl.textContent = 'Browser Anda tidak mendukung pemutaran siaran HLS.';
    }

    if (scrollToPlayer) {
        video.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
}
