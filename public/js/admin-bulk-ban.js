// Parlementer — Ban Massal berdasarkan Pola Email di Panel Admin
// (bot-defense v7.0.74, perintah pemilik 2 Des 2026: 113+ akun bot
// @test.com tidak waras di-ban satu-satu).
// File TERPISAH (app.js DIBEKUKAN 1 Des 2026): satu-satunya wiring ke
// app.js adalah pemanggilan AdminBulkBan.wire(panel, runAct) di
// ROUTES.admin; panel HTML-nya dirender app.js di tab 👥 PEMAIN.
// Alur: isi pola email (mis. "@test.com") + alasan → klik pertama
// mengambil pratinjau jumlah (GET /api/admin/ban-bulk/preview) dan
// mempersenjatai tombol → klik kedua mengeksekusi ban massal
// (POST /api/admin/ban-bulk lewat runAct: toast + refreshMe + route).
// Konfirmasi DUA LANGKAH tanpa dialog native — window.confirm() diam-diam
// mengembalikan false di browser otomatis (dan di jsdom) tanpa jejak,
// yang pernah mematikan total tombol BAN (bug #91, 2 Des 2026).
(function () {
  'use strict';

  function toast(msg) {
    if (window.toast) window.toast(msg);
  }

  window.AdminBulkBan = {
    wire: function (panel, runAct) {
      if (!panel || !runAct) return;
      if (panel.dataset.wired) return; // idempotent
      panel.dataset.wired = '1';
      var patternInput = panel.querySelector('#adm-bulk-pattern');
      var reasonInput = panel.querySelector('#adm-bulk-reason');
      var btn = panel.querySelector('#adm-bulk-btn');
      var result = panel.querySelector('#adm-bulk-result');
      if (!patternInput || !reasonInput || !btn || !result) return;

      function disarm(origText) {
        delete btn.dataset.armed;
        btn.textContent = origText || '⛔ Ban Massal';
      }

      // Pola/alasan berubah → persenjataan batal (pratinjau lama usang).
      patternInput.addEventListener('input', function () { disarm(); result.textContent = ''; });
      reasonInput.addEventListener('input', function () { disarm(); });

      btn.addEventListener('click', async function () {
        var pattern = (patternInput.value || '').trim().toLowerCase();
        var reason = (reasonInput.value || '').trim();
        if (pattern.length < 3) { toast('Pola minimal 3 karakter (cth: @test.com).'); return; }
        if (!reason) { toast('Alasan ban wajib diisi.'); return; }
        if (!btn.dataset.armed) {
          // Langkah 1: pratinjau jumlah, lalu persenjatai tombol.
          btn.disabled = true;
          btn.textContent = '⏳ Menghitung…';
          try {
            var d = await window.api('/api/admin/ban-bulk/preview?pattern=' + encodeURIComponent(pattern));
            if (!d || d.ok === false) { toast((d && d.error) || 'Gagal menghitung pratinjau.'); return; }
            if (!d.toBan) {
              result.textContent = d.total
                ? 'Ditemukan ' + d.total + ' akun cocok pola — semuanya sudah banned.'
                : 'Tidak ada akun cocok pola "' + pattern + '".';
              return;
            }
            result.textContent = 'Ditemukan ' + d.toBan + ' akun akan di-ban'
              + (d.alreadyBanned ? ' (' + d.alreadyBanned + ' sudah banned, dilewati)' : '')
              + (d.sample && d.sample.length ? ' — cth: ' + d.sample.map(function (s) { return s.username; }).join(', ') : '')
              + '. Klik lagi untuk mengeksekusi.';
            btn.dataset.armed = '1';
            btn.textContent = '⚠️ Yakin ban ' + d.toBan + ' akun? Klik lagi';
          } catch (e) {
            toast(e && e.message ? e.message : 'Gagal menghitung pratinjau.');
          } finally {
            btn.disabled = false;
          }
          return;
        }
        // Langkah 2: eksekusi (runAct: toast + refreshMe + route).
        disarm();
        return runAct('/api/admin/ban-bulk', { pattern: pattern, reason: reason });
      });
    },
  };
})();
