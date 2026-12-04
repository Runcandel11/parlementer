// Parlementer — penghitung karakter chat & DM (v8.0.45, Lane 10 — poles berkelanjutan).
// Kolom chat global (#chat-text) dan DM (#dm-text) sama-sama maxlength=500
// tapi pemain tidak tahu sudah mengetik berapa — pesan panjang terpotong
// diam-diam di batas 500. Modul ini menampilkan "n/500" di samping kolom
// dan menandai merah saat mendekati batas (>= 450).
// Modul mandiri (bukan bagian app.js — app.js sudah di ambang 10.445 baris):
// ia mengawasi DOM lewat MutationObserver karena kedua kolom dirender
// dinamis oleh app.js (route #/chat dan #/messages/:id), lalu memasang
// penghitung begitu kolom muncul. Tanpa perubahan app.js sama sekali.
(function () {
  var MAX_LEN = 500;
  var WARN_AT = 450;
  var INPUT_IDS = ['chat-text', 'dm-text'];

  function format(len) { return len + '/' + MAX_LEN; }

  function update(input, counter) {
    var len = (input.value || '').length;
    counter.textContent = format(len);
    counter.classList.toggle('near-limit', len >= WARN_AT);
    counter.title = len >= MAX_LEN
      ? 'Batas 500 karakter tercapai'
      : (MAX_LEN - len) + ' karakter tersisa';
  }

  function attach(input) {
    if (!input || input.dataset.charCounterAttached) return;
    input.dataset.charCounterAttached = '1';
    var counter = document.createElement('span');
    counter.className = 'chat-char-count';
    counter.setAttribute('aria-live', 'off');
    input.insertAdjacentElement('afterend', counter);
    update(input, counter);
    input.addEventListener('input', function () { update(input, counter); });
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

  // Kait tes (test/chat-counter-dom.js): memanggil attach() langsung pada
  // kolom sintetis tanpa menunggu observer.
  window.__chatCounter = { attach: attach, update: update, MAX_LEN: MAX_LEN, WARN_AT: WARN_AT };
})();
