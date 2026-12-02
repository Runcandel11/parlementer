// Parlementer — tampilan Bursa Saham (v7.0.68, adaptasi mata uang daerah).
// Diekstrak dari app.js (aturan app.js dibekukan 1 Des 2026): ROUTES.shares
// di app.js hanya memanggil renderSharesPage() di sini.
// Semua jumlah uang berasal dari API dalam MATA UANG DAERAH pemain (field
// *Local + currencyCode) — API mengonversi dari acuan USD internal per
// penerima; tampil pakai fmtMoney(lokal, kode), bukan fmtRp.
// Fungsi ini memakai global klasik bersama (api, t, page, esc, fmt,
// fmtMoney, ME, $, $$, post, patch, toast, route, refreshMe) seperti
// modul inventory-ui.js.
async function renderSharesPage() {
  const d = await api('/api/shares');
  const divs = await api('/api/shares/dividends');
  const L = d.limits || {};
  const code = d.currencyCode || ME.regionCurrency?.code || 'Rp';
  const money = (v) => fmtMoney(v, code);
  const totalById = Object.fromEntries((d.listings || []).map((c) => [c.companyId, c.totalShares]));
  const listingById = Object.fromEntries((d.listings || []).map((c) => [c.companyId, c]));
  // Perubahan harga: +3,57% / −1,20% (tanda selalu tampil).
  const pct = (v) => `${(Number(v) || 0) >= 0 ? '+' : ''}${fmt(Number(v) || 0, 2)}%`;
  // Harga IPO default = setara Rp10.000 dalam mata uang daerah pemain.
  const defaultPriceLocal = Math.round((10000 / (ME.regionCurrency?.rate || 1)) * 100) / 100;
  $('#page').innerHTML = page(t('saham.title'), t('saham.subtitle'), `
  <div class="panel"><h3>📖 CARA KERJA BURSA</h3>
    <p class="small">• <b>IPO:</b> perusahaan tingkat ${L.ipoMinLevel}+ bisa go public — pemilik menetapkan total saham (${fmt(L.totalMin)}–${fmt(L.totalMax)} lembar) + harga per lembar (setara Rp${fmt(L.priceRpMin)}–Rp${fmt(L.priceRpMax)}). Maksimal <b>${L.maxPublicPct}%</b> lembar dijual ke publik; pemilik tetap pegang kendali.</p>
    <p class="small">• <b>Harga berjalan (v7.0.72):</b> harga/lembar NAIK-TURUN tiap pergantian hari dunia (maks ±${L.maxDailyMovePct || 10}%): perusahaan yang berproduksi naik, yang sepi pembeli / banyak order jual turun, dan Bursa yang ramai ikut mengangkat semua harga. Pembelian yang laku juga menaikkan harga sedikit. Harga IPO tetap jadi referensi + harga buyback bila perusahaan dihapus.</p>
    <p class="small">• <b>Beli saham:</b> siapa saja bisa membeli saham perusahaan publik seharga PASAR saat ini — uangnya langsung masuk ke pemilik perusahaan (dana IPO).</p>
    <p class="small">• <b>Jual kembali:</b> pasang order jual di bursa — harga ${L.sellPriceMinPct}–${L.sellPriceMaxPct}% harga BERJALAN (bukan IPO lagi); order dibeli utuh oleh pemain lain. Batalkan kapan saja sebelum laku.</p>
    <p class="small">• <b>Dividen:</b> tiap pergantian hari dunia, perusahaan publik yang berproduksi membagikan <b>dividen</b> — porsi keuntungan (default ${L.defaultDividendPct}%, diatur pemilik, maks ${L.dividendPctMax}%) dari nilai produksi hari itu dibagi rata per lembar. Perusahaan yang tidak berproduksi (stok bahan habis) tidak membagikan dividen.</p>
    <p class="small">• <b>Hapus perusahaan:</b> perusahaan publik yang dihapus wajib membeli kembali semua saham publik seharga IPO — saldo pemilik harus cukup, kalau tidak hapus ditolak.</p>
    <p class="muted small">Saldomu: <b>${money(ME.citizen?.usd || 0)}</b> · Total dividen yang pernah kamu terima: <b>${money(d.myDividendTotalLocal || 0)}</b></p>
  </div>
  <div class="panel"><h3>🏢 ${t('saham.listings')}</h3>
    ${d.listings.length ? d.listings.map((c) => `
      <div class="card">
        <h4>${esc(c.companyName)}</h4>
        <p class="muted small">${esc(c.ownerName)} · ${esc(c.companyType)} · TINGKAT ${c.companyLevel} · Dividen ${c.dividendPct}% dari nilai produksi</p>
        <p class="small">Harga berjalan: <b>${money(c.currentPriceLocal)}</b>/lembar · IPO ${money(c.priceLocal)} · <b>${pct(c.changeVsIpoPct)}</b> vs IPO · hari ini <b>${pct(c.dayChangePct)}</b> · Tersedia IPO: <b>${fmt(c.available)}</b> dari maks ${fmt(c.maxPublic)} lembar publik · Terjual: ${fmt(c.soldPublic)} · Pemegang: ${fmt(c.holders)}</p>
        <div class="row"><input placeholder="Jumlah lembar" type="number" min="1" max="${c.available}" id="buy-qty-${c.companyId}" style="max-width:130px">
        <button class="btn-gold btn-sm" data-buyshare="${c.companyId}" ${c.available <= 0 ? 'disabled' : ''}>${t('saham.buy')} IPO</button></div>
        ${c.orders.length ? `<p class="muted small" style="margin-top:8px">🛒 Order jual pemain lain:</p>` + c.orders.map((o) => `
          <div class="row"><span class="small" style="flex:1">${esc(o.sellerName)} · ${fmt(o.shares)} lembar @ ${money(o.priceLocal)} = <b>${money(o.shares * o.priceLocal)}</b></span>
          <button class="btn-gold btn-sm" data-buyorder="${o.id}">BELI ORDER</button></div>`).join('') : ''}
      </div>`).join('')
      : `<p class="muted">${t('saham.noListings')}</p>`}
  </div>
  <div class="panel"><h3>💼 ${t('saham.holdings')}</h3>
    ${d.holdings.length ? d.holdings.map((h) => `
      <div class="card">
        <h4>${esc(h.companyName)}</h4>
        <p class="small">Memegang <b>${fmt(h.shares)} lembar</b>${totalById[h.companyId] ? ` (${fmt(h.shares / totalById[h.companyId] * 100, 2)}% perusahaan)` : ''} · Nilai sekarang: <b>${money(h.valueLocal)}</b> (@ ${money(h.currentPriceLocal)}/lembar · IPO ${money(h.priceLocal)} · <b>${pct(h.changeVsIpoPct)}</b> vs IPO · hari ini <b>${pct(h.dayChangePct)}</b>) · Dividen ${h.dividendPct}%</p>
        <p class="muted small">Harga jual ${L.sellPriceMinPct}–${L.sellPriceMaxPct}% harga berjalan${listingById[h.companyId] ? ` (${money(listingById[h.companyId].sellBandMinLocal)}–${money(listingById[h.companyId].sellBandMaxLocal)} per lembar)` : ''}.</p>
        <div class="row"><input placeholder="Lembar dijual" type="number" min="1" max="${h.shares}" id="sell-qty-${h.companyId}" style="max-width:120px">
        <input placeholder="Harga/lembar (${esc(code)})" type="number" min="1" step="any" id="sell-price-${h.companyId}" style="max-width:150px">
        <button class="btn-gold btn-sm" data-sellshare="${h.companyId}">${t('saham.sell')}</button></div>
      </div>`).join('')
      : `<p class="muted">${t('saham.noHoldings')}</p>`}
  </div>
  <div class="panel"><h3>🧾 ${t('saham.orders')}</h3>
    ${d.myOrders.length ? d.myOrders.map((o) => `
      <div class="kv"><span class="k">${esc(o.companyName)} · ${fmt(o.shares)} lembar @ ${money(o.priceLocal)} = <b>${money(o.shares * o.priceLocal)}</b></span>
      <span class="v"><button class="btn-gold btn-sm" data-cancelorder="${o.id}">${t('saham.cancel')}</button></span></div>`).join('')
      : `<p class="muted">${t('saham.noOrders')}</p>`}
  </div>
  <div class="panel"><h3>🏭 ${t('saham.myCompanies')}</h3>
    ${d.myCompanies.length ? d.myCompanies.map((c) => `
      <div class="card"><h4>${esc(c.name)}</h4>
        <p class="muted small">${esc(c.type)} · TINGKAT ${c.level}</p>
        ${c.isPublic
          ? `<p class="small">✅ Sudah go public — ${fmt(c.totalShares)} lembar @ ${money(c.currentPriceLocal)} (IPO ${money(c.priceLocal)} · <b>${pct(c.changeVsIpoPct)}</b> vs IPO · hari ini <b>${pct(c.dayChangePct)}</b>) · Terjual ke publik: ${fmt(c.soldPublic)} · Dividen ${c.dividendPct}%</p>
             <div class="row"><input placeholder="Porsi dividen baru (0–${L.dividendPctMax}%)" type="number" min="0" max="${L.dividendPctMax}" id="div-pct-${c.id}" style="max-width:170px">
             <button class="btn-gold btn-sm" data-divpct="${c.id}">SIMPAN % DIVIDEN</button></div>`
          : c.level >= L.ipoMinLevel
            ? `<p class="small">Perusahaan ini bisa go public. Harga diisi dalam ${esc(code)} (setara Rp${fmt(L.priceRpMin)}–Rp${fmt(L.priceRpMax)}).</p>
               <div class="row"><input placeholder="Total saham (${fmt(L.totalMin)}–${fmt(L.totalMax)})" type="number" min="${L.totalMin}" max="${L.totalMax}" value="1000" id="ipo-total-${c.id}" style="max-width:170px">
               <input placeholder="Harga/lembar (${esc(code)})" type="number" min="${L.priceLocalMin}" max="${L.priceLocalMax}" step="any" value="${defaultPriceLocal}" id="ipo-price-${c.id}" style="max-width:150px">
               <input placeholder="% dividen (0–${L.dividendPctMax})" type="number" min="0" max="${L.dividendPctMax}" value="${L.defaultDividendPct}" id="ipo-div-${c.id}" style="max-width:120px">
               <button class="btn-gold btn-sm" data-ipo="${c.id}">${t('saham.ipo')}</button></div>`
            : `<p class="muted small">Naikkan ke tingkat ${L.ipoMinLevel} dulu untuk go public.</p>`}
      </div>`).join('')
      : '<p class="muted">Kamu belum punya perusahaan — dirikan dulu di #/companies.</p>'}
  </div>
  <div class="panel"><h3>💰 ${t('saham.dividends')}</h3>
    ${divs.dividends?.length ? divs.dividends.map((x) => `
      <div class="kv"><span class="k">${esc(x.companyName)} · Hari dunia ${x.day} · ${fmt(x.shares)} lembar × ${money(x.perShareLocal)}</span>
      <span class="v gold-text"><b>+${money(x.amountLocal)}</b></span></div>`).join('')
      : `<p class="muted">${t('saham.noDividends')}</p>`}
  </div>`);
  $$('[data-buyshare]').forEach((b) => b.onclick = async () => {
    try {
      const qty = Number($('#buy-qty-' + b.dataset.buyshare).value);
      const r = await post(`/api/shares/${b.dataset.buyshare}/buy`, { shares: qty });
      toast(`Berhasil membeli ${r.shares} lembar saham seharga ${money(r.costLocal)}.`);
      await refreshMe(); route();
    } catch (e) { toast(e.message); }
  });
  $$('[data-sellshare]').forEach((b) => b.onclick = async () => {
    try {
      const qty = Number($('#sell-qty-' + b.dataset.sellshare).value);
      const price = Number($('#sell-price-' + b.dataset.sellshare).value);
      await post(`/api/shares/${b.dataset.sellshare}/sell`, { shares: qty, priceLocal: price });
      toast('Order jual dipasang di bursa.');
      route();
    } catch (e) { toast(e.message); }
  });
  $$('[data-buyorder]').forEach((b) => b.onclick = async () => {
    try {
      const r = await post(`/api/shares/orders/${b.dataset.buyorder}/buy`, {});
      toast(`Berhasil membeli ${r.shares} lembar saham seharga ${money(r.costLocal)}.`);
      await refreshMe(); route();
    } catch (e) { toast(e.message); }
  });
  $$('[data-cancelorder]').forEach((b) => b.onclick = async () => {
    try {
      await post(`/api/shares/orders/${b.dataset.cancelorder}/cancel`, {});
      toast('Order jual dibatalkan — saham kembali ke tanganmu.');
      route();
    } catch (e) { toast(e.message); }
  });
  $$('[data-ipo]').forEach((b) => b.onclick = async () => {
    try {
      const r = await post(`/api/shares/${b.dataset.ipo}/ipo`, {
        totalShares: Number($('#ipo-total-' + b.dataset.ipo).value),
        priceLocal: Number($('#ipo-price-' + b.dataset.ipo).value),
        dividendPct: Number($('#ipo-div-' + b.dataset.ipo).value),
      });
      toast(`🎉 Perusahaan go public! ${r.totalShares} lembar @ ${money(r.priceLocal)} — maks ${r.maxPublic} lembar untuk publik.`);
      route();
    } catch (e) { toast(e.message); }
  });
  $$('[data-divpct]').forEach((b) => b.onclick = async () => {
    try {
      const r = await patch(`/api/shares/${b.dataset.divpct}/dividend-pct`, { dividendPct: Number($('#div-pct-' + b.dataset.divpct).value) });
      toast(`Porsi dividen diubah menjadi ${r.dividendPct}%.`);
      route();
    } catch (e) { toast(e.message); }
  });
}
