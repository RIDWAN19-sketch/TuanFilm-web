/* ================= GERBANG WAJIB LOGIN & POP-UP LANGGANAN QRIS (MODEL 1) ================= */
window.currentAuthUser = null;
window.subscriptionInfo = {
    price: 30000,
    priceFormatted: 'Rp 30.000',
    durationLabel: '1 Bulan (30 Hari)',
    merchantName: 'RDWN',
    nmid: 'ID1026538863709',
    qrisImage: '/qris-rdwn.jpg',
    whatsappNumber: ''
};

let authSuccessCallback = null;
let authListenersReady = false;
let subscriptionModalLocked = false;

function getAuthEls() {
    return {
        gate: document.getElementById('auth-gate'),
        shell: document.getElementById('site-shell'),
        checking: document.getElementById('auth-checking'),
        formsWrap: document.getElementById('auth-forms-wrap'),
        errorBox: document.getElementById('auth-error-box'),
        loginForm: document.getElementById('auth-login-form'),
        loginBtn: document.getElementById('login-submit-btn'),
        userPill: document.getElementById('auth-user-pill'),
        userName: document.getElementById('auth-user-name'),
        logoutBtn: document.getElementById('auth-logout-btn'),
        subModal: document.getElementById('subscription-modal'),
        subCloseBtn: document.getElementById('sub-close-btn'),
        subContinueBtn: document.getElementById('sub-continue-btn'),
        subLogoutBtn: document.getElementById('sub-logout-btn'),
        subStatusBanner: document.getElementById('sub-status-banner'),
        subConfirmNote: document.getElementById('sub-confirm-note')
    };
}

function setAuthError(msg = '') {
    const { errorBox } = getAuthEls();
    if (!errorBox) return;
    errorBox.textContent = msg;
    errorBox.hidden = !msg;
}

function showAuthGate(message = '') {
    const { gate, shell, checking, formsWrap, userPill } = getAuthEls();
    if (shell) shell.hidden = true;
    if (userPill) userPill.hidden = true;
    if (gate) gate.hidden = false;
    if (checking) checking.hidden = true;
    if (formsWrap) formsWrap.hidden = false;
    setAuthError(message);
}

async function loadSubscriptionInfo() {
    try {
        const res = await fetch(`${API_BASE}/api/subscription/info`, { cache: 'no-store' });
        if (!res.ok) return;
        const info = await res.json();
        if (info && typeof info === 'object') {
            window.subscriptionInfo = { ...window.subscriptionInfo, ...info };
            const img = document.getElementById('sub-qris-img');
            const merch = document.getElementById('sub-merchant-name');
            const nmid = document.getElementById('sub-nmid');
            if (img && info.qrisImage) img.src = info.qrisImage;
            if (merch && info.merchantName) merch.textContent = info.merchantName;
            if (nmid && info.nmid) nmid.textContent = `NMID: ${info.nmid}`;
        }
    } catch {
        // Gunakan fallback default
    }
}

window.openSubscriptionModal = function openSubscriptionModal({ locked = false, reason = '' } = {}) {
    // QRIS hanya boleh muncul setelah user login akun
    if (!window.currentAuthUser) return;

    const { subModal, subCloseBtn, subContinueBtn, subLogoutBtn, subStatusBanner, subConfirmNote } = getAuthEls();
    if (!subModal) return;

    subscriptionModalLocked = Boolean(locked);
    if (subCloseBtn) subCloseBtn.hidden = subscriptionModalLocked;
    if (subContinueBtn) subContinueBtn.hidden = subscriptionModalLocked;
    if (subLogoutBtn) subLogoutBtn.hidden = !subscriptionModalLocked;
    if (subConfirmNote) subConfirmNote.hidden = true;

    const sub = window.currentAuthUser?.subscription;
    let bannerText = reason;
    if (!bannerText && sub) {
        if (!sub.active) {
            bannerText = sub.status === 'expired'
                ? `Masa langganan berakhir pada ${sub.expiresAt}. Silakan perpanjang Rp 30.000 via QRIS.`
                : 'Akun Anda belum mengaktifkan langganan 1 bulan (Rp 30.000).';
        } else if (sub.expiresAt) {
            bannerText = `Status Langganan: Aktif hingga ${sub.expiresAt} (${sub.daysLeft} hari tersisa).`;
        } else {
            bannerText = 'Pemberitahuan: Akses semua film, drama, dan TV langsung dengan langganan Rp 30.000 / bulan (QRIS).';
        }
    }

    if (subStatusBanner) {
        if (bannerText) {
            subStatusBanner.textContent = bannerText;
            subStatusBanner.classList.toggle('is-locked', subscriptionModalLocked);
            subStatusBanner.hidden = false;
        } else {
            subStatusBanner.hidden = true;
        }
    }

    subModal.hidden = false;
};

window.closeSubscriptionModal = function closeSubscriptionModal() {
    if (subscriptionModalLocked) return;
    const { subModal } = getAuthEls();
    if (subModal) subModal.hidden = true;
};

function handlePostLoginFeatureInteraction(event) {
    const user = window.currentAuthUser;
    if (!user) return;

    const target = event.target;
    if (!target) return;
    // Abaikan klik tombol keluar atau tombol ikon langganan itu sendiri
    if (target.closest('#auth-logout-btn') || target.closest('#nav-sub-btn')) return;

    // Hanya picu saat pengguna mencoba mengakses fitur website (menu, film, drama, TV, cari, filter, tombol)
    const interactiveEl = target.closest(
        'a, button, select, .movie-card, .episode-card, .channel-card, #search-input, #search-btn'
    );
    if (!interactiveEl) return;

    if (user.subscription?.active === false) {
        event.preventDefault();
        event.stopPropagation();
        window.openSubscriptionModal({
            locked: true,
            reason: user.subscription?.status === 'expired'
                ? `Masa aktif langganan berakhir (${user.subscription.expiresAt}). Wajib perpanjang Rp 30.000 / bulan via QRIS.`
                : 'Akun Anda wajib berlangganan 1 bulan (Rp 30.000) via QRIS untuk mengakses film, drama, dan semua fitur.'
        });
        return;
    }

    const noticeKey = `tf_sub_notice_${user.username}`;
    if (!sessionStorage.getItem(noticeKey)) {
        sessionStorage.setItem(noticeKey, '1');
        window.openSubscriptionModal({ locked: false });
    }
}

function enterAuthenticatedApp(user) {
    window.currentAuthUser = user;
    const { gate, shell, checking, userPill, userName } = getAuthEls();
    if (checking) checking.hidden = true;
    if (gate) gate.hidden = true;
    if (shell) shell.hidden = false;
    if (userPill) userPill.hidden = false;
    if (userName) userName.textContent = `👤 ${user.username || 'User'}`;

    if (typeof authSuccessCallback === 'function') {
        authSuccessCallback(user);
    }

    // Jika akun belum aktif di environment Vercel, langsung munculkan & kunci pop-up QRIS
    if (user.subscription?.active === false) {
        window.openSubscriptionModal({
            locked: true,
            reason: user.subscription?.status === 'expired'
                ? `Masa langganan berakhir (${user.subscription.expiresAt}). Wajib bayar Rp 30.000 / bulan via QRIS untuk membuka akses.`
                : 'Wajib berlangganan 1 bulan (Rp 30.000) via QRIS untuk mengakses film, drama, dan seluruh fitur website.'
        });
    }
}

async function performLogout() {
    subscriptionModalLocked = false;
    const { subModal } = getAuthEls();
    if (subModal) subModal.hidden = true;

    try {
        await fetch(`${API_BASE}/api/auth/logout`, {
            method: 'POST',
            credentials: 'same-origin'
        });
    } catch {
        // Tetap lanjutkan logout di sisi client
    }
    window.forceAuthLogout('');
    if (typeof showToast === 'function') showToast('Anda telah keluar dari akun.');
}

window.forceAuthLogout = function forceAuthLogout(message = '') {
    window.currentAuthUser = null;
    subscriptionModalLocked = false;
    const { subModal } = getAuthEls();
    if (subModal) subModal.hidden = true;
    try {
        if (typeof stopLiveTvPlayer === 'function') stopLiveTvPlayer();
        if (typeof stopHeroAutoSlide === 'function') stopHeroAutoSlide();
        if (typeof closeTrailerModal === 'function') closeTrailerModal();
        const playerIframe = document.querySelector('#player-view iframe');
        if (playerIframe) playerIframe.src = '';
    } catch {
        // Abaikan jika elemen belum ada
    }
    showAuthGate(message);
};

function attachAuthListeners() {
    if (authListenersReady) return;
    authListenersReady = true;

    const { loginForm, loginBtn, logoutBtn, shell } = getAuthEls();

    document.querySelectorAll('.auth-eye-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const input = document.getElementById(btn.dataset.togglePw);
            if (!input) return;
            const show = input.type === 'password';
            input.type = show ? 'text' : 'password';
            btn.textContent = show ? '🙈' : '👁';
        });
    });

    if (shell) {
        shell.addEventListener('click', handlePostLoginFeatureInteraction, true);
    }

    document.getElementById('nav-sub-btn')?.addEventListener('click', () => {
        window.openSubscriptionModal({ locked: window.currentAuthUser?.subscription?.active === false });
    });

    document.getElementById('sub-close-btn')?.addEventListener('click', window.closeSubscriptionModal);
    document.getElementById('sub-continue-btn')?.addEventListener('click', window.closeSubscriptionModal);
    document.getElementById('sub-modal-backdrop')?.addEventListener('click', window.closeSubscriptionModal);
    document.getElementById('sub-logout-btn')?.addEventListener('click', performLogout);

    document.getElementById('sub-confirm-btn')?.addEventListener('click', () => {
        const info = window.subscriptionInfo || {};
        const uname = window.currentAuthUser?.username ? ` (Username: ${window.currentAuthUser.username})` : '';
        const msg = `Halo Admin TuanFilm, saya sudah transfer langganan 1 bulan Rp 30.000 via QRIS ${info.merchantName || 'RDWN'}${uname}. Berikut bukti pembayarannya.`;

        if (info.whatsappNumber) {
            window.open(`https://wa.me/${info.whatsappNumber}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
            return;
        }

        const noteEl = document.getElementById('sub-confirm-note');
        if (noteEl) {
            noteEl.textContent = `Silakan kirim screenshot bukti transfer Rp 30.000 ke Admin TuanFilm${uname} untuk aktivasi akses 1 bulan.`;
            noteEl.hidden = false;
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            window.closeSubscriptionModal();
        }
    });

    if (loginForm) {
        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            setAuthError('');
            const username = document.getElementById('login-username')?.value.trim() || '';
            const password = document.getElementById('login-password')?.value || '';

            if (loginBtn) {
                loginBtn.disabled = true;
                loginBtn.textContent = 'Memproses...';
            }

            try {
                const res = await fetch(`${API_BASE}/api/auth/login`, {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username, password })
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok || !data?.user) {
                    throw new Error(data.error || `Gagal login (${res.status})`);
                }
                loginForm.reset();
                enterAuthenticatedApp(data.user);
                if (typeof showToast === 'function') {
                    showToast(`Selamat datang, ${data.user.username}!`);
                }
            } catch (err) {
                setAuthError(err.message);
            } finally {
                if (loginBtn) {
                    loginBtn.disabled = false;
                    loginBtn.textContent = 'Masuk & Tonton Sekarang';
                }
            }
        });
    }

    if (logoutBtn) {
        logoutBtn.addEventListener('click', performLogout);
    }
}

window.initAuthGate = async function initAuthGate(onReady) {
    authSuccessCallback = onReady;
    attachAuthListeners();
    loadSubscriptionInfo();

    try {
        const res = await fetch(`${API_BASE}/api/auth/me`, {
            credentials: 'same-origin',
            cache: 'no-store'
        });
        if (!res.ok) {
            showAuthGate('');
            return;
        }
        const data = await res.json().catch(() => ({}));
        if (data?.user) {
            enterAuthenticatedApp(data.user);
        } else {
            showAuthGate('');
        }
    } catch {
        showAuthGate('Gagal terhubung ke server. Coba muat ulang halaman.');
    }
};
