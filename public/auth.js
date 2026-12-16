/* ================= GERBANG WAJIB LOGIN (MODEL 1: STATELESS USERNAME & PASSWORD) ================= */
window.currentAuthUser = null;
let authSuccessCallback = null;
let authListenersReady = false;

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
        logoutBtn: document.getElementById('auth-logout-btn')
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
}

window.forceAuthLogout = function forceAuthLogout(message = '') {
    window.currentAuthUser = null;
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

    const { loginForm, loginBtn, logoutBtn } = getAuthEls();

    document.querySelectorAll('.auth-eye-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const input = document.getElementById(btn.dataset.togglePw);
            if (!input) return;
            const show = input.type === 'password';
            input.type = show ? 'text' : 'password';
            btn.textContent = show ? '🙈' : '👁';
        });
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
                if (typeof showToast === 'function') showToast(`Selamat datang, ${data.user.username}!`);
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
        logoutBtn.addEventListener('click', async () => {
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
        });
    }
}

window.initAuthGate = async function initAuthGate(onReady) {
    authSuccessCallback = onReady;
    attachAuthListeners();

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
