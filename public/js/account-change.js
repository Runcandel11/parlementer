// Parlementer — modul ganti email & password (pecah app.js, modul 2, 3 Des 2026).
// Dipindah verbatim dari public/js/app.js (Pengaturan > AKUN, v7.0.84).
// Perintah pemilik 3 Des 20:02 WIB (prioritas) — menutup item #92.
// Dipisah ke modul karena cek image-tools-dom.js melarang app.js tumbuh
// melewati 10.375 baris ("kode baru berikutnya sebaiknya masuk modul,
// bukan app.js").
// Skrip klasik seperti app.js: fungsi di sini global dan dipakai app.js
// (accountChangePanels dipakai di template halaman Pengaturan,
// bindAccountChange dipanggil setelah halaman dirender).
// Global luar yang dipakai (semua dari app.js/i18n.js, hanya dipanggil
// saat runtime, setelah semua skrip defer termuat): t(), post(), toast(),
// route(), refreshMe(), $().
// JANGAN ubah perilaku di sini tanpa menjalankan test/account-change-dom.js.
function accountChangePanels() {
  return `
    <div style="margin-top:16px;border-top:1px solid var(--line);padding-top:12px"><h4>${t('settings.account.changeEmail.title')}</h4>
      <p class="muted small">${t('settings.account.changeEmail.desc')}</p>
      <label><span>${t('settings.account.changeEmail.ph')}</span><input id="set-email-new" type="email" placeholder="${t('settings.account.changeEmail.ph')}"></label>
      <label><span>${t('settings.account.changeEmail.pwPh')}</span><input id="set-email-pw" type="password" placeholder="${t('settings.account.changeEmail.pwPh')}"></label>
      <button class="btn-gold" id="btn-change-email">${t('settings.account.changeEmail.btn')}</button>
    </div>
    <div style="margin-top:16px;border-top:1px solid var(--line);padding-top:12px"><h4>${t('settings.account.changePassword.title')}</h4>
      <p class="muted small">${t('settings.account.changePassword.desc')}</p>
      <label><span>${t('settings.account.changePassword.curPh')}</span><input id="set-pw-cur" type="password" placeholder="${t('settings.account.changePassword.curPh')}"></label>
      <label><span>${t('settings.account.changePassword.newPh')}</span><input id="set-pw-new" type="password" placeholder="${t('settings.account.changePassword.newPh')}"></label>
      <label><span>${t('settings.account.changePassword.confirmPh')}</span><input id="set-pw-confirm" type="password" placeholder="${t('settings.account.changePassword.confirmPh')}"></label>
      <button class="btn-gold" id="btn-change-password">${t('settings.account.changePassword.btn')}</button>
    </div>`;
}

function bindAccountChange() {
  $('#btn-change-email').onclick = async () => {
    try {
      const r = await post('/api/auth/change-email', { email: $('#set-email-new').value, current_password: $('#set-email-pw').value });
      await refreshMe(); // email di panel akun dibaca dari ME yang di-cache
      toast(t('settings.toast.emailChanged', { e: r.email })); route();
    } catch (e) { toast(e.message); }
  };
  $('#btn-change-password').onclick = async () => {
    try {
      await post('/api/auth/change-password', { current_password: $('#set-pw-cur').value, password: $('#set-pw-new').value, password_confirm: $('#set-pw-confirm').value });
      toast(t('settings.toast.passwordChanged')); route();
    } catch (e) { toast(e.message); }
  };
}
