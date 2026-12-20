/* ================= GERBANG WAJIB LOGIN & POP-UP LANGGANAN QRIS ================= */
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
const RENEWAL_REMINDER_DAYS = 3;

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
        userTrigger: document.getElementById('auth-user-trigger'),
        userDropdown: document.getElementById('auth-user-dropdown'),
        dropdownUsername: document.getElementById('dropdown-username'),
        dropdownSubStatus: document.getElementById('dropdown-sub-status'),
        navSubBtn: document.getElementById('nav-sub-btn'),
        navSubLabel: document.getElementById('nav-sub-label'),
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

function closeUserDropdown() {
    const { userDropdown, userTrigger } = getAuthEls();
    if (userDropdown) userDropdown.hidden = true;
    if (userTrigger) userTrigger.setAttribute('aria-expanded', 'false');
}

function toggleUserDropdown() {
    const { userDropdown, userTrigger } = getAuthEls();
    if (!userDropdown || !userTrigger) return;
    const willOpen = userDropdown.hidden;
    userDropdown.hidden = !willOpen;
    userTrigger.setAttribute('aria-expanded', String(willOpen));
}

function formatSubscriptionSummary(sub) {
    if (!sub) return { shortLabel: '💎', fullText: 'Status akun', stateClass: '' };
    if (!sub.active) {
        return {
            shortLabel: 'Terkunci',
            fullText: sub.status === 'expired' && sub.expiresAt
                ? `Berakhir: ${sub.expiresAt}`
                : 'Belum aktif',
            stateClass: 'is-expired'
        };
    }
    if (sub.expiresAt && typeof sub.daysLeft === 'number') {
        const isWarning = sub.daysLeft <= RENEWAL_REMINDER_DAYS;
        return {
            shortLabel: isWarning ? `H-${sub.daysLeft}` : `${sub.daysLeft}h`,
            fullText: `Aktif • ${sub.daysLeft} hari lagi (s/d ${sub.expiresAt})`,
            stateClass: isWarning ? 'is-warning' : 'is-active'
        };
    }
    return {
        shortLabel: sub.status === 'vip' ? 'VIP' : 'Aktif',
        fullText: sub.status === 'vip' ? 'Akses VIP Aktif' : 'Langganan Aktif',
        stateClass: 'is-active'
    };
}

function updateUserSubscriptionUI(user) {
    const { userName, dropdownUsername, dropdownSubStatus, navSubBtn, navSubLabel } = getAuthEls();
    const uname = user?.username || 'User';
    const summary = formatSubscriptionSummary(user?.subscription);

    if (userName) userName.textContent = uname;
    if (dropdownUsername) dropdownUsername.textContent = uname;
    if (dropdownSubStatus) {
        dropdownSubStatus.textContent = summary.fullText;
        dropdownSubStatus.className = `dropdown-sub-status ${summary.stateClass}`;
    }
    if (navSubLabel) navSubLabel.textContent = summary.shortLabel;
    if (navSubBtn) {
        navSubBtn.className = `auth-sub-badge-btn ${summary.stateClass}`;
        navSubBtn.title = summary.fullText;
    }
}

function showAuthGate(message = '') {
    closeUserDropdown();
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
    if (!window.currentAuthUser) return;
    closeUserDropdown();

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
            bannerText = sub.status === 'expired' && sub.expiresAt
                ? `Masa langganan berakhir pada ${sub.expiresAt}. Silakan perpanjang Rp 30.000 via QRIS.`
                : 'Akun Anda belum mengaktifkan langganan 1 bulan (Rp 30.000).';
        } else if (sub.expiresAt && typeof sub.daysLeft === 'number') {
            bannerText = sub.daysLeft <= RENEWAL_REMINDER_DAYS
                ? `Pengingat: Masa aktif tersisa ${sub.daysLeft} hari (hingga ${sub.expiresAt}). Perpanjang lebih awal agar tayangan tidak terputus.`
                : `Status Langganan: Aktif hingga ${sub.expiresAt} (${sub.daysLeft} hari tersisa).`;
        } else {
            bannerText = 'Status Langganan: Aktif. Anda dapat memperpanjang kapan saja via QRIS Rp 30.000 / bulan.';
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
    if (
        target.closest('#auth-logout-btn') ||
        target.closest('#nav-sub-btn') ||
        target.closest('#dropdown-sub-btn') ||
        target.closest('#auth-user-trigger')
    ) {
        return;
    }

    const interactiveEl = target.closest(
        'a, button, select, .movie-card, .episode-card, .channel-card, #search-input, #search-btn'
    );
    if (!interactiveEl) return;

    if (user.subscription?.active === false) {
        event.preventDefault();
        event.stopPropagation();
        window.openSubscriptionModal({
            locked: true,
            reason: user.subscription?.status === 'expired' && user.subscription?.expiresAt
                ? `Masa aktif langganan berakhir (${user.subscription.expiresAt}). Wajib perpanjang Rp 30.000 / bulan via QRIS.`
                : 'Akun Anda wajib berlangganan 1 bulan (Rp 30.000) via QRIS untuk mengakses film, drama, dan semua fitur.'
        });
    }
}

function enterAuthenticatedApp(user) {
    window.currentAuthUser = user;
    const { gate, shell, checking, userPill } = getAuthEls();
    if (checking) checking.hidden = true;
    if (gate) gate.hidden = true;
    if (shell) shell.hidden = false;
    if (userPill) userPill.hidden = false;
    updateUserSubscriptionUI(user);

    if (typeof authSuccessCallback === 'function') {
        authSuccessCallback(user);
    }

    const sub = user.subscription;
    if (sub?.active === false) {
        window.openSubscriptionModal({
            locked: true,
            reason: sub.status === 'expired' && sub.expiresAt
                ? `Masa langganan berakhir (${sub.expiresAt}). Wajib bayar Rp 30.000 / bulan via QRIS untuk membuka akses.`
                : 'Wajib berlangganan 1 bulan (Rp 30.000) via QRIS untuk mengakses film, drama, dan seluruh fitur website.'
        });
    } else if (sub?.expiresAt && typeof sub.daysLeft === 'number' && sub.daysLeft <= RENEWAL_REMINDER_DAYS) {
        // Hanya ingatkan pengguna aktif jika sisa masa aktif <= 3 hari (sekali per sesi)
        const reminderKey = `tf_renewal_notice_${user.username}_${sub.expiresAt}`;
        if (!sessionStorage.getItem(reminderKey)) {
            sessionStorage.setItem(reminderKey, '1');
            window.openSubscriptionModal({ locked: false });
        }
    }
}

async function performLogout() {
    subscriptionModalLocked = false;
    closeUserDropdown();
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
    closeUserDropdown();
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

function openWhatsAppAdmin(message) {
    const info = window.subscriptionInfo || {};
    if (info.whatsappNumber) {
        window.open(`https://wa.me/${info.whatsappNumber}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer');
        return true;
    }
    return false;
}

function attachAuthListeners() {
    if (authListenersReady) return;
    authListenersReady = true;

    const { loginForm, loginBtn, logoutBtn, shell, userTrigger, userDropdown } = getAuthEls();

    document.querySelectorAll('.auth-eye-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const input = document.getElementById(btn.dataset.togglePw);
            if (!input) return;
            const show = input.type === 'password';
            input.type = show ? 'text' : 'password';
            btn.textContent = show ? '🙈' : '👁';
            btn.setAttribute('aria-label', show ? 'Sembunyikan password' : 'Tampilkan password');
        });
    });

    if (shell) {
        shell.addEventListener('click', handlePostLoginFeatureInteraction, true);
    }

    document.getElementById('auth-help-btn')?.addEventListener('click', () => {
        const opened = openWhatsAppAdmin('Halo Admin TuanFilm, saya ingin mendaftar akun / reset password TuanFilm.');
        if (!opened) {
            const noteEl = document.getElementById('auth-help-note');
            if (noteEl) {
                noteEl.textContent = 'Silakan hubungi Admin TuanFilm untuk pembuatan akun atau reset password.';
                noteEl.hidden = false;
            }
        }
    });

    if (userTrigger) {
        userTrigger.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleUserDropdown();
        });
    }

    if (userDropdown) {
        userDropdown.querySelectorAll('[data-dropdown-nav]').forEach(link => {
            link.addEventListener('click', () => closeUserDropdown());
        });
    }

    document.addEventListener('click', (e) => {
        if (!e.target.closest('#auth-user-pill')) {
            closeUserDropdown();
        }
    });

    const openSubHandler = () => {
        window.openSubscriptionModal({ locked: window.currentAuthUser?.subscription?.active === false });
    };
    document.getElementById('nav-sub-btn')?.addEventListener('click', openSubHandler);
    document.getElementById('dropdown-sub-btn')?.addEventListener('click', openSubHandler);

    document.getElementById('sub-close-btn')?.addEventListener('click', window.closeSubscriptionModal);
    document.getElementById('sub-continue-btn')?.addEventListener('click', window.closeSubscriptionModal);
    document.getElementById('sub-modal-backdrop')?.addEventListener('click', window.closeSubscriptionModal);
    document.getElementById('sub-logout-btn')?.addEventListener('click', performLogout);

    document.getElementById('sub-confirm-btn')?.addEventListener('click', () => {
        const info = window.subscriptionInfo || {};
        const uname = window.currentAuthUser?.username ? ` (Username: ${window.currentAuthUser.username})` : '';
        const msg = `Halo Admin TuanFilm, saya sudah transfer langganan 1 bulan Rp 30.000 via QRIS ${info.merchantName || 'RDWN'}${uname}. Berikut bukti pembayarannya.`;

        if (!openWhatsAppAdmin(msg)) {
            const noteEl = document.getElementById('sub-confirm-note');
            if (noteEl) {
                noteEl.textContent = `Silakan kirim screenshot bukti transfer Rp 30.000 ke Admin TuanFilm${uname} untuk aktivasi akses 1 bulan.`;
                noteEl.hidden = false;
            }
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeUserDropdown();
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
