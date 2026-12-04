// Parlementer — panel admin "Akun Ganda" (v7.0.75, 1 orang 1 akun).
// Diekstrak dari app.js (aturan app.js dibekukan 1 Des 2026): ROUTES.admin
// di app.js hanya memanggil renderAdminDuplicates() di sini.
// Memakai global klasik bersama (api, post, toast, route, page, esc, fmt,
// fmtDate, ago) seperti modul shares-ui.js / inventory-ui.js.
async function renderAdminDuplicates() {
  const data = await api('/api/admin/duplicates');
  const blData = await api('/api/admin/blocklist');
  const blocklist = blData.entries || [];
  const clusters = [...(data.ipClusters || []), ...(data.deviceClusters || [])];
  const flags = data.flags || [];
  const allowlist = data.allowlist || [];
  const openFlags = flags.filter((f) => f.status === 'open');
  $('#page').innerHTML = page('🛡️ PANEL ADMIN', 'Deteksi akun ganda: 1 orang 1 akun. Registrasi baru dari IP/device yang sudah terikat akun aktif lain DITOLAK; login dari IP/device akun lain hanya dicatat sebagai flag (tidak diblokir — WiFi bersama, CGNAT, dan HP keluarga adalah false positive nyata).', `
  <div class="tabs">
    <button class="tab" data-goto="#/admin">👥 Pemain</button>
    <button class="tab" data-goto="#/admin/announcements">📣 Pengumuman</button>
    <button class="tab" data-goto="#/admin/fix-queue">🔧 Daftar Perbaikan</button>
    <button class="tab" data-goto="#/admin/flags">🚩 Tanda Pasar</button>
    <button class="tab" data-goto="#/admin/vote-warnings">🕵️ Deteksi IP</button>
    <button class="tab active">👥 Akun Ganda${openFlags.length ? ` <span class="chip">${openFlags.length} baru</span>` : ''}</button>
  </div>
  <div class="panel"><h3>👥 CLUSTER IP / PERANGKAT</h3>
    ${clusters.length ? clusters.map((c) => `
      <div class="card"><h4>${c.kind === 'ip' ? '🌐 IP' : '📱 Perangkat'} <span class="small">${esc(c.key)}</span></h4>
        <p class="small">${c.users.map((u) => `<a href="#/admin?q=${encodeURIComponent(u.username)}">${esc(u.username)}</a>`).join(' · ')}</p>
        ${c.kind === 'device' && c.fingerprint ? `<p class="muted small">Sidik jari (hash): ${esc(c.fingerprint.slice(0, 16))}…</p>` : ''}
        <p class="muted small">Pertama terlihat ${fmtDate(c.firstSeenAt)} · terakhir ${ago(c.lastSeenAt)} · ${fmt(c.appearances)} kemunculan</p>
      </div>`).join('')
      : '<p class="muted">Belum ada IP/perangkat yang dipakai 2+ akun.</p>'}
  </div>
  <div class="panel"><h3>⚠️ FLAG UNTUK DITINJAU (${openFlags.length} terbuka)</h3>
    ${flags.length ? flags.map((f) => `
      <div class="kv"><span class="k"><b>${esc(f.username)}</b>${f.otherUsername ? ` ↔ ${esc(f.otherUsername)}` : ''} <span class="chip">${f.status === 'open' ? '⏳ TERBUKA' : f.status === 'allowlisted' ? '✅ SAH' : '✔️ DIBERSIHKAN'}</span><br>
      <small class="muted">${f.kind === 'ip' ? '🌐 IP' : '📱 Perangkat'} ${esc(f.key)} · ${ago(f.createdAt)}</small></span>
      ${f.status === 'open' ? `<span class="v"><button class="btn-gold btn-sm" data-allow="${f.kind}|${esc(f.key)}">Tandai sah</button>
      <button class="btn-ghost btn-sm" data-clearflag="${f.id}">Bersihkan</button></span>` : ''}</div>`).join('')
      : '<p class="muted">Belum ada flag akun ganda.</p>'}
  </div>
  <div class="panel"><h3>✅ DAFTAR IZIN (ALLOWLIST)</h3>
    <p class="muted small">IP/perangkat di sini tidak memblokir registrasi baru — untuk kasus sah (saudara serumah, satu HP keluarga). Menandai flag sebagai sah otomatis memasukkan IP/perangkat itu ke daftar ini.</p>
    <div class="row"><select id="al-kind" style="max-width:130px"><option value="ip">🌐 IP</option><option value="device">📱 Perangkat</option></select>
    <input id="al-value" placeholder="Nilai IP / ID perangkat" style="flex:2">
    <input id="al-note" placeholder="Catatan (mis. saudara serumah)" style="flex:2">
    <button class="btn-gold btn-sm" id="al-add">Tambah ke allowlist</button></div>
    ${allowlist.length ? allowlist.map((a) => `
      <div class="kv"><span class="k">${a.kind === 'ip' ? '🌐 IP' : '📱 Perangkat'} <b>${esc(a.value)}</b>${a.note ? ` — ${esc(a.note)}` : ''}<br>
      <small class="muted">oleh ${esc(a.createdByName || ('admin #' + a.createdBy))} · ${fmtDate(a.createdAt)}</small></span>
      <span class="v"><button class="btn-ghost btn-sm" data-delallow="${a.id}">Hapus</button></span></div>`).join('')
      : '<p class="muted">Allowlist masih kosong.</p>'}
  </div>
  <div class="panel"><h3>🚫 DAFTAR BLOKIR (BLOCKLIST) — BOT DEFENSE</h3>
    <p class="muted small">IP / perangkat / email / domain email di sini DITOLAK saat registrasi (IP + perangkat juga ditolak saat login). Berlaku seketika, tanpa restart. Hati-hati: blokir IP bersama (CGNAT) bisa kena pemain sah — pakai catatan yang jelas.</p>
    <div class="row"><select id="bl-kind" style="max-width:150px"><option value="ip">🌐 IP</option><option value="device">📱 Perangkat</option><option value="email">✉️ Email</option><option value="email_domain">📧 Domain email</option></select>
    <input id="bl-value" placeholder="Nilai IP / ID perangkat / email / domain" style="flex:2">
    <input id="bl-note" placeholder="Catatan (mis. farm bot share-link)" style="flex:2">
    <button class="btn-gold btn-sm" id="bl-add">Tambah ke blocklist</button></div>
    ${blocklist.length ? blocklist.map((b) => `
      <div class="kv"><span class="k">${b.kind === 'ip' ? '🌐 IP' : b.kind === 'device' ? '📱 Perangkat' : b.kind === 'email' ? '✉️ Email' : '📧 Domain email'} <b>${esc(b.value)}</b>${b.note ? ` — ${esc(b.note)}` : ''}<br>
      <small class="muted">oleh ${esc(b.createdByName || ('admin #' + b.createdBy))} · ${fmtDate(b.createdAt)}</small></span>
      <span class="v"><button class="btn-ghost btn-sm" data-delblock="${b.id}">Hapus</button></span></div>`).join('')
      : '<p class="muted">Blocklist masih kosong.</p>'}
  </div>`);
  $$('[data-allow]').forEach((b) => b.addEventListener('click', async () => {
    try {
      const [kind, key] = b.dataset.allow.split('|');
      await post('/api/admin/duplicates/allowlist', { kind, value: key, note: 'Ditandai sah dari flag' });
      toast('Ditandai sah — masuk allowlist.');
      route();
    } catch (e) { toast(e.message); }
  }));
  $$('[data-clearflag]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await post(`/api/admin/duplicates/flags/${b.dataset.clearflag}/clear`, {});
      toast('Flag dibersihkan.');
      route();
    } catch (e) { toast(e.message); }
  }));
  $$('[data-delallow]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await post(`/api/admin/duplicates/allowlist/${b.dataset.delallow}/delete`, {});
      toast('Entri allowlist dihapus.');
      route();
    } catch (e) { toast(e.message); }
  }));
  const addBtn = $('#al-add');
  if (addBtn) addBtn.addEventListener('click', async () => {
    try {
      const kind = $('#al-kind').value;
      const value = $('#al-value').value.trim();
      const note = $('#al-note').value.trim();
      if (!value) { toast('Isi dulu nilai IP / ID perangkat.'); return; }
      await post('/api/admin/duplicates/allowlist', { kind, value, note });
      toast('Masuk allowlist.');
      route();
    } catch (e) { toast(e.message); }
  });
  $$('[data-delblock]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await post(`/api/admin/blocklist/${b.dataset.delblock}/delete`, {});
      toast('Entri blocklist dihapus.');
      route();
    } catch (e) { toast(e.message); }
  }));
  const blAddBtn = $('#bl-add');
  if (blAddBtn) blAddBtn.addEventListener('click', async () => {
    try {
      const kind = $('#bl-kind').value;
      const value = $('#bl-value').value.trim();
      const note = $('#bl-note').value.trim();
      if (!value) { toast('Isi dulu nilainya.'); return; }
      await post('/api/admin/blocklist', { kind, value, note });
      toast('Masuk blocklist.');
      route();
    } catch (e) { toast(e.message); }
  });
}
