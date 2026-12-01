// Parlementer — Atur Level Pemain di Panel Admin (v7.0.68, perintah pemilik 2 Des 2026).
// File TERPISAH (app.js DIBEKUKAN 1 Des 2026): satu-satunya wiring ke app.js
// adalah pemanggilan AdminLevel.wire(panel, uid, runAct) di ROUTES.admin.
// wire() menyisipkan baris "Ubah Level" tepat setelah baris Level di kartu
// pemain + mengikat tombolnya: validasi klien (integer 1–100), confirm,
// POST /api/admin/users/:id/level lewat runAct (toast + refreshMe + route,
// sama seperti aksi admin lain — sesudah sukses panel me-render ulang dan
// level baru langsung terlihat).
(function () {
  'use strict';
  var MIN = 1;
  var MAX = 100;

  function levelRow(panel) {
    // Baris Level yang sudah dirender app.js (kv dengan label "Level").
    var rows = panel.querySelectorAll('.kv');
    for (var i = 0; i < rows.length; i++) {
      var k = rows[i].querySelector('.k');
      if (k && k.textContent.trim() === 'Level') return rows[i];
    }
    return null;
  }

  function currentLevel(panel) {
    var row = levelRow(panel);
    var v = row && row.querySelector('.v');
    var n = v ? Number(v.textContent.trim()) : NaN;
    return Number.isInteger(n) ? n : 1;
  }

  function playerName(panel) {
    var h = panel.querySelector('h3');
    return h ? h.textContent.replace(/\s+/g, ' ').trim() : 'pemain ini';
  }

  window.AdminLevel = {
    MIN: MIN,
    MAX: MAX,
    wire: function (panel, uid, runAct) {
      if (!panel || !runAct) return;
      if (panel.querySelector('.adm-level')) return; // idempotent
      var row = levelRow(panel);
      if (!row) return;
      var cur = currentLevel(panel);
      var div = document.createElement('div');
      div.className = 'row';
      div.innerHTML = '<input class="adm-level" type="number" min="1" max="100" value="' + cur + '" style="flex:1">'
        + '<button class="btn-gold btn-sm" data-act="level-set" type="button">Ubah Level</button>';
      row.after(div);
      var btn = div.querySelector('[data-act="level-set"]');
      var input = div.querySelector('.adm-level');
      // addEventListener (BUKAN onclick): app.js sesudah wire() mengikat
      // onclick generik ke SEMUA [data-act] (termasuk tombol ini) — onclick
      // akan menimpa handler ini bila dipakai; listener tetap jalan berdampingan
      // (handler generik tidak mengenal act 'level-set' dan diam saja).
      btn.addEventListener('click', async function () {
        var raw = (input.value || '').trim();
        var level = Number(raw);
        if (!raw || !Number.isInteger(level) || level < MIN || level > MAX) {
          if (window.toast) window.toast('Level harus bilangan bulat 1–100.');
          return;
        }
        if (level === cur) {
          if (window.toast) window.toast('Level sudah ' + cur + ' — tidak ada yang diubah.');
          return;
        }
        if (!window.confirm('Ubah level ' + playerName(panel) + ' dari ' + cur + ' menjadi ' + level + '? XP pemain direset ke 0 (awal level ' + level + ').')) return;
        return runAct('/api/admin/users/' + uid + '/level', { level: level });
      });
    },
  };
})();
