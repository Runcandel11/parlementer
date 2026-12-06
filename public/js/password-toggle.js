// Parlementer — tombol "Lihat kata sandi" di semua input password (v8.0.73, Lane 3).
// Modul terpisah (bukan di app.js — ambang 10.445 baris): setiap
// <input type="password"> (login, daftar, ganti/reset kata sandi) mendapat
// tombol mata di dalam pembungkus .pw-wrap — ketuk untuk menampilkan /
// menyembunyikan kata sandi yang diketik. Murni tampilan: tanpa ubah
// rute/API, tanpa migrasi skema, tanpa menyentuh nilai input. Form auth
// dirender dinamis (reset + ganti kata sandi di Pengaturan), jadi
// MutationObserver mendekorasi input password yang muncul belakangan.
// Ikon SVG mata (bukan emoji); label lewat aria-label Indonesia.
const PW_TOGGLE_LABEL_SHOW = 'Lihat kata sandi';
const PW_TOGGLE_LABEL_HIDE = 'Sembunyikan kata sandi';
const PW_TOGGLE_ICON_EYE = '<svg class="ico-eye" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
const PW_TOGGLE_ICON_EYE_OFF = '<svg class="ico-eye-off" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
function passwordToggleNextType(type) {
  return type === 'password' ? 'text' : 'password';
}
function decoratePasswordInput(inputEl) {
  if (!inputEl || inputEl.tagName !== 'INPUT' || inputEl.type !== 'password') return false;
  if (inputEl.__pwToggleInit) return false;
  inputEl.__pwToggleInit = true;
  const wrap = document.createElement('span');
  wrap.className = 'pw-wrap';
  inputEl.parentNode.insertBefore(wrap, inputEl);
  wrap.appendChild(inputEl);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pw-toggle';
  btn.setAttribute('aria-label', PW_TOGGLE_LABEL_SHOW);
  btn.setAttribute('aria-pressed', 'false');
  btn.innerHTML = PW_TOGGLE_ICON_EYE + PW_TOGGLE_ICON_EYE_OFF;
  btn.addEventListener('click', () => {
    const showing = inputEl.type === 'text';
    inputEl.type = showing ? 'password' : 'text';
    const visible = inputEl.type === 'text';
    btn.classList.toggle('on', visible);
    btn.setAttribute('aria-label', visible ? PW_TOGGLE_LABEL_HIDE : PW_TOGGLE_LABEL_SHOW);
    btn.setAttribute('aria-pressed', String(visible));
  });
  wrap.appendChild(btn);
  return true;
}
function initPasswordToggle() {
  if (document.documentElement.__pwToggleInit) return false;
  document.documentElement.__pwToggleInit = true;
  document.querySelectorAll('input[type="password"]').forEach(decoratePasswordInput);
  if (typeof MutationObserver === 'function') {
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes || []) {
          if (node.nodeType !== 1) continue;
          if (node.tagName === 'INPUT' && node.type === 'password') decoratePasswordInput(node);
          else if (node.querySelectorAll) node.querySelectorAll('input[type="password"]').forEach(decoratePasswordInput);
        }
      }
    });
    observer.observe(document.body || document.documentElement, { childList: true, subtree: true });
  }
  return true;
}
if (typeof window !== 'undefined') {
  window.initPasswordToggle = initPasswordToggle;
  window.decoratePasswordInput = decoratePasswordInput;
  window.passwordToggleNextType = passwordToggleNextType;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPasswordToggle);
  } else {
    initPasswordToggle();
  }
}
