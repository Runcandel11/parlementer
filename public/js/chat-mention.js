// Parlementer — pelengkapan otomatis @mention di chat & DM (v8.0.47, Lane 10 — poles berkelanjutan).
// Mengetik @ di kolom chat global (#chat-text) atau DM (#dm-text) selama ini
// mengharuskan pemain menghafal nama pengguna persis — salah satu huruf saja
// membuat mention tidak tersorot (highlightMentions butuh @nama 3–24 karakter
// [A-Za-z0-9_]). Modul ini menampilkan daftar nama warga yang sedang tampil
// di ruangan (dari .msg-name yang sudah dirender app.js) begitu @ diketik,
// dan menyisipkan nama yang dipilih — tanpa perubahan app.js sama sekali
// (app.js sudah di ambang 10.445 baris) dan tanpa endpoint baru: kandidat
// diambil dari DOM, bukan dari server.
// Perilaku: ketik @ → tampil sampai 5 nama terbaru yang cocok (awalan,
// case-insensitive; @ saja menampilkan 5 nama terbaru); klik / Tab /
// panah + Enter memilih; Enter biasa (tanpa navigasi panah) tetap mengirim
// pesan seperti semula; Esc menutup daftar; nama sendiri tidak ditawarkan.
(function () {
  var MAX_SUGGESTIONS = 5;
  var INPUT_IDS = ['chat-text', 'dm-text'];
  var TRIGGER_RE = /(?:^|\s)@([A-Za-z0-9_]{0,24})$/;

  function ownName() {
    try {
      // ME hidup di lingkup global app.js (let top-level, bukan window.ME).
      // eslint-disable-next-line no-undef
      return (typeof ME !== 'undefined' && ME && ME.citizen && ME.citizen.username) || '';
    } catch (e) { return ''; }
  }

  // Nama dari .msg-name yang dirender app.js — data-goto membawa username
  // persis (encodeURIComponent), lebih andal daripada textContent yang
  // mengandung ' ◆' premium dan gelar. Urutan DOM = tertua → terbaru,
  // jadi dibalik agar nama terbaru muncul duluan; duplikat dibuang.
  function collectNames() {
    var seen = {};
    var names = [];
    var els = document.querySelectorAll('.msg-name[data-goto^="#/profile/"]');
    for (var i = els.length - 1; i >= 0; i--) {
      var raw = els[i].getAttribute('data-goto') || '';
      var name = '';
      try { name = decodeURIComponent(raw.slice('#/profile/'.length)); } catch (e) { name = ''; }
      if (!name || seen[name]) continue;
      seen[name] = true;
      names.push(name);
    }
    var me = ownName();
    return names.filter(function (n) { return !me || n.toLowerCase() !== me.toLowerCase(); });
  }

  function findTrigger(input) {
    var pos = (typeof input.selectionStart === 'number') ? input.selectionStart : (input.value || '').length;
    var before = (input.value || '').slice(0, pos);
    var m = TRIGGER_RE.exec(before);
    if (!m) return null;
    return { query: m[1], atPos: pos - m[1].length - 1 };
  }

  function attach(input) {
    if (!input || input.dataset.mentionAttached) return;
    input.dataset.mentionAttached = '1';
    var list = document.createElement('div');
    list.className = 'chat-mention-list';
    list.setAttribute('role', 'listbox');
    list.hidden = true;
    var parent = input.parentElement || input.parentNode;
    parent.appendChild(list);
    var active = -1;
    var current = [];

    function hide() {
      list.hidden = true;
      list.innerHTML = '';
      active = -1;
      current = [];
    }

    function render() {
      var trigger = findTrigger(input);
      if (!trigger) { hide(); return; }
      var q = trigger.query.toLowerCase();
      var names = collectNames().filter(function (n) {
        return !q || n.toLowerCase().indexOf(q) === 0;
      }).slice(0, MAX_SUGGESTIONS);
      if (!names.length) { hide(); return; }
      current = names;
      active = -1;
      list.innerHTML = '';
      names.forEach(function (name, idx) {
        var item = document.createElement('button');
        item.type = 'button';
        item.className = 'chat-mention-item';
        item.setAttribute('role', 'option');
        item.dataset.name = name;
        item.dataset.index = String(idx);
        var at = document.createElement('span');
        at.textContent = '@';
        item.appendChild(at);
        var bold = document.createElement('b');
        bold.textContent = name.slice(0, trigger.query.length);
        item.appendChild(bold);
        var rest = document.createElement('span');
        rest.textContent = name.slice(trigger.query.length);
        item.appendChild(rest);
        // mousedown (bukan click) + preventDefault: memilih sebelum blur
        // input sempat menutup daftar; fokus tetap di kolom.
        item.addEventListener('mousedown', function (e) {
          e.preventDefault();
          accept(idx);
        });
        list.appendChild(item);
      });
      list.hidden = false;
    }

    function accept(idx) {
      var trigger = findTrigger(input);
      var name = current[idx];
      if (!trigger || !name) return;
      var val = input.value || '';
      var pos = (typeof input.selectionStart === 'number') ? input.selectionStart : val.length;
      var next = val.slice(0, trigger.atPos) + '@' + name + ' ' + val.slice(pos);
      input.value = next;
      var caret = trigger.atPos + name.length + 2;
      try { input.setSelectionRange(caret, caret); } catch (e) {}
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
      input.focus();
      hide();
    }

    function setActive(idx) {
      var items = list.querySelectorAll('.chat-mention-item');
      active = idx;
      for (var i = 0; i < items.length; i++) {
        items[i].classList.toggle('active', i === idx);
        items[i].setAttribute('aria-selected', i === idx ? 'true' : 'false');
      }
    }

    input.addEventListener('input', render);
    // Capture phase: keydown Enter/Tab/Escape/panah harus menang atas
    // handler kirim app.js (bubble phase di input yang sama) saat daftar
    // terbuka dan ada pilihan aktif — kalau tidak, Enter tetap mengirim.
    input.addEventListener('keydown', function (e) {
      if (list.hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); hide(); return; }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive(current.length ? (active + 1) % current.length : -1);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive(current.length ? (active - 1 + current.length) % current.length : -1);
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        accept(active >= 0 ? active : 0);
        return;
      }
      if (e.key === 'Enter' && active >= 0) {
        e.preventDefault();
        e.stopPropagation();
        accept(active);
      }
    }, true);
    input.addEventListener('blur', function () {
      setTimeout(hide, 150);
    });
  }

  function scan(root) {
    if (!root || !root.querySelectorAll) return;
    for (var i = 0; i < INPUT_IDS.length; i++) {
      var inputs = root.querySelectorAll('#' + INPUT_IDS[i]);
      for (var j = 0; j < inputs.length; j++) attach(inputs[j]);
    }
  }

  function scanNode(node) {
    if (!node) return;
    if (node.nodeType === 1) {
      if (INPUT_IDS.indexOf(node.id) !== -1) attach(node);
      scan(node);
    }
  }

  function init() {
    scan(document);
    if (typeof MutationObserver === 'function') {
      var observer = new MutationObserver(function (mutations) {
        for (var i = 0; i < mutations.length; i++) {
          var added = mutations[i].addedNodes;
          for (var j = 0; j < added.length; j++) scanNode(added[j]);
        }
      });
      observer.observe(document.body || document.documentElement, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // Kait tes (test/chat-mention-dom.js): memanggil attach() langsung pada
  // kolom sintetis tanpa menunggu observer.
  window.__chatMention = { attach: attach, collectNames: collectNames, MAX_SUGGESTIONS: MAX_SUGGESTIONS };
})();
