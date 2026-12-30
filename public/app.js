const API_BASE = '';
let currentSources = [];
let currentSourceIndex = 0;
let currentBrowseType = 'movie';
let gridPagination = { endpoint: null, page: 1, totalPages: 1, loading: false };
let currentDetailMedia = null;
let currentPlayerContext = null;
let activeServerCheckController = null;
let playerSessionCounter = 0;
let infiniteScrollObserver = null;
let activeSearchSuggestController = null;
let searchSuggestTimer = null;

// Registry aman untuk menyimpan objek media tanpa menyisipkan JSON ke atribut onclick
const mediaRegistry = new Map();

// Hero Slider State
let heroItems = [];
let heroIndex = 0;
let heroTimer = null;

// Live TV State
let liveTvCountriesCache = null;
let liveTvState = { country: 'ID', category: 'Semua', query: '', channels: [], categories: [], currentIndex: -1 };
let liveTvHls = null;
let playerHls = null;

function escapeHTML(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function safeImageUrl(path, size = 'w500') {
    if (!path || typeof path !== 'string') return '';
    if (/^\/[a-zA-Z0-9._-]+$/.test(path)) {
        return `https://image.tmdb.org/t/p/${size}${path}`;
    }
    return '';
}

function safeExternalHttpsUrl(url) {
    if (!url || typeof url !== 'string') return '';
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'https:' ? parsed.href : '';
    } catch {
        return '';
    }
}

function safePlayableMediaUrl(url) {
    if (!url || typeof url !== 'string') return '';
    const str = url.trim();
    if (str.startsWith('/') && !str.startsWith('//')) {
        if (/[\r\n\\\0]/.test(str)) return '';
        return str;
    }
    try {
        const parsed = new URL(str);
        if (parsed.protocol === 'https:') return parsed.href;
        const isLocalPage = /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname);
        if (isLocalPage && parsed.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/i.test(parsed.hostname)) {
            return parsed.href;
        }
        return '';
    } catch {
        return '';
    }
}

function isHlsStreamUrl(url) {
    if (!url || typeof url !== 'string') return false;
    const clean = url.trim().split('?')[0].split('#')[0];
    return /\.m3u8$/i.test(clean);
}

function stopMovieDirectPlayer() {
    if (playerHls) {
        playerHls.destroy();
        playerHls = null;
    }
    const video = document.getElementById('main-player-video');
    if (video) {
        video.pause();
        video.removeAttribute('src');
        video.removeAttribute('crossorigin');
        video.innerHTML = '';
        video.load();
    }
}

function safeYouTubeKey(key) {
    return typeof key === 'string' && /^[a-zA-Z0-9_-]{6,20}$/.test(key) ? key : '';
}

function registerMediaItem(raw) {
    const media = normalizeMediaItem(raw);
    if (media.id) {
        mediaRegistry.set(`${media.media_type}:${media.id}`, media);
    }
    return media;
}

async function fetchJSON(url, options = {}) {
    const res = await fetch(url, { credentials: 'same-origin', ...options });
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
        const errData = await res.json().catch(() => ({}));
        const err = new Error(errData.error || `HTTP ${res.status}`);
        err.status = res.status;
        throw err;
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
    liveTv: document.getElementById('live-tv-view'),
    person: document.getElementById('person-view')
};

const navbar = document.getElementById('navbar');
const searchWrap = document.getElementById('search-wrap');
const searchInput = document.getElementById('search-input');
const searchBtn = document.getElementById('search-btn');
const searchSuggestions = document.getElementById('search-suggestions');
const genreSelect = document.getElementById('genre-select');
const countrySelect = document.getElementById('country-select');
const movieGrid = document.getElementById('movie-grid');
const sectionTitle = document.getElementById('section-title');
const gridHeaderActions = document.getElementById('grid-header-actions');
const discoverToolbar = document.getElementById('discover-toolbar');
const countryPills = document.getElementById('country-pills');
const sortSelect = document.getElementById('sort-select');
const yearSelect = document.getElementById('year-select');
const ratingSelect = document.getElementById('rating-select');
const navLinks = document.querySelectorAll('.nav-links a');
const mylistBadge = document.getElementById('mylist-badge');
const loadMoreWrap = document.getElementById('load-more-wrap');
const loadMoreBtn = document.getElementById('load-more-btn');

let appListenersInitialized = false;

function registerServiceWorker() {
    if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
}

document.addEventListener('DOMContentLoaded', () => {
    populateYearFilter();
    updateMyListBadge();
    registerServiceWorker();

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

function populateYearFilter() {
    if (!yearSelect) return;
    const currentYear = new Date().getFullYear();
    const options = ['<option value="">📅 Semua Tahun</option>'];
    for (let y = currentYear + 1; y >= 1980; y -= 1) {
        options.push(`<option value="${y}">${y}</option>`);
    }
    yearSelect.innerHTML = options.join('');
}

function initEventListeners() {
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

    searchBtn?.addEventListener('click', handleSearch);
    searchInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            hideSearchSuggestions();
            handleSearch();
        } else if (e.key === 'Escape') {
            hideSearchSuggestions();
            searchInput.blur();
        }
    });
    searchInput?.addEventListener('input', () => {
        clearTimeout(searchSuggestTimer);
        const q = searchInput.value.trim();
        if (q.length < 2) {
            hideSearchSuggestions();
            return;
        }
        searchSuggestTimer = setTimeout(() => fetchSearchSuggestions(q), 300);
    });

    document.addEventListener('click', (e) => {
        if (searchWrap && !searchWrap.contains(e.target)) {
            hideSearchSuggestions();
        }
    });

    countrySelect?.addEventListener('change', () => navigateWithFilters());
    genreSelect?.addEventListener('change', () => navigateWithFilters());
    sortSelect?.addEventListener('change', () => navigateWithFilters());
    yearSelect?.addEventListener('change', () => navigateWithFilters());
    ratingSelect?.addEventListener('change', () => navigateWithFilters());

    if (loadMoreBtn) {
        loadMoreBtn.addEventListener('click', () => {
            if (!gridPagination.loading && gridPagination.endpoint && gridPagination.page < gridPagination.totalPages) {
                fetchPaginatedGrid(gridPagination.endpoint, { reset: false });
            }
        });
    }

    if ('IntersectionObserver' in window && loadMoreWrap) {
        infiniteScrollObserver = new IntersectionObserver((entries) => {
            if (
                entries.some(entry => entry.isIntersecting) &&
                views.grid?.style.display !== 'none' &&
                !gridPagination.loading &&
                gridPagination.endpoint &&
                gridPagination.page < gridPagination.totalPages
            ) {
                fetchPaginatedGrid(gridPagination.endpoint, { reset: false });
            }
        }, { rootMargin: '250px' });
        infiniteScrollObserver.observe(loadMoreWrap);
    }

    // Modal Trailer close listeners (tanpa inline onclick)
    document.getElementById('trailer-close-btn')?.addEventListener('click', closeTrailerModal);
    document.getElementById('trailer-modal-backdrop')?.addEventListener('click', closeTrailerModal);

    // Shortcut keyboard global
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeTrailerModal();
            hideSearchSuggestions();
            return;
        }
        const tag = document.activeElement?.tagName;
        if (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
            if (window.currentAuthUser && searchInput) {
                e.preventDefault();
                searchInput.focus();
                searchInput.select();
            }
        }
    });

    // Event delegation terpusat untuk seluruh aksi dinamis (bebas inline onclick)
    const mainContent = document.getElementById('main-content');
    mainContent?.addEventListener('click', handleMainDelegatedClick);
    mainContent?.addEventListener('change', handleMainDelegatedChange);
    mainContent?.addEventListener('input', handleMainDelegatedInput);
    mainContent?.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const card = e.target.closest('[role="button"][data-nav-hash], [role="button"][data-channel-idx]');
        if (card && e.target === card) {
            e.preventDefault();
            card.click();
        }
    });

    searchSuggestions?.addEventListener('click', (e) => {
        const item = e.target.closest('[data-nav-hash]');
        if (item) {
            hideSearchSuggestions();
            window.location.hash = item.dataset.navHash;
        }
    });

    initHeroInteractions();
    window.addEventListener('hashchange', handleRouting);
}

function handleMainDelegatedClick(e) {
    const target = e.target;

    const removeBtn = target.closest('[data-remove-list]');
    if (removeBtn) {
        e.stopPropagation();
        removeFromStoredList(removeBtn.dataset.removeList, removeBtn.dataset.id, removeBtn.dataset.type);
        return;
    }

    const myListBtn = target.closest('[data-toggle-mylist]');
    if (myListBtn) {
        e.stopPropagation();
        const key = `${myListBtn.dataset.type}:${myListBtn.dataset.id}`;
        const media = mediaRegistry.get(key);
        if (media) toggleMyList(media, e);
        return;
    }

    const watchedBtn = target.closest('[data-toggle-watched]');
    if (watchedBtn) {
        e.stopPropagation();
        toggleEpisodeWatched(watchedBtn.dataset.tvId, watchedBtn.dataset.season, watchedBtn.dataset.episode);
        return;
    }

    const clearBtn = target.closest('[data-clear-list]');
    if (clearBtn) {
        clearStoredList(clearBtn.dataset.clearList);
        return;
    }

    const heroArrow = target.closest('[data-hero-slide]');
    if (heroArrow) {
        goToHeroSlide(Number(heroArrow.dataset.heroSlide));
        startHeroAutoSlide();
        return;
    }

    const heroTrailerBtn = target.closest('[data-hero-trailer-id]');
    if (heroTrailerBtn) {
        openTrailerForMedia(heroTrailerBtn.dataset.heroTrailerType, heroTrailerBtn.dataset.heroTrailerId, heroTrailerBtn);
        return;
    }

    const trailerBtn = target.closest('[data-trailer-key]');
    if (trailerBtn) {
        openTrailerModal(trailerBtn.dataset.trailerKey);
        return;
    }

    const shareBtn = target.closest('[data-share-title]');
    if (shareBtn) {
        shareCurrentPage(shareBtn.dataset.shareTitle);
        return;
    }

    const sliderBtn = target.closest('[data-scroll-row]');
    if (sliderBtn) {
        scrollRow(sliderBtn.dataset.scrollRow, Number(sliderBtn.dataset.scrollDir) || 1);
        return;
    }

    const countryPill = target.closest('[data-country-pill]');
    if (countryPill) {
        selectCountryPill(countryPill.dataset.countryPill);
        return;
    }

    const typePill = target.closest('[data-discover-type]');
    if (typePill) {
        navigateWithFilters(typePill.dataset.discoverType);
        return;
    }

    const serverBtn = target.closest('[data-server-index]');
    if (serverBtn) {
        changeServer(Number(serverBtn.dataset.serverIndex));
        return;
    }

    const reportBtn = target.closest('[data-report-server]');
    if (reportBtn) {
        reportBrokenServer();
        return;
    }

    const recheckBtn = target.closest('[data-recheck-servers]');
    if (recheckBtn) {
        runAutoServerCheck({ refresh: true });
        return;
    }

    const nextServerBtn = target.closest('[data-next-available-server]');
    if (nextServerBtn) {
        switchToNextAvailableServer();
        return;
    }

    const favChannelBtn = target.closest('[data-fav-channel]');
    if (favChannelBtn) {
        e.stopPropagation();
        toggleFavoriteChannel(favChannelBtn.dataset.favChannel, favChannelBtn.dataset.favName);
        return;
    }

    const liveCatBtn = target.closest('[data-livetv-cat]');
    if (liveCatBtn) {
        selectLiveTvCategory(liveCatBtn.dataset.livetvCat);
        return;
    }

    const channelBtn = target.closest('[data-channel-idx]');
    if (channelBtn) {
        playLiveTvChannel(Number(channelBtn.dataset.channelIdx), true);
        return;
    }

    const pipBtn = target.closest('#livetv-pip-btn');
    if (pipBtn) {
        toggleLiveTvPiP();
        return;
    }

    const retryLiveBtn = target.closest('#livetv-retry-btn');
    if (retryLiveBtn) {
        if (liveTvState.currentIndex >= 0) playLiveTvChannel(liveTvState.currentIndex, false);
        return;
    }

    const backBtn = target.closest('[data-action="back"]');
    if (backBtn) {
        history.back();
        return;
    }

    const navEl = target.closest('[data-nav-hash]');
    if (navEl) {
        window.location.hash = navEl.dataset.navHash;
    }
}

function handleMainDelegatedChange(e) {
    const target = e.target;
    if (target.id === 'season-select' && target.dataset.tvId) {
        loadSeasonEpisodes(target.dataset.tvId, target.value);
    } else if (target.id === 'livetv-country-select') {
        loadLiveTvPage(target.value);
    }
}

function handleMainDelegatedInput(e) {
    if (e.target.id === 'livetv-search-input') {
        filterLiveTvSearch(e.target.value);
    }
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
    const code = countrySelect?.value || '';
    const genreId = genreSelect?.value || '';
    const sortBy = sortSelect?.value || 'popularity.desc';
    const year = yearSelect?.value || '';
    const minRating = ratingSelect?.value || '';
    const type = overrideType || currentBrowseType || 'movie';
    currentBrowseType = type;
    setActiveNav(null);

    const hasAdvanced = sortBy !== 'popularity.desc' || Boolean(year) || Boolean(minRating);

    if (type === 'tv' || hasAdvanced || (code && genreId)) {
        const params = new URLSearchParams();
        if (type === 'tv') params.set('type', 'tv');
        if (code) params.set('country', code);
        if (genreId) params.set('genre', genreId);
        if (sortBy && sortBy !== 'popularity.desc') params.set('sort_by', sortBy);
        if (year) params.set('year', year);
        if (minRating) params.set('min_rating', minRating);
        window.location.hash = `#discover?${params.toString()}`;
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

function hideGridChrome() {
    if (discoverToolbar) discoverToolbar.style.display = 'none';
    if (gridHeaderActions) {
        gridHeaderActions.style.display = 'none';
        gridHeaderActions.innerHTML = '';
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
    hideGridChrome();
    hideSearchSuggestions();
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
    } else if (hash.startsWith('#person/')) {
        const id = hash.replace('#person/', '');
        showView('person');
        loadPersonDetail(id);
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
        setActiveNav(document.querySelector(`.nav-links a[data-category="${CSS.escape(cat)}"]`));
        showView('grid');
        loadCategoryMovies(cat);
    } else if (hash.startsWith('#discover?')) {
        const params = new URLSearchParams(hash.slice('#discover?'.length));
        const type = params.get('type') === 'tv' ? 'tv' : 'movie';
        const code = (params.get('country') || '').toUpperCase();
        const genreId = params.get('genre') || '';
        const sortBy = params.get('sort_by') || 'popularity.desc';
        const year = params.get('year') || '';
        const minRating = params.get('min_rating') || '';
        currentBrowseType = type;
        countrySelect.value = code;
        genreSelect.value = genreId;
        if (sortSelect) sortSelect.value = sortBy;
        if (yearSelect) yearSelect.value = year;
        if (ratingSelect) ratingSelect.value = minRating;
        setActiveNav(null);
        showView('grid');
        loadDiscoverMovies({ type, country: code, genre: genreId, sortBy, year, minRating });
    } else if (hash.startsWith('#country/')) {
        currentBrowseType = 'movie';
        const code = hash.replace('#country/', '').toUpperCase();
        countrySelect.value = code;
        genreSelect.value = '';
        if (sortSelect) sortSelect.value = 'popularity.desc';
        if (yearSelect) yearSelect.value = '';
        if (ratingSelect) ratingSelect.value = '';
        setActiveNav(null);
        showView('grid');
        loadDiscoverMovies({ type: 'movie', country: code, genre: '' });
    } else if (hash.startsWith('#genre/')) {
        currentBrowseType = 'movie';
        const genreId = hash.replace('#genre/', '');
        countrySelect.value = '';
        genreSelect.value = genreId;
        if (sortSelect) sortSelect.value = 'popularity.desc';
        if (yearSelect) yearSelect.value = '';
        if (ratingSelect) ratingSelect.value = '';
        setActiveNav(null);
        showView('grid');
        loadDiscoverMovies({ type: 'movie', country: '', genre: genreId });
    } else if (hash.startsWith('#search/')) {
        const query = decodeURIComponent(hash.replace('#search/', ''));
        if (searchInput) searchInput.value = query;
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
        cancelActiveServerCheck();
        clearTimeout(window._playerOverlayTimer);
        stopMovieDirectPlayer();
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

/* ================= SKELETON LOADERS ================= */
function buildSkeletonCards(count = 10) {
    return Array.from({ length: count }, () => `
        <div class="skeleton-card" aria-hidden="true">
            <div class="skeleton-poster shimmer"></div>
            <div class="skeleton-lines">
                <div class="skeleton-line shimmer"></div>
                <div class="skeleton-line short shimmer"></div>
            </div>
        </div>
    `).join('');
}

function buildSkeletonRows(rowCount = 3) {
    return Array.from({ length: rowCount }, () => `
        <div class="row-section" aria-hidden="true">
            <div class="skeleton-row-title shimmer"></div>
            <div class="row-posters">
                ${buildSkeletonCards(7)}
            </div>
        </div>
    `).join('');
}

/* ================= STORAGE: DAFTAR SAYA, RIWAYAT, EPISODE, FAVORIT TV ================= */
function getStoredList(key) {
    try {
        const parsed = JSON.parse(localStorage.getItem(key));
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function saveStoredList(key, list) {
    localStorage.setItem(key, JSON.stringify(list));
}

function getWatchedEpisodesMap() {
    try {
        const parsed = JSON.parse(localStorage.getItem('rdwn_watched'));
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

function isEpisodeWatched(tvId, season, episode) {
    const key = `${tvId}:${season}:${episode}`;
    return Boolean(getWatchedEpisodesMap()[key]);
}

function setEpisodeWatched(tvId, season, episode, watched = true) {
    const map = getWatchedEpisodesMap();
    const key = `${tvId}:${season}:${episode}`;
    if (watched) {
        map[key] = Date.now();
    } else {
        delete map[key];
    }
    localStorage.setItem('rdwn_watched', JSON.stringify(map));
}

function toggleEpisodeWatched(tvId, season, episode) {
    const next = !isEpisodeWatched(tvId, season, episode);
    setEpisodeWatched(tvId, season, episode, next);
    const card = document.querySelector(`.episode-card[data-tv-id="${CSS.escape(String(tvId))}"][data-season="${CSS.escape(String(season))}"][data-episode="${CSS.escape(String(episode))}"]`);
    if (card) {
        card.classList.toggle('is-watched', next);
        const btn = card.querySelector('.episode-watched-btn');
        if (btn) {
            btn.classList.toggle('active', next);
            btn.textContent = next ? '✓ Ditonton' : 'Tandai';
        }
    }
    showToast(next ? `S${season} E${episode} ditandai sudah ditonton.` : `Tanda ditonton dihapus dari S${season} E${episode}.`);
}

function removeFromStoredList(storageKey, id, mediaType = 'movie') {
    const allowedKeys = new Set(['rdwn_continue', 'rdwn_history', 'rdwn_mylist']);
    if (!allowedKeys.has(storageKey)) return;
    const filtered = getStoredList(storageKey).filter(
        m => !(String(m.id) === String(id) && (m.media_type || 'movie') === mediaType)
    );
    saveStoredList(storageKey, filtered);
    updateMyListBadge();
    showToast('Item dihapus dari daftar.');

    if (window.location.hash === '#continue') loadContinueWatching();
    else if (window.location.hash === '#history') loadWatchHistory();
    else if (window.location.hash === '#mylist') loadMyList();
}

function clearStoredList(storageKey) {
    const allowedKeys = new Set(['rdwn_continue', 'rdwn_history']);
    if (!allowedKeys.has(storageKey)) return;
    saveStoredList(storageKey, []);
    showToast(storageKey === 'rdwn_history' ? 'Riwayat tontonan dibersihkan.' : 'Daftar lanjutkan menonton dibersihkan.');
    if (storageKey === 'rdwn_history') loadWatchHistory();
    else loadContinueWatching();
}

function refreshMyListButtons() {
    document.querySelectorAll('[data-toggle-mylist]').forEach(btn => {
        const saved = isInMyList(btn.dataset.id, btn.dataset.type);
        if (btn.classList.contains('card-mylist-btn')) {
            btn.classList.toggle('saved', saved);
            btn.textContent = saved ? '✓' : '+';
            btn.title = saved ? 'Hapus dari Daftar Saya' : 'Simpan ke Daftar Saya';
        } else {
            btn.textContent = saved ? '✓ Tersimpan' : '+ Daftar Saya';
        }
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
    refreshMyListButtons();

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
        lastOpenedAt: Date.now()
    };
    const isSame = m => String(m.id) === String(item.id) && (m.media_type || 'movie') === item.media_type;
    const queue = getStoredList('rdwn_continue').filter(m => !isSame(m));
    queue.unshift(item);
    saveStoredList('rdwn_continue', queue.slice(0, 15));

    const history = getStoredList('rdwn_history').filter(m => !isSame(m));
    history.unshift(item);
    saveStoredList('rdwn_history', history.slice(0, 50));

    if (media.media_type === 'tv' && media.season && media.episode) {
        setEpisodeWatched(media.id, media.season, media.episode, true);
    }
}

function loadWatchHistory() {
    sectionTitle.textContent = 'Riwayat Tontonan';
    const history = getStoredList('rdwn_history');
    if (gridHeaderActions && history.length) {
        gridHeaderActions.style.display = 'flex';
        gridHeaderActions.innerHTML = `<button type="button" class="btn-clear-list" data-clear-list="rdwn_history">🗑 Bersihkan Riwayat</button>`;
    }
    if (!history.length) {
        movieGrid.innerHTML = '<div class="no-results">Belum ada riwayat tontonan.</div>';
        return;
    }
    renderMovieGrid(history, { removableKey: 'rdwn_history' });
}

function loadContinueWatching() {
    sectionTitle.textContent = 'Lanjutkan Menonton';
    const queue = getStoredList('rdwn_continue');
    if (gridHeaderActions && queue.length) {
        gridHeaderActions.style.display = 'flex';
        gridHeaderActions.innerHTML = `<button type="button" class="btn-clear-list" data-clear-list="rdwn_continue">🗑 Bersihkan Daftar</button>`;
    }
    if (!queue.length) {
        movieGrid.innerHTML = '<div class="no-results">Belum ada film atau serial untuk dilanjutkan.</div>';
        return;
    }
    renderMovieGrid(queue, { removableKey: 'rdwn_continue' });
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

async function shareCurrentPage(title = 'TuanFilm') {
    const url = window.location.href;
    if (navigator.share) {
        try {
            await navigator.share({ title: `${title} — TuanFilm`, url });
            return;
        } catch (err) {
            if (err?.name === 'AbortError') return;
        }
    }
    try {
        await navigator.clipboard.writeText(url);
        showToast('Tautan berhasil disalin!');
    } catch {
        showToast('Tidak dapat menyalin tautan otomatis.');
    }
}

/* ================= LIVE SEARCH SUGGESTIONS ================= */
function hideSearchSuggestions() {
    if (searchSuggestions) {
        searchSuggestions.hidden = true;
        searchSuggestions.innerHTML = '';
    }
}

async function fetchSearchSuggestions(query) {
    if (activeSearchSuggestController) {
        activeSearchSuggestController.abort();
    }
    activeSearchSuggestController = new AbortController();

    try {
        const data = await fetchJSON(
            `${API_BASE}/api/search/multi?q=${encodeURIComponent(query)}&page=1`,
            { signal: activeSearchSuggestController.signal }
        );
        const results = (data.results || []).slice(0, 6);
        if (!searchSuggestions || !results.length) {
            hideSearchSuggestions();
            return;
        }

        searchSuggestions.innerHTML = results.map(raw => {
            const media = registerMediaItem(raw);
            const poster = safeImageUrl(media.poster_path, 'w92');
            const year = media.release_date ? media.release_date.split('-')[0] : '';
            const typeLabel = media.media_type === 'tv' ? 'SERIES' : 'FILM';
            return `
                <button type="button" class="search-suggestion-item" role="option" data-nav-hash="${escapeHTML(getMediaDetailHash(media))}">
                    ${poster ? `<img src="${poster}" alt="" loading="lazy">` : '<span class="suggest-no-img">🎬</span>'}
                    <span class="suggest-meta">
                        <strong>${escapeHTML(media.title)}</strong>
                        <span>${typeLabel}${year ? ` • ${escapeHTML(year)}` : ''}${media.vote_average ? ` • ★ ${Number(media.vote_average).toFixed(1)}` : ''}</span>
                    </span>
                </button>
            `;
        }).join('');
        searchSuggestions.hidden = false;
    } catch (err) {
        if (err?.name !== 'AbortError') hideSearchSuggestions();
    }
}

/* ================= HOME (FILM & SERIAL TV + HERO SLIDER) ================= */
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
    if (heroEl) heroEl.classList.add('is-loading');
    rowsEl.innerHTML = buildSkeletonRows(3);

    try {
        const endpoint = type === 'tv' ? '/api/tv/home' : '/api/movies/home';
        const data = await fetchJSON(`${API_BASE}${endpoint}`);

        const featuredList = data.featured || [];
        const fallbackRow = data.rows?.popular || [];
        heroItems = (featuredList.length ? featuredList.slice(0, 5) : fallbackRow.slice(0, 5)).map(registerMediaItem);
        heroItems.forEach(item => {
            const url = safeImageUrl(item?.backdrop_path, 'original');
            if (url) {
                const img = new Image();
                img.src = url;
            }
        });
        heroIndex = 0;
        if (heroEl) heroEl.classList.remove('is-loading');
        renderHeroBillboard(heroEl, heroItems[0]);
        startHeroAutoSlide();

        const continueList = getStoredList('rdwn_continue');
        const continueRow = continueList.length
            ? [{ title: '⏯ Lanjutkan Menonton', movies: continueList, tag: 'Riwayat Anda', moreHash: '#continue' }]
            : [];

        const rowsConfig = type === 'tv'
            ? [
                ...continueRow,
                { title: '🔥 Serial Tren Minggu Ini', movies: data.rows.trending, tag: 'Top 20' },
                { title: '🇰🇷 K-Drama Populer', movies: data.rows.korea, tag: 'Korea Selatan', moreHash: '#discover?type=tv&country=KR' },
                { title: '🇯🇵 Anime & Serial Jepang', movies: data.rows.jepang, tag: 'Jepang', moreHash: '#discover?type=tv&country=JP' },
                { title: '🇮🇩 Serial Pilihan Indonesia', movies: data.rows.indonesia, tag: 'Indonesia', moreHash: '#discover?type=tv&country=ID' },
                { title: '📺 Serial Paling Populer', movies: data.rows.popular },
                { title: '📡 Sedang Tayang (On Air)', movies: data.rows.onTheAir },
                { title: '⭐ Rating Tertinggi', movies: data.rows.topRated }
            ]
            : [
                ...continueRow,
                { title: '🔥 Sedang Tren Minggu Ini', movies: data.rows.trending, tag: 'Top 20' },
                { title: '🇮🇩 Film Pilihan Indonesia', movies: data.rows.indonesia, tag: 'Kategori Negara', moreHash: '#country/ID' },
                { title: '🇰🇷 Sinema Populer Korea Selatan', movies: data.rows.korea, tag: 'Kategori Negara', moreHash: '#country/KR' },
                { title: '🎬 Paling Populer', movies: data.rows.popular, moreHash: '#category/popular' },
                { title: '🍿 Sedang Tayang di Bioskop', movies: data.rows.nowPlaying, moreHash: '#category/now-playing' },
                { title: '⭐ Rating Tertinggi Sepanjang Masa', movies: data.rows.topRated, moreHash: '#category/top-rated' },
                { title: '📅 Segera Tayang', movies: data.rows.upcoming, moreHash: '#category/upcoming' }
            ];

        rowsEl.innerHTML = rowsConfig.map((row, idx) => renderHorizontalRow(row, idx)).join('');
    } catch (err) {
        if (heroEl) heroEl.classList.remove('is-loading');
        stopHeroAutoSlide();
        rowsEl.innerHTML = err.message === 'SUBSCRIPTION_REQUIRED'
            ? '<div class="error">🔒 Akses terkunci — wajib langganan 1 bulan Rp 30.000 via QRIS.</div>'
            : `<div class="error">${escapeHTML(err.message || 'Gagal memuat katalog. Periksa koneksi Anda.')}</div>`;
    }
}

function renderHeroBillboard(container, rawMedia) {
    if (!container || !rawMedia) return;
    const media = registerMediaItem(rawMedia);
    const backdrop = safeImageUrl(media.backdrop_path, 'original');
    const matchPercent = media.vote_average ? Math.round(media.vote_average * 10) : 88;
    const year = media.release_date ? media.release_date.split('-')[0] : '2026';
    const badgeLabel = media.media_type === 'tv' ? 'N SERIES UNGGULAN' : 'N FILM UNGGULAN';
    const saved = isInMyList(media.id, media.media_type);

    const sliderControls = heroItems.length > 1
        ? `
            <button class="hero-arrow prev" type="button" data-hero-slide="${heroIndex - 1}" aria-label="Slide sebelumnya">‹</button>
            <button class="hero-arrow next" type="button" data-hero-slide="${heroIndex + 1}" aria-label="Slide berikutnya">›</button>
            <div class="hero-dots">
                ${heroItems.map((_, idx) => `<button type="button" class="hero-dot ${idx === heroIndex ? 'active' : ''}" data-hero-slide="${idx}" aria-label="Slide ${idx + 1}"></button>`).join('')}
            </div>
        `
        : '';

    container.style.backgroundImage = backdrop ? `url("${backdrop}")` : '';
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
                <button class="btn-netflix-play" type="button" data-nav-hash="${escapeHTML(getMediaPlayHash(media))}">
                    ▶ Putar
                </button>
                <button class="btn-netflix-info" type="button" data-hero-trailer-id="${escapeHTML(media.id)}" data-hero-trailer-type="${media.media_type}">
                    🎬 Trailer
                </button>
                <button class="btn-netflix-info" type="button"
                        data-toggle-mylist="1"
                        data-id="${escapeHTML(media.id)}"
                        data-type="${media.media_type}">
                    ${saved ? '✓ Tersimpan' : '+ Daftar Saya'}
                </button>
                <button class="btn-netflix-info" type="button" data-nav-hash="${escapeHTML(getMediaDetailHash(media))}">
                    ⓘ Detail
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
    const moreLink = row.moreHash
        ? `<a href="${escapeHTML(row.moreHash)}" class="row-more-link">Lihat Semua ›</a>`
        : '';

    return `
        <div class="row-section">
            <div class="row-header">
                <h2 class="row-title">
                    ${escapeHTML(row.title)}
                    ${row.tag ? `<span class="tag-transparent">${escapeHTML(row.tag)}</span>` : ''}
                </h2>
                ${moreLink}
            </div>
            <div class="slider-wrapper">
                <button class="slider-arrow left" type="button" data-scroll-row="${rowId}" data-scroll-dir="-1" aria-label="Geser Kiri">‹</button>
                <div class="row-posters" id="${rowId}">
                    ${cards}
                </div>
                <button class="slider-arrow right" type="button" data-scroll-row="${rowId}" data-scroll-dir="1" aria-label="Geser Kanan">›</button>
            </div>
        </div>
    `;
}

function scrollRow(rowId, direction) {
    const track = document.getElementById(rowId);
    if (!track) return;
    track.scrollBy({ left: direction * track.clientWidth * 0.8, behavior: 'smooth' });
}

function createMovieCardHTML(rawItem, { removableKey = null } = {}) {
    const media = registerMediaItem(rawItem);
    const poster = safeImageUrl(media.poster_path, 'w500');
    const rating = media.vote_average ? Number(media.vote_average).toFixed(1) : 'N/A';
    const year = media.release_date ? media.release_date.split('-')[0] : '';
    const saved = isInMyList(media.id, media.media_type);
    const tvTag = media.media_type === 'tv'
        ? `<span class="media-badge">${media.season && media.episode ? `TV • S${escapeHTML(media.season)} E${escapeHTML(media.episode)}` : 'SERIES'}</span>`
        : '';

    const removeButton = removableKey
        ? `<button class="card-remove-btn" type="button" data-remove-list="${escapeHTML(removableKey)}" data-id="${escapeHTML(media.id)}" data-type="${media.media_type}" title="Hapus dari daftar" aria-label="Hapus ${escapeHTML(media.title)}">✕</button>`
        : '';

    return `
        <div class="movie-card" role="button" tabindex="0" data-nav-hash="${escapeHTML(getMediaDetailHash(media))}">
            <div class="poster-wrapper">
                ${poster
                    ? `<img src="${poster}" alt="${escapeHTML(media.title)}" loading="lazy">`
                    : '<div class="poster-fallback">🎬</div>'}
                <span class="rating">★ ${rating}</span>
                ${tvTag}
                ${removeButton}
                <button class="card-mylist-btn ${saved ? 'saved' : ''}"
                        type="button"
                        data-toggle-mylist="1"
                        data-id="${escapeHTML(media.id)}"
                        data-type="${media.media_type}"
                        title="${saved ? 'Hapus dari Daftar Saya' : 'Simpan ke Daftar Saya'}"
                        aria-label="${saved ? 'Hapus dari Daftar Saya' : 'Simpan ke Daftar Saya'}">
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
        movieGrid.innerHTML = buildSkeletonCards(12);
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
            movieGrid.insertAdjacentHTML('beforeend', items.map(item => createMovieCardHTML(item)).join(''));
        }
    } catch (err) {
        if (reset) {
            movieGrid.innerHTML = `<div class="error">${escapeHTML(err.message || 'Gagal memuat daftar film.')}</div>`;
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
        popular: 'Film Populer',
        'now-playing': 'Sedang Tayang',
        'top-rated': 'Rating Tinggi',
        upcoming: 'Segera Tayang'
    };
    sectionTitle.textContent = titles[category] || 'Daftar Film';
    await fetchPaginatedGrid(`/api/movies/${encodeURIComponent(category)}`, { reset: true });
}

async function loadDiscoverMovies({ type = 'movie', country = '', genre = '', sortBy = 'popularity.desc', year = '', minRating = '' }) {
    const countryLabel = country ? (COUNTRIES[country] || country) : '';
    const genreName = genre
        ? (Array.from(genreSelect.options).find(opt => opt.value === String(genre))?.text || 'Genre')
        : '';
    const prefix = type === 'tv' ? 'Series & Drama' : 'Film';

    const titleParts = [prefix];
    if (countryLabel) titleParts.push(countryLabel);
    if (genreName) titleParts.push(genreName);
    if (year) titleParts.push(year);
    if (minRating) titleParts.push(`★ ${minRating}+`);
    sectionTitle.textContent = titleParts.join(' • ');

    if (discoverToolbar) discoverToolbar.style.display = 'flex';
    renderCountryPills(country, type);

    const params = new URLSearchParams();
    if (country) params.set('country', country);
    if (genre) params.set('genre', genre);
    if (sortBy && sortBy !== 'popularity.desc') params.set('sort_by', sortBy);
    if (year) params.set('year', year);
    if (minRating) params.set('min_rating', minRating);

    const endpoint = type === 'tv'
        ? `/api/tv/discover?${params.toString()}`
        : `/api/movies/discover?${params.toString()}`;

    await fetchPaginatedGrid(endpoint, { reset: true });
}

function selectCountryPill(code) {
    countrySelect.value = (code && countrySelect.value === code && genreSelect.value) ? '' : code;
    navigateWithFilters();
}

function renderCountryPills(activeCode, activeType = 'movie') {
    const typeToggle = `
        <button type="button" class="country-pill ${activeType === 'movie' ? 'active' : ''}" data-discover-type="movie">🎬 Film</button>
        <button type="button" class="country-pill ${activeType === 'tv' ? 'active' : ''}" data-discover-type="tv">📺 Series</button>
    `;
    const allPill = genreSelect.value
        ? `<button type="button" class="country-pill ${!activeCode ? 'active' : ''}" data-country-pill="">🌍 Semua Negara</button>`
        : '';
    const countryButtons = Object.entries(COUNTRIES).map(([code, name]) => `
        <button type="button" class="country-pill ${code === activeCode ? 'active' : ''}" data-country-pill="${escapeHTML(code)}">
            ${escapeHTML(name)}
        </button>
    `).join('');
    countryPills.innerHTML = typeToggle + allPill + countryButtons;
}

function handleSearch() {
    const query = searchInput?.value.trim() || '';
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

function renderMovieGrid(movies, options = {}) {
    if (!movies || movies.length === 0) {
        movieGrid.innerHTML = '<div class="no-results">Tidak ada judul yang ditemukan.</div>';
        return;
    }
    movieGrid.innerHTML = movies.map(movie => createMovieCardHTML(movie, options)).join('');
}

/* ================= MODAL TRAILER YOUTUBE ================= */
function openTrailerModal(youtubeKey) {
    const safeKey = safeYouTubeKey(youtubeKey);
    const modal = document.getElementById('trailer-modal');
    const wrap = document.getElementById('trailer-embed-wrap');
    if (!modal || !wrap || !safeKey) {
        showToast('Trailer tidak tersedia untuk judul ini.');
        return;
    }
    wrap.innerHTML = `<iframe title="Trailer Resmi" src="https://www.youtube.com/embed/${encodeURIComponent(safeKey)}?autoplay=1" allowfullscreen allow="autoplay; encrypted-media"></iframe>`;
    modal.hidden = false;
}

async function openTrailerForMedia(mediaType, id, triggerBtn = null) {
    const prefix = mediaType === 'tv' ? '/api/tv' : '/api/movies';
    const origText = triggerBtn ? triggerBtn.textContent : '';
    if (triggerBtn) {
        triggerBtn.disabled = true;
        triggerBtn.textContent = 'Memuat...';
    }
    try {
        const data = await fetchJSON(`${API_BASE}${prefix}/trailer/${encodeURIComponent(id)}`);
        if (data?.trailerKey) {
            openTrailerModal(data.trailerKey);
        } else {
            showToast('Trailer resmi belum tersedia untuk judul ini.');
        }
    } catch {
        showToast('Gagal memuat trailer.');
    } finally {
        if (triggerBtn) {
            triggerBtn.disabled = false;
            triggerBtn.textContent = origText;
        }
    }
}

function closeTrailerModal() {
    const modal = document.getElementById('trailer-modal');
    const wrap = document.getElementById('trailer-embed-wrap');
    if (wrap) wrap.innerHTML = '';
    if (modal) modal.hidden = true;
}

/* ================= DETAIL FILM / SERIAL TV + TRAILER + PEMERAN + EPISODE ================= */
async function loadMediaDetail(mediaType, id) {
    const isTv = mediaType === 'tv';
    views.detail.innerHTML = `<div class="detail-header"><div class="detail-container"><div class="loading" style="padding-top:3rem;">Memuat detail ${isTv ? 'serial TV' : 'film'}...</div><div class="movie-grid">${buildSkeletonCards(6)}</div></div></div>`;

    try {
        const prefix = isTv ? '/api/tv' : '/api/movies';
        const [detail, credits] = await Promise.all([
            fetchJSON(`${API_BASE}${prefix}/detail/${encodeURIComponent(id)}`),
            fetchJSON(`${API_BASE}${prefix}/credits/${encodeURIComponent(id)}`)
        ]);
        const media = registerMediaItem({ ...detail, media_type: mediaType });
        currentDetailMedia = detail;

        const backdrop = safeImageUrl(media.backdrop_path, 'original');
        const poster = safeImageUrl(media.poster_path, 'w500');
        const genres = detail.genres ? detail.genres.map(g => g.name).join(', ') : '-';
        const countries = detail.production_countries ? detail.production_countries.map(c => c.name).join(', ') : '-';
        const saved = isInMyList(media.id, mediaType);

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

        const safeKey = safeYouTubeKey(detail.trailerKey);
        const trailerBtn = safeKey
            ? `<button class="btn-trailer" type="button" data-trailer-key="${escapeHTML(safeKey)}">🎬 Tonton Trailer</button>`
            : '';

        const castList = (credits.cast || []).slice(0, 12);
        const castSection = castList.length
            ? `
                <div class="cast-section">
                    <h3>Pemeran Utama</h3>
                    <div class="cast-row">
                        ${castList.map(actor => {
                            const profile = safeImageUrl(actor.profile_path, 'w185');
                            return `
                                <button type="button" class="cast-card" data-nav-hash="#person/${escapeHTML(actor.id)}">
                                    <div class="cast-photo-wrap">
                                        ${profile ? `<img src="${profile}" alt="${escapeHTML(actor.name)}" loading="lazy">` : '<span>👤</span>'}
                                    </div>
                                    <strong class="cast-name">${escapeHTML(actor.name)}</strong>
                                    <span class="cast-role">${escapeHTML(actor.character || '')}</span>
                                </button>
                            `;
                        }).join('')}
                    </div>
                </div>
            `
            : '';

        const seasonsSection = isTv && validSeasons.length
            ? `
                <div class="episodes-section">
                    <div class="season-header">
                        <h3>Daftar Season &amp; Episode</h3>
                        <select id="season-select" class="glass-select" data-tv-id="${escapeHTML(media.id)}" aria-label="Pilih Season">
                            ${validSeasons.map(s => `<option value="${s.season_number}" ${s.season_number === defaultSeason ? 'selected' : ''}>Season ${s.season_number} (${s.episode_count || 0} Episode)</option>`).join('')}
                        </select>
                    </div>
                    <div id="episodes-grid" class="episodes-grid">
                        <div class="loading">Memuat daftar episode...</div>
                    </div>
                </div>
            `
            : '';

        const bgStyle = backdrop
            ? `background-image: linear-gradient(to bottom, rgba(20,20,20,0.68), #141414), url("${backdrop}")`
            : '';

        views.detail.innerHTML = `
            <div class="detail-header" style="${escapeHTML(bgStyle)}">
                <div class="detail-container">
                    <button class="back-btn" type="button" data-action="back">← Kembali</button>
                    <div class="detail-content">
                        ${poster ? `<img src="${poster}" alt="${escapeHTML(media.title)}" class="detail-poster">` : '<div class="detail-poster poster-fallback">🎬</div>'}
                        <div class="detail-info">
                            <h1>${escapeHTML(media.title)}</h1>
                            <div class="meta">
                                <span class="match-score">★ ${media.vote_average ? Number(media.vote_average).toFixed(1) : 'N/A'}</span>
                                <span>${media.release_date ? escapeHTML(media.release_date.split('-')[0]) : ''}</span>
                                ${runtimeText ? `<span>${escapeHTML(runtimeText)}</span>` : ''}
                                <span>🌍 ${escapeHTML(countries || '-')}</span>
                            </div>
                            <p class="genres"><strong>Genre:</strong> ${escapeHTML(genres)}</p>
                            <p class="overview">${escapeHTML(media.overview || 'Deskripsi tidak tersedia.')}</p>

                            <div class="detail-actions">
                                <button class="play-btn" type="button" data-nav-hash="${escapeHTML(playHash)}">
                                    ${playBtnLabel}
                                </button>
                                ${trailerBtn}
                                <button class="btn-netflix-info" type="button"
                                        data-toggle-mylist="1"
                                        data-id="${escapeHTML(media.id)}"
                                        data-type="${mediaType}">
                                    ${saved ? '✓ Tersimpan' : '+ Daftar Saya'}
                                </button>
                                <button class="btn-netflix-info" type="button" data-share-title="${escapeHTML(media.title)}">
                                    ↗ Bagikan
                                </button>
                            </div>
                        </div>
                    </div>

                    ${castSection}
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
        views.detail.innerHTML = `<div class="error" style="padding-top: 8rem;">${escapeHTML(err.message || `Gagal memuat detail ${isTv ? 'serial TV' : 'film'}.`)}</div>`;
    }
}

async function loadSeasonEpisodes(tvId, seasonNumber) {
    const grid = document.getElementById('episodes-grid');
    if (!grid) return;
    grid.innerHTML = '<div class="loading">Memuat episode...</div>';

    try {
        const data = await fetchJSON(`${API_BASE}/api/tv/season/${encodeURIComponent(tvId)}/${encodeURIComponent(seasonNumber)}`);
        const episodes = data.episodes || [];

        if (!episodes.length) {
            grid.innerHTML = '<div class="no-results">Belum ada daftar episode untuk season ini.</div>';
            return;
        }

        grid.innerHTML = episodes.map(ep => {
            const watched = isEpisodeWatched(tvId, seasonNumber, ep.episode_number);
            return `
                <div class="episode-card ${watched ? 'is-watched' : ''}"
                     role="button"
                     tabindex="0"
                     data-tv-id="${escapeHTML(tvId)}"
                     data-season="${escapeHTML(seasonNumber)}"
                     data-episode="${escapeHTML(ep.episode_number)}"
                     data-nav-hash="#play-tv/${escapeHTML(tvId)}/${escapeHTML(seasonNumber)}/${ep.episode_number}">
                    <div class="episode-card-top">
                        <span>Episode ${ep.episode_number}</span>
                        <div class="episode-card-meta-right">
                            <span>${ep.runtime ? `${ep.runtime} mnt` : ''}</span>
                            <button type="button"
                                    class="episode-watched-btn ${watched ? 'active' : ''}"
                                    data-toggle-watched="1"
                                    data-tv-id="${escapeHTML(tvId)}"
                                    data-season="${escapeHTML(seasonNumber)}"
                                    data-episode="${escapeHTML(ep.episode_number)}"
                                    title="Tandai sudah ditonton">
                                ${watched ? '✓ Ditonton' : 'Tandai'}
                            </button>
                        </div>
                    </div>
                    <div class="episode-card-title">${escapeHTML(ep.name || `Episode ${ep.episode_number}`)}</div>
                    <div class="episode-card-overview">${escapeHTML(ep.overview || 'Klik untuk memutar episode ini.')}</div>
                </div>
            `;
        }).join('');
    } catch {
        grid.innerHTML = '<div class="error">Gagal memuat daftar episode.</div>';
    }
}

/* ================= PROFIL & FILMOGRAFI PEMERAN ================= */
async function loadPersonDetail(personId) {
    if (!views.person) return;
    views.person.innerHTML = `<div class="loading">Memuat profil pemeran...</div><div class="movie-grid">${buildSkeletonCards(8)}</div>`;

    try {
        const person = await fetchJSON(`${API_BASE}/api/person/${encodeURIComponent(personId)}`);
        const photo = safeImageUrl(person.profile_path, 'w300');
        const filmography = person.filmography || [];

        views.person.innerHTML = `
            <button class="back-btn" type="button" data-action="back">← Kembali</button>
            <div class="person-header">
                ${photo ? `<img src="${photo}" alt="${escapeHTML(person.name)}" class="person-photo">` : '<div class="person-photo person-fallback">👤</div>'}
                <div class="person-info">
                    <h1>${escapeHTML(person.name || 'Pemeran')}</h1>
                    <div class="meta">
                        ${person.known_for_department ? `<span>${escapeHTML(person.known_for_department)}</span>` : ''}
                        ${person.birthday ? `<span>🎂 ${escapeHTML(person.birthday)}</span>` : ''}
                        ${person.place_of_birth ? `<span>📍 ${escapeHTML(person.place_of_birth)}</span>` : ''}
                    </div>
                    <p class="overview">${escapeHTML(person.biography || 'Biografi belum tersedia.')}</p>
                </div>
            </div>
            <h3 style="margin: 2rem 0 1rem; font-size: 1.35rem;">Film &amp; Serial Terkait (${filmography.length})</h3>
            <div class="movie-grid">
                ${filmography.length
                    ? filmography.map(item => createMovieCardHTML(item)).join('')
                    : '<div class="no-results">Belum ada data filmografi.</div>'}
            </div>
        `;
    } catch (err) {
        views.person.innerHTML = `<div class="error">${escapeHTML(err.message || 'Gagal memuat profil pemeran.')}</div>`;
    }
}

/* ================= PLAYER VIDEO (AUTO-SELECT SERVER TERSEDIA, LOADING OVERLAY, LINTAS SEASON) ================= */
function cancelActiveServerCheck() {
    if (activeServerCheckController) {
        activeServerCheckController.abort();
        activeServerCheckController = null;
    }
}

function getPreferredServerLabel() {
    try {
        return localStorage.getItem('rdwn_preferred_server') || '';
    } catch {
        return '';
    }
}

function savePreferredServerLabel(label) {
    try {
        if (label) localStorage.setItem('rdwn_preferred_server', label);
    } catch {
        // Abaikan
    }
}

function getServerStatusMeta(src) {
    const status = src?.status || 'checking';
    if (status === 'available') {
        return { cls: 'is-available', label: 'Tersedia', short: 'Tersedia' };
    }
    if (status === 'online') {
        return { cls: 'is-online', label: 'Server aktif', short: 'Aktif' };
    }
    if (status === 'unknown') {
        return { cls: 'is-unknown', label: 'Perlu cek di player', short: 'Cek' };
    }
    if (status === 'unavailable') {
        return { cls: 'is-unavailable', label: src?.reason || 'Tidak tersedia', short: 'Error' };
    }
    return { cls: 'is-checking', label: 'Memeriksa ketersediaan...', short: 'Cek...' };
}

function pickClientRecommendedServer(sources = [], preferredLabel = '', fallbackIndex = 0) {
    if (!sources.length) return 0;

    // Prioritaskan server pribadi yang terkonfirmasi tersedia
    const customAvail = sources.findIndex(s => s.custom && s.status === 'available');
    if (customAvail >= 0) return customAvail;

    if (preferredLabel) {
        const prefAvail = sources.findIndex(s => s.label === preferredLabel && s.status === 'available');
        if (prefAvail >= 0) return prefAvail;
    }

    const firstAvail = sources.findIndex(s => s.status === 'available');
    if (firstAvail >= 0) return firstAvail;

    if (preferredLabel) {
        const prefOnline = sources.findIndex(s => s.label === preferredLabel && s.status === 'online');
        if (prefOnline >= 0) return prefOnline;
    }

    const firstOnline = sources.findIndex(s => s.status === 'online');
    if (firstOnline >= 0) return firstOnline;

    const firstUnknown = sources.findIndex(s => s.status === 'unknown');
    if (firstUnknown >= 0) return firstUnknown;

    return Number.isInteger(fallbackIndex) && sources[fallbackIndex] ? fallbackIndex : 0;
}

function renderServerButtonsHTML(sources, activeIndex) {
    return sources.map((src, idx) => {
        const meta = getServerStatusMeta(src);
        const latencyText = typeof src.latencyMs === 'number' && src.latencyMs > 0 ? ` • ${src.latencyMs} ms` : '';
        const customText = src.custom ? 'Server Pribadi • ' : '';
        const tooltip = `${customText}${meta.label}${latencyText}`;
        const customCls = src.custom ? 'is-custom' : '';
        return `
            <button type="button"
                    class="server-btn ${meta.cls} ${customCls} ${idx === activeIndex ? 'active' : ''}"
                    data-server-index="${idx}"
                    title="${escapeHTML(tooltip)}">
                <span class="server-status-dot" aria-hidden="true"></span>
                <span class="server-btn-label">${escapeHTML(src.label)}</span>
                <span class="server-status-badge">${escapeHTML(meta.short)}</span>
            </button>
        `;
    }).join('');
}

function updatePlayerStatusBanner(message, tone = 'info') {
    const banner = document.getElementById('player-server-status');
    if (!banner) return;
    banner.textContent = message;
    banner.className = `player-server-status is-${tone}`;
    banner.hidden = !message;
}

function setPlayerOverlay(visible, text = 'Menghubungkan ke server video...') {
    const overlay = document.getElementById('player-loading-overlay');
    const textEl = document.getElementById('player-loading-text');
    if (textEl) textEl.textContent = text;
    if (overlay) overlay.hidden = !visible;
}

function computeTvNeighbors(detail, season, episode, seasonData) {
    const validSeasons = (detail?.seasons || [])
        .filter(s => s.season_number > 0)
        .sort((a, b) => a.season_number - b.season_number);
    const totalEpisodes = seasonData?.episodes?.length || 0;
    const seasonIdx = validSeasons.findIndex(s => s.season_number === season);

    let prev = null;
    if (episode > 1) {
        prev = { season, episode: episode - 1, label: '← Episode Sebelumnya' };
    } else if (seasonIdx > 0) {
        const prevSeason = validSeasons[seasonIdx - 1];
        const lastEp = Math.max(1, prevSeason.episode_count || 1);
        prev = { season: prevSeason.season_number, episode: lastEp, label: `← S${prevSeason.season_number} E${lastEp}` };
    }

    let next = null;
    if (!totalEpisodes || episode < totalEpisodes) {
        next = { season, episode: episode + 1, label: 'Episode Berikutnya →' };
    } else if (seasonIdx !== -1 && seasonIdx < validSeasons.length - 1) {
        const nextSeason = validSeasons[seasonIdx + 1];
        next = { season: nextSeason.season_number, episode: 1, label: `Season ${nextSeason.season_number} E1 →` };
    }

    return { prev, next };
}

async function loadPlayer(mediaType, id, season = 1, episode = 1) {
    cancelActiveServerCheck();
    clearTimeout(window._playerOverlayTimer);
    stopMovieDirectPlayer();
    const sessionId = ++playerSessionCounter;

    const isTv = mediaType === 'tv';
    views.player.innerHTML = '<div class="loading">Memuat pemutar video...</div>';
    try {
        const playUrl = isTv
            ? `/api/tv/play/${encodeURIComponent(id)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}`
            : `/api/movies/play/${encodeURIComponent(id)}`;
        const detailUrl = isTv ? `/api/tv/detail/${encodeURIComponent(id)}` : `/api/movies/detail/${encodeURIComponent(id)}`;
        const requests = [fetchJSON(`${API_BASE}${playUrl}`), fetchJSON(`${API_BASE}${detailUrl}`)];
        if (isTv) requests.push(fetchJSON(`${API_BASE}/api/tv/season/${encodeURIComponent(id)}/${encodeURIComponent(season)}`));

        const [playData, detail, seasonData = null] = await Promise.all(requests);
        if (sessionId !== playerSessionCounter) return;

        addToContinueWatching({ ...detail, media_type: mediaType }, isTv ? { season, episode } : {});

        currentSources = (playData.sources || []).map(src => ({ ...src, status: 'checking' }));
        currentSourceIndex = -1;
        currentPlayerContext = {
            sessionId,
            mediaType,
            id,
            title: detail.title || detail.name || 'Tontonan',
            season,
            episode
        };

        renderPlayerUI({ mediaType, detail, season, episode, seasonData });
        runAutoServerCheck({ refresh: false });
    } catch (err) {
        if (sessionId !== playerSessionCounter) return;
        views.player.innerHTML = `<div class="error">${escapeHTML(err.message || 'Gagal memuat pemutar video.')}</div>`;
    }
}

function attachPlayerIframeLoadListener(label = 'server video') {
    const iframe = document.getElementById('main-player-iframe');
    if (!iframe) return;

    setPlayerOverlay(true, `Menghubungkan ke ${label}...`);
    clearTimeout(window._playerOverlayTimer);
    window._playerOverlayTimer = setTimeout(() => { setPlayerOverlay(false); }, 6000);

    iframe.addEventListener('load', () => {
        clearTimeout(window._playerOverlayTimer);
        setPlayerOverlay(false);
    }, { once: true });
}

function loadDirectVideoSource(src, safeUrl, video) {
    const label = src.label || 'Server Pribadi';
    const sessionId = currentPlayerContext?.sessionId;
    setPlayerOverlay(true, `Memuat video dari ${label}...`);
    clearTimeout(window._playerOverlayTimer);
    window._playerOverlayTimer = setTimeout(() => { setPlayerOverlay(false); }, 8000);

    video.innerHTML = '';
    const subtitleUrl = src.subtitle ? safePlayableMediaUrl(src.subtitle) : '';
    if (subtitleUrl) {
        video.setAttribute('crossorigin', 'anonymous');
        const track = document.createElement('track');
        track.kind = 'subtitles';
        track.srclang = 'id';
        track.label = 'Indonesia';
        track.src = subtitleUrl;
        track.default = true;
        video.appendChild(track);
    } else {
        video.removeAttribute('crossorigin');
    }

    const onReady = () => {
        if (currentPlayerContext?.sessionId !== sessionId) return;
        clearTimeout(window._playerOverlayTimer);
        setPlayerOverlay(false);
    };

    const onError = () => {
        if (currentPlayerContext?.sessionId !== sessionId) return;
        clearTimeout(window._playerOverlayTimer);
        setPlayerOverlay(false);
        updatePlayerStatusBanner(
            `Gagal memutar file dari ${label}. Pastikan URL video dapat diakses, mendukung CORS/Range, dan berformat MP4 (H.264/AAC) atau HLS (.m3u8).`,
            'error'
        );
    };

    video.onloadedmetadata = onReady;
    video.oncanplay = onReady;
    video.onerror = onError;

    if (isHlsStreamUrl(safeUrl)) {
        if (window.Hls && window.Hls.isSupported()) {
            playerHls = new window.Hls({ enableWorker: true });
            playerHls.loadSource(safeUrl);
            playerHls.attachMedia(video);
            playerHls.on(window.Hls.Events.MANIFEST_PARSED, () => {
                onReady();
                video.play().catch(() => {});
            });
            playerHls.on(window.Hls.Events.ERROR, (_, data) => {
                if (data?.fatal) onError();
            });
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
            video.src = safeUrl;
            video.play().catch(() => {});
        } else {
            onError();
        }
    } else {
        video.src = safeUrl;
        video.load();
    }
}

function loadSourceIntoPlayer(index, { savePreference = false, notify = false } = {}) {
    if (!currentSources[index]) return;
    currentSourceIndex = index;
    const src = currentSources[index];
    if (savePreference) {
        savePreferredServerLabel(src.label);
    }

    const iframe = document.getElementById('main-player-iframe');
    const video = document.getElementById('main-player-video');
    const isDirect = src.type === 'direct';
    const safeUrl = isDirect ? safePlayableMediaUrl(src.url) : safeExternalHttpsUrl(src.url);

    stopMovieDirectPlayer();
    if (iframe) {
        iframe.src = '';
    }

    if (isDirect && video && safeUrl) {
        if (iframe) iframe.hidden = true;
        video.hidden = false;
        loadDirectVideoSource(src, safeUrl, video);
    } else if (iframe && safeUrl) {
        if (video) video.hidden = true;
        iframe.hidden = false;
        iframe.src = safeUrl;
        attachPlayerIframeLoadListener(src.label);
    } else {
        clearTimeout(window._playerOverlayTimer);
        setPlayerOverlay(false);
        updatePlayerStatusBanner(`URL untuk ${src.label} tidak valid atau diblokir.`, 'error');
    }

    const listEl = document.getElementById('player-server-list');
    if (listEl) {
        listEl.innerHTML = renderServerButtonsHTML(currentSources, currentSourceIndex);
    }

    if (notify) {
        showToast(`Beralih ke ${src.label}`);
    }
}

async function runAutoServerCheck({ refresh = false } = {}) {
    const ctx = currentPlayerContext;
    if (!ctx || !currentSources.length) return;

    cancelActiveServerCheck();
    const controller = new AbortController();
    activeServerCheckController = controller;
    const sessionId = ctx.sessionId;

    const recheckBtn = document.getElementById('recheck-servers-btn');
    if (recheckBtn) {
        recheckBtn.disabled = true;
        recheckBtn.textContent = 'Memeriksa...';
    }

    const isRefreshingExisting = currentSourceIndex >= 0;
    if (!isRefreshingExisting) {
        setPlayerOverlay(true, 'Mencari server yang tersedia secara otomatis...');
    }
    updatePlayerStatusBanner('Memeriksa ketersediaan semua server secara otomatis...', 'checking');

    // Reset tampilan status tombol sementara mengecek ulang
    const listEl = document.getElementById('player-server-list');
    if (listEl && refresh) {
        listEl.innerHTML = renderServerButtonsHTML(
            currentSources.map(s => ({ ...s, status: 'checking' })),
            currentSourceIndex
        );
    }

    const baseCheckUrl = ctx.mediaType === 'tv'
        ? `/api/tv/check-servers/${encodeURIComponent(ctx.id)}/${encodeURIComponent(ctx.season)}/${encodeURIComponent(ctx.episode)}`
        : `/api/movies/check-servers/${encodeURIComponent(ctx.id)}`;
    const checkUrl = `${API_BASE}${baseCheckUrl}${refresh ? '?refresh=1' : ''}`;

    try {
        const result = await fetchJSON(checkUrl, { signal: controller.signal });
        if (controller.signal.aborted || currentPlayerContext?.sessionId !== sessionId) return;

        if (Array.isArray(result.sources) && result.sources.length) {
            currentSources = result.sources;
        }

        const preferred = getPreferredServerLabel();
        const chosenIndex = pickClientRecommendedServer(currentSources, preferred, result.recommendedIndex);
        const chosen = currentSources[chosenIndex];
        const availableCount = result.availableCount || 0;
        const onlineCount = result.onlineCount || 0;

        loadSourceIntoPlayer(chosenIndex, { savePreference: false, notify: false });

        if (result.allUnavailable) {
            updatePlayerStatusBanner(
                'Semua server sedang merespons error/tidak tersedia saat dicek. Anda tetap bisa mencoba server di bawah secara manual atau klik Cek Ulang.',
                'error'
            );
            showToast('Semua server sedang gangguan saat dicek otomatis.');
        } else if (availableCount > 0) {
            const prefWasMissing = preferred && chosen.label !== preferred;
            const note = prefWasMissing
                ? `Server favorit tidak tersedia. Otomatis memilih ${chosen.label} (${availableCount} server tersedia).`
                : `Otomatis memilih ${chosen.label} — ${availableCount} server terkonfirmasi tersedia${onlineCount ? `, ${onlineCount} aktif lainnya` : ''}.`;
            updatePlayerStatusBanner(note, 'available');
            if (chosenIndex > 0 || prefWasMissing || refresh) {
                showToast(`Otomatis terhubung ke ${chosen.label}`);
            }
        } else {
            updatePlayerStatusBanner(
                `Otomatis memilih ${chosen.label} (server aktif tercepat). Jika tidak memutar, klik "Server Berikutnya".`,
                'online'
            );
            if (refresh) {
                showToast(`Memilih server aktif: ${chosen.label}`);
            }
        }
    } catch (err) {
        if (err?.name === 'AbortError' || currentPlayerContext?.sessionId !== sessionId) return;

        // Fallback agar pengguna tidak pernah tertahan di layar loading jika pengecekan gagal
        currentSources = currentSources.map(s => ({ ...s, status: 'unknown', reason: 'Pengecekan gagal' }));
        const preferred = getPreferredServerLabel();
        const fallbackIdx = preferred ? Math.max(0, currentSources.findIndex(s => s.label === preferred)) : 0;
        loadSourceIntoPlayer(fallbackIdx, { savePreference: false, notify: false });
        updatePlayerStatusBanner(
            `Pengecekan otomatis gagal, memuat ${currentSources[fallbackIdx]?.label || 'Server 1'}. Silakan ganti server jika diperlukan.`,
            'unknown'
        );
    } finally {
        if (activeServerCheckController === controller) {
            activeServerCheckController = null;
        }
        const btn = document.getElementById('recheck-servers-btn');
        if (btn) {
            btn.disabled = false;
            btn.textContent = '↻ Cek Ulang Server';
        }
    }
}

function renderPlayerUI({ mediaType, detail, season = 1, episode = 1, seasonData = null }) {
    if (!currentSources.length) {
        views.player.innerHTML = '<div class="error">Server tidak tersedia.</div>';
        return;
    }

    const isTv = mediaType === 'tv';
    const media = normalizeMediaItem({ ...detail, media_type: mediaType });

    let episodeNav = '';
    if (isTv) {
        const { prev, next } = computeTvNeighbors(detail, season, episode, seasonData);
        episodeNav = `
            <div class="player-episode-nav">
                <button type="button" ${!prev ? 'disabled' : `data-nav-hash="#play-tv/${escapeHTML(media.id)}/${prev.season}/${prev.episode}"`}>
                    ${prev ? escapeHTML(prev.label) : '← Episode Sebelumnya'}
                </button>
                <button type="button" ${!next ? 'disabled' : `data-nav-hash="#play-tv/${escapeHTML(media.id)}/${next.season}/${next.episode}"`}>
                    ${next ? escapeHTML(next.label) : 'Episode Berikutnya →'}
                </button>
            </div>
        `;
    }

    const playingTitle = isTv
        ? `${media.title} — Season ${season} Episode ${episode}`
        : media.title;

    views.player.innerHTML = `
        <div class="player-container">
            <div class="player-top-bar">
                <button class="back-btn" type="button" data-nav-hash="${escapeHTML(getMediaDetailHash(media))}">← Kembali ke Detail</button>
                <div class="player-top-actions">
                    <button class="btn-netflix-info btn-compact" type="button" data-next-available-server="1">⏭ Server Berikutnya</button>
                    <button class="btn-netflix-info btn-compact" type="button" data-share-title="${escapeHTML(playingTitle)}">↗ Bagikan</button>
                    <button class="btn-netflix-info btn-compact" type="button" data-report-server="1">⚠ Lapor Error</button>
                </div>
            </div>
            <h2 style="margin-bottom: 0.75rem;">Sedang Memutar: ${escapeHTML(playingTitle)}</h2>
            ${episodeNav}

            <div id="player-server-status" class="player-server-status is-checking">
                Memeriksa ketersediaan semua server secara otomatis...
            </div>

            <div class="iframe-wrapper">
                <div id="player-loading-overlay" class="player-loading-overlay">
                    <div class="auth-spinner"></div>
                    <span id="player-loading-text">Mencari server yang tersedia secara otomatis...</span>
                </div>
                <iframe id="main-player-iframe"
                        title="Pemutar ${escapeHTML(playingTitle)}"
                        src=""
                        allowfullscreen
                        frameborder="0"
                        scrolling="no"
                        allow="autoplay; encrypted-media; picture-in-picture">
                </iframe>
                <video id="main-player-video"
                       title="Pemutar ${escapeHTML(playingTitle)}"
                       controls
                       playsinline
                       preload="metadata"
                       hidden>
                </video>
            </div>

            <div class="server-selector">
                <div class="server-selector-header">
                    <div>
                        <h3>Daftar Server Streaming (otomatis memilih server tersedia)</h3>
                        <div class="server-legend">
                            <span><i class="legend-dot is-available"></i>Tersedia</span>
                            <span><i class="legend-dot is-online"></i>Aktif</span>
                            <span><i class="legend-dot is-unknown"></i>Perlu Cek</span>
                            <span><i class="legend-dot is-unavailable"></i>Gangguan</span>
                        </div>
                    </div>
                    <button type="button" id="recheck-servers-btn" class="btn-recheck-servers" data-recheck-servers="1">
                        ↻ Cek Ulang Server
                    </button>
                </div>
                <div class="server-list" id="player-server-list">
                    ${renderServerButtonsHTML(currentSources, currentSourceIndex)}
                </div>
            </div>
        </div>
    `;
}

function changeServer(index) {
    if (!currentSources[index]) return;
    loadSourceIntoPlayer(index, { savePreference: true, notify: true });
}

function switchToNextAvailableServer() {
    if (!currentSources.length) return;
    const total = currentSources.length;
    const start = currentSourceIndex >= 0 ? currentSourceIndex : -1;

    const findNextBy = (predicate) => {
        for (let offset = 1; offset <= total; offset += 1) {
            const idx = (start + offset) % total;
            if (idx !== currentSourceIndex && predicate(currentSources[idx])) {
                return idx;
            }
        }
        return -1;
    };

    const nextIdx =
        findNextBy(s => s.status === 'available') !== -1
            ? findNextBy(s => s.status === 'available')
            : findNextBy(s => s.status === 'online') !== -1
                ? findNextBy(s => s.status === 'online')
                : findNextBy(s => s.status === 'unknown') !== -1
                    ? findNextBy(s => s.status === 'unknown')
                    : (start + 1) % total;

    if (nextIdx === currentSourceIndex) {
        showToast('Hanya ada satu server yang tersedia.');
        return;
    }

    loadSourceIntoPlayer(nextIdx, { savePreference: true, notify: true });
    updatePlayerStatusBanner(
        `Beralih ke ${currentSources[nextIdx].label} (${getServerStatusMeta(currentSources[nextIdx]).label}).`,
        currentSources[nextIdx].status === 'available' ? 'available' : 'online'
    );
}

async function reportBrokenServer() {
    const ctx = currentPlayerContext;
    const serverLabel = currentSources[currentSourceIndex]?.label || 'Server tidak dikenal';
    const note = ctx
        ? `[TuanFilm] Server error: ${serverLabel} | ${ctx.title} (${ctx.mediaType}:${ctx.id}${ctx.mediaType === 'tv' ? ` S${ctx.season}E${ctx.episode}` : ''})`
        : `[TuanFilm] Server error: ${serverLabel}`;

    const waNumber = window.subscriptionInfo?.whatsappNumber;
    if (waNumber) {
        window.open(`https://wa.me/${waNumber}?text=${encodeURIComponent(note)}`, '_blank', 'noopener,noreferrer');
        return;
    }
    try {
        await navigator.clipboard.writeText(note);
        showToast('Laporan error disalin ke clipboard.');
    } catch {
        showToast('Silakan coba ganti ke server lain.');
    }
}

/* ================= SIARAN TV LANGSUNG (FAVORIT, PIP, RETRY) ================= */
const PINNED_TV_COUNTRIES = ['ID', 'MY', 'SG', 'KR', 'JP', 'US', 'UK', 'SA', 'IN', 'TH'];

function getFavoriteChannels() {
    return getStoredList('rdwn_fav_channels');
}

function isFavoriteChannel(url) {
    return getFavoriteChannels().some(ch => ch.url === url);
}

function toggleFavoriteChannel(url, name = 'Saluran TV') {
    let favs = getFavoriteChannels();
    const exists = favs.some(c => c.url === url);
    if (exists) {
        favs = favs.filter(c => c.url !== url);
        showToast(`${name} dihapus dari favorit.`);
    } else {
        favs.unshift({ url, name });
        showToast(`${name} ditambahkan ke favorit.`);
    }
    saveStoredList('rdwn_fav_channels', favs.slice(0, 50));

    const hasFavs = liveTvState.channels.some(ch => isFavoriteChannel(ch.url));
    const baseCats = liveTvState.categories.filter(c => c !== 'Favorit');
    liveTvState.categories = ['Semua', ...(hasFavs ? ['Favorit'] : []), ...baseCats.filter(c => c !== 'Semua')];
    renderLiveTvCategories();
    renderLiveTvChannels();
}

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

async function toggleLiveTvPiP() {
    const video = document.getElementById('livetv-video');
    if (!video || !document.pictureInPictureEnabled) {
        showToast('Browser tidak mendukung Picture-in-Picture.');
        return;
    }
    try {
        if (document.pictureInPictureElement) {
            await document.exitPictureInPicture();
        } else {
            await video.requestPictureInPicture();
        }
    } catch {
        showToast('Putar saluran terlebih dahulu untuk mengaktifkan PiP.');
    }
}

async function loadLiveTvPage(countryCode = 'ID') {
    const container = views.liveTv;
    if (!container) return;

    liveTvState.country = (countryCode || 'ID').toUpperCase();
    liveTvState.category = 'Semua';
    liveTvState.query = '';
    liveTvState.currentIndex = -1;
    stopLiveTvPlayer();

    container.innerHTML = '<div class="loading">Memuat daftar negara &amp; saluran TV langsung...</div>';

    try {
        const [countriesData, channelsData] = await Promise.all([
            liveTvCountriesCache
                ? Promise.resolve(liveTvCountriesCache)
                : fetchJSON(`${API_BASE}/api/live-tv/countries`),
            fetchJSON(`${API_BASE}/api/live-tv/channels?country=${encodeURIComponent(liveTvState.country)}&protocol=all`)
        ]);

        liveTvCountriesCache = countriesData;
        liveTvState.channels = channelsData.channels || [];
        const hasFavs = liveTvState.channels.some(ch => isFavoriteChannel(ch.url));
        const hasPopular = liveTvState.channels.some(ch => ch.isPopular);
        liveTvState.categories = [
            'Semua',
            ...(hasFavs ? ['Favorit'] : []),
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
    } catch {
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
            <h2 id="livetv-heading">📡 Siaran TV Langsung Seluruh Negara</h2>
            <div class="livetv-controls">
                <select id="livetv-country-select" class="glass-select" aria-label="Pilih Negara TV">
                    <optgroup label="Negara Populer">
                        ${pinned.map(buildOption).join('')}
                    </optgroup>
                    <optgroup label="Seluruh Negara">
                        ${others.map(buildOption).join('')}
                    </optgroup>
                </select>
                <input id="livetv-search-input" class="livetv-search" type="search" placeholder="Cari saluran TV..." aria-label="Cari saluran TV">
            </div>
        </div>

        <div class="livetv-player-box">
            <div class="livetv-player-bar">
                <div class="livetv-now-title">
                    <span class="channel-live-dot"></span>
                    <span id="livetv-now-name">${liveTvState.channels.length ? 'Pilih saluran TV' : 'Tidak ada saluran aktif'}</span>
                </div>
                <div class="livetv-player-actions">
                    <button type="button" id="livetv-retry-btn" class="livetv-action-btn" title="Muat ulang siaran">↻ Retry</button>
                    <button type="button" id="livetv-pip-btn" class="livetv-action-btn" title="Picture-in-Picture">⧉ PiP</button>
                    <span id="livetv-channel-count" class="livetv-count">${liveTvState.channels.length} saluran</span>
                </div>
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
        <button type="button" class="country-pill ${cat === liveTvState.category ? 'active' : ''}" data-livetv-cat="${escapeHTML(cat)}">
            ${cat === 'Favorit' ? '★ Favorit' : escapeHTML(cat)}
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
                || (liveTvState.category === 'Favorit'
                    ? isFavoriteChannel(ch.url)
                    : liveTvState.category === 'Populer'
                        ? ch.isPopular
                        : ch.category === liveTvState.category);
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

    grid.innerHTML = list.map(ch => {
        const safeLogo = safeExternalHttpsUrl(ch.logo);
        const fav = isFavoriteChannel(ch.url);
        return `
            <div class="channel-card ${ch._idx === liveTvState.currentIndex ? 'active' : ''}" role="button" tabindex="0" data-channel-idx="${ch._idx}">
                <button type="button"
                        class="channel-fav-btn ${fav ? 'active' : ''}"
                        data-fav-channel="${escapeHTML(ch.url)}"
                        data-fav-name="${escapeHTML(ch.name)}"
                        aria-label="${fav ? 'Hapus dari favorit' : 'Tambah ke favorit'}"
                        title="${fav ? 'Hapus favorit' : 'Jadikan favorit'}">${fav ? '★' : '☆'}</button>
                ${ch.isPopular ? '<span class="channel-popular-badge">Populer</span>' : ''}
                <div class="channel-logo-wrap">
                    ${safeLogo
                        ? `<img src="${escapeHTML(safeLogo)}" alt="${escapeHTML(ch.name)}" loading="lazy">`
                        : '<span>📺</span>'}
                </div>
                <div class="channel-name">${escapeHTML(ch.name)}</div>
                <div class="channel-cat">${escapeHTML(ch.category)}${ch.isHttps ? ' • HTTPS' : ' • HTTP'}</div>
            </div>
        `;
    }).join('');
}

function playLiveTvChannel(channelIdx, scrollToPlayer = true) {
    const channel = liveTvState.channels[channelIdx];
    const video = document.getElementById('livetv-video');
    const nowName = document.getElementById('livetv-now-name');
    const statusEl = document.getElementById('livetv-status');
    if (!channel || !video || !nowName || !statusEl) return;

    liveTvState.currentIndex = channelIdx;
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
