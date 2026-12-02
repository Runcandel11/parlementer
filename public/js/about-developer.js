// Parlementer — halaman Tentang Developer (SEO foto bos).
// Route #/tentang didaftarkan dari modul ini (app.js DIBEKUKAN —
// jangan tambah ke app.js): ROUTES.tentang = renderAboutDeveloper.
// Modul memakai global klasik bersama (api, t, page, $, $$, ME)
// seperti modul inventory-ui.js / shares-ui.js.
//
// Pengunjung BELUM login: hashchange belum diikat app.js (baru diikat
// di showApp), jadi tautan footer landing ke #/tentang tidak akan
// dirender route() — modul ini memasang listener sendiri yang
// menampilkan halaman yang sama sebagai overlay di atas landing,
// selagi #app masih hidden. Begitu #app tampil (login berhasil),
// overlay disembunyikan (MutationObserver pada #app) dan route()
// yang mengambil alih.
const ABOUT_PHOTO_4X5 = '/img/khalid-developer-parlementer-ceo-civitas-interactive-4x5.jpg';
const ABOUT_PHOTO_SQUARE = '/img/khalid-developer-parlementer-ceo-civitas-interactive-square.jpg';
// Kata kunci kategori (diperluas, perintah bos): sengaja campuran
// Indonesia + Inggris — frasa yang orang ketik saat mencari.
const ABOUT_KEYWORDS = ['Game Developer', 'Indie Game Developer', 'Pengembang Game Indonesia', 'Founder', 'CEO', 'Game Designer', 'Parlementer'];

function aboutDeveloperBody() {
  return `
  <div class="panel tentang-developer">
    <div class="tentang-head" style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">
      <img class="tentang-avatar" src="${ABOUT_PHOTO_SQUARE}" alt="${t('tentang.altAvatar')}" width="800" height="800" loading="eager" style="width:96px;height:96px;border-radius:50%;object-fit:cover;flex:none">
      <div>
        <h3 class="tentang-name" style="margin:0">${t('tentang.name')}</h3>
        <p class="muted tentang-role" style="margin:4px 0 0">${t('tentang.role')}</p>
      </div>
    </div>
    <figure class="tentang-photo" style="margin:16px 0 0">
      <img src="${ABOUT_PHOTO_4X5}" alt="${t('tentang.alt')}" width="900" height="1125" loading="eager" style="width:100%;max-width:320px;height:auto;border-radius:12px;display:block">
    </figure>
    <p>${t('tentang.bio1')}</p>
    <p>${t('tentang.bio2')}</p>
    <div class="tentang-keywords" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center"><span class="muted small">${t('tentang.keywords')}:</span>
      ${ABOUT_KEYWORDS.map((k) => `<span class="chip">${k}</span>`).join(' ')}
    </div>
    <div class="tentang-findme" style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-top:12px"><span class="muted small">${t('tentang.findMe')}:</span>
      <a href="https://www.instagram.com/nn_chlnt1" target="_blank" rel="noopener noreferrer">📸 Instagram @nn_chlnt1</a>
      <a href="https://parlementer.my.id/" target="_blank" rel="noopener noreferrer">🎮 Parlementer</a>
    </div>
  </div>`;
}

function renderAboutDeveloper() {
  $('#page').innerHTML = page(t('tentang.title'), t('tentang.subtitle'), `
    ${aboutDeveloperBody()}
    <div class="panel"><button class="btn-gold" type="button" id="tentang-back">${t('tentang.back')}</button></div>`);
  const back = $('#tentang-back');
  if (back) back.onclick = () => { location.hash = '#/dashboard'; };
}

if (typeof ROUTES !== 'undefined') ROUTES.tentang = renderAboutDeveloper;

// ---------- Overlay untuk pengunjung belum login ----------
function aboutOverlayEl() {
  let ov = document.getElementById('tentang-overlay');
  if (ov) return ov;
  ov = document.createElement('div');
  ov.id = 'tentang-overlay';
  ov.className = 'tentang-overlay';
  ov.hidden = true;
  ov.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.75);overflow:auto;padding:24px 12px;box-sizing:border-box';
  ov.innerHTML = `
    <div class="tentang-overlay-card" role="dialog" aria-label="${t('tentang.title')}" style="max-width:640px;margin:0 auto;position:relative">
      <button class="tentang-overlay-close" type="button" aria-label="${t('common.close')}" style="position:absolute;top:8px;right:8px;z-index:2;width:36px;height:36px;border-radius:50%;border:0;background:rgba(0,0,0,0.55);color:#fff;font-size:18px;cursor:pointer">✕</button>
      ${aboutDeveloperBody()}
      <div class="row">
        <button class="btn-gold" type="button" id="tentang-overlay-play">${t('tentang.play')}</button>
        <button class="btn-ghost" type="button" id="tentang-overlay-close">${t('common.close')}</button>
      </div>
    </div>`;
  ov.addEventListener('click', (e) => { if (e.target === ov) closeAboutOverlay(); });
  ov.querySelector('.tentang-overlay-close').onclick = closeAboutOverlay;
  ov.querySelector('#tentang-overlay-close').onclick = closeAboutOverlay;
  ov.querySelector('#tentang-overlay-play').onclick = () => {
    closeAboutOverlay();
    try { if (typeof showAuthForm === 'function') { showAuthForm('register'); return; } } catch { /* abaikan */ }
    location.hash = '#/';
  };
  document.body.appendChild(ov);
  return ov;
}

function hideAboutOverlay() {
  const ov = document.getElementById('tentang-overlay');
  if (ov) ov.hidden = true;
}

function closeAboutOverlay() {
  hideAboutOverlay();
  if ((location.hash || '').replace(/^#\/?/, '').split('/')[0] === 'tentang') {
    try { history.replaceState(null, '', location.pathname + location.search + '#/'); } catch { location.hash = '#/'; }
  }
}

function syncAboutOverlay() {
  const slug = (location.hash || '').replace(/^#\/?/, '').split('/')[0];
  const app = document.querySelector('#app');
  const loggedIn = !!app && !app.hidden;
  // Saat login, route() #/tentang yang tampil — overlay HANYA disembunyikan,
  // hash JANGAN diubah (kalau hash ikut dibersihkan, route malah ke dashboard).
  if (slug !== 'tentang' || loggedIn) { hideAboutOverlay(); return; }
  const ov = aboutOverlayEl();
  ov.hidden = false;
}

window.addEventListener('hashchange', syncAboutOverlay);
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', syncAboutOverlay);
else syncAboutOverlay();
// #app berubah hidden → tampil saat login berhasil (showApp): overlay
// harus hilang supaya route() #/tentang yang tampil, bukan overlay.
try {
  const appEl = document.querySelector('#app');
  if (appEl && typeof MutationObserver === 'function') {
    new MutationObserver(syncAboutOverlay).observe(appEl, { attributes: true, attributeFilter: ['hidden'] });
  }
} catch { /* abaikan — fallback: hashchange sudah cukup */ }
