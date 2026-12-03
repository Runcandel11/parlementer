// Parlementer — tampilan Inventaris (rombak v7.0.59).
// LAYOUT dari screenshot referensi bos (2 Des 2026 00:10 WIB): header +
// lencana emas + tombol toko; tab kategori dengan jumlah; grid statistik
// 2×2; kartu item (ikon, lencana tier, jumlah, bilah, status penawaran);
// panel detail di bawah kartu. GAYA tetap bahasa visual Parlementer yang
// sudah ada (panel kaca + variabel --gold/--line di style.css) — per
// klarifikasi bos 00:12 WIB, layar tetap pakai punya kita, hanya layout
// yang diambil dari screenshot.
// DATA NYATA SEMUA — tidak ada angka karangan:
//  - Tab = kategori yang BENAR-BENAR ADA di commodities (Perbekalan,
//    Senjata, Perjalanan, Armada, Bahan Mentah, Komponen); jumlah tab =
//    jumlah unit nyata per kategori; SEMUA = total unit (/api/inventory).
//  - UNIT DIMILIKI = inv.totalQty; sub = inv.items.length jenis barang.
//  - RAK TERPENUH: game TIDAK PUNYA kapasitas gudang (tidak ada kolom/
//    mekanik gudang di src/ maupun DB — "Kapal T1" + "1.410" di screenshot
//    tidak punya padanan di kode). Yang ditampilkan = persentase jenis
//    barang yang dimiliki dari seluruh katalog komoditas pasar
//    (inv.items.length / market.commodities.length), sub "N dari M jenis
//    barang" — angka nyata, bukan kapasitas karangan.
//  - NILAI PASAR (emas) = Σ qty × harga satuan, harga satuan = penawaran
//    global termurah hari ini (market.commodities[].best, /api/market
//    scope=global) bila ada, bila tidak ada = harga acuan emas per
//    tingkat (item.ref_gold, sudah dikali tingkat oleh API).
//  - MINUMAN ENERGI = jumlah unit 'Minuman Energi' yang dimiliki.
//  - Bilah kartu = pangsa item itu dari total unit inventaris
//    (qty / totalQty) — label "N / M unit"; panel detail memakai
//    penyebut yang sama ("Kamu memegang N dari M unit di inventaris").
//  - Status penawaran kartu = penawaran global termurah komoditas itu
//    ("harga terbaik X emas") atau "tidak ada penawaran" bila best null.
// AKSI LAMA TETAP: makan roti per tingkat (POST /api/eat), beli Minuman
// Energi dari admin (POST /api/shop/energy-drink), minum sampai penuh
// (POST /api/inventory/drink) — semua dipanggil persis seperti sebelumnya,
// hanya letaknya pindah ke panel detail kartu yang dipilih.
// File ini dimuat SETELAH app.min.js (defer, urutan terjaga) dan memakai
// global dari app.js: page/esc/fmt/comIcon/api/post/toast/refreshMe/route/ME.

const INV_CATEGORY_ORDER = ['Perbekalan', 'Senjata', 'Perjalanan', 'Armada', 'Bahan Mentah', 'Komponen'];
const INV_CATEGORY_ICONS = { Perbekalan: '🍞', Senjata: '⚔️', Perjalanan: '🎫', Armada: '🚢', 'Bahan Mentah': '⛏️', Komponen: '🔧' };
// COMMODITY_ICONS di app.js belum punya ikon untuk 4 komoditas ini.
const INV_ITEM_ICONS = { 'Minuman Energi': '🥤', Bensin: '⛽', Pertamax: '⛽', Avtur: '🛢️' };
const invIcon = (name) => INV_ITEM_ICONS[name] || comIcon(name);
const invCatIcon = (cat) => INV_CATEGORY_ICONS[cat] || '📦';

let invTab = 'semua';
let invSelected = null; // kunci "commodity_id:tier" kartu yang dipilih
let invLast = null; // { inv, market } terakhir — untuk render ulang lokal

function invBestMap(market) {
  const m = new Map();
  for (const c of market?.commodities || []) m.set(c.id, c.best ?? null);
  return m;
}
function invUnitPrice(item, bestMap) {
  const best = bestMap.get(item.commodity_id);
  return best !== null && best !== undefined ? Number(best) : Number(item.ref_gold || 0);
}
function invMarketValue(inv, bestMap) {
  return (inv.items || []).reduce((s, it) => s + (it.qty || 0) * invUnitPrice(it, bestMap), 0);
}

function renderInventoryPage(inv, market) {
  invLast = { inv, market };
  const items = inv.items || [];
  const totalQty = inv.totalQty || 0;
  const bestMap = invBestMap(market);
  // Kategori yang hadir, urut tetap seperti katalog (bukan urutan acak).
  const catQty = new Map();
  for (const it of items) catQty.set(it.category, (catQty.get(it.category) || 0) + (it.qty || 0));
  const cats = INV_CATEGORY_ORDER.filter((c) => catQty.has(c));
  const shown = invTab === 'semua' ? items : items.filter((it) => it.category === invTab);
  // Kartu terpilih: bila tidak ada / tidak lagi di tab aktif, pilih kartu pertama.
  const keyOf = (it) => it.commodity_id + ':' + it.tier;
  if (!shown.some((it) => keyOf(it) === invSelected)) invSelected = shown.length ? keyOf(shown[0]) : null;
  const sel = shown.find((it) => keyOf(it) === invSelected) || null;
  const drinkQty = items.filter((i) => i.name === 'Minuman Energi').reduce((s, i) => s + (i.qty || 0), 0);
  const totalTypes = (market?.commodities || []).length;
  const rackPct = totalTypes ? Math.round((items.length / totalTypes) * 100) : null;
  const marketValue = invMarketValue(inv, bestMap);

  const tabs = [{ key: 'semua', label: 'SEMUA', icon: '📦', qty: totalQty }]
    .concat(cats.map((c) => ({ key: c, label: c.toUpperCase(), icon: invCatIcon(c), qty: catQty.get(c) })));

  const cardHtml = (it) => {
    const key = keyOf(it);
    const best = bestMap.get(it.commodity_id);
    const share = totalQty ? Math.max(1, Math.round((it.qty / totalQty) * 100)) : 0;
    return `<button type="button" class="inv-card${key === invSelected ? ' selected' : ''}" data-inv="${key}" aria-label="${esc(it.name)} tingkat ${it.tier}, jumlah ${it.qty}">
      <span class="inv-card-top"><span class="inv-ico">${invIcon(it.name)}</span><span class="inv-tier">T${it.tier}</span></span>
      <span class="inv-name">${esc(it.name)}</span>
      <span class="inv-qty">${fmt(it.qty)}</span>
      <span class="bar gold inv-bar"><i style="width:${share}%"></i></span>
      <span class="inv-cap">${fmt(it.qty)} / ${fmt(totalQty)} unit</span>
      <span class="inv-offer">${best !== null && best !== undefined ? `harga terbaik ${fmt(best, 2)} emas` : 'tidak ada penawaran'}</span>
    </button>`;
  };

  // Panel detail kartu terpilih (aksi lama hidup di sini).
  let detailHtml = '';
  if (sel) {
    const best = bestMap.get(sel.commodity_id);
    const unitPrice = invUnitPrice(sel, bestMap);
    let actions = `<div class="kv"><span class="k">Nilai barang ini</span><span class="v">±${fmt(sel.qty * unitPrice, 2)} emas</span></div>`;
    if (best !== null && best !== undefined) actions += `<div class="kv"><span class="k">Harga terbaik di pasar global</span><span class="v">${fmt(best, 2)} emas</span></div>`;
    if (sel.name === 'Makanan') {
      const breadLeft = (ME.citizen.breadLimit || 10) - (ME.citizen.bread_today || 0);
      actions += `<p class="muted small">Sisa roti hari ini: ${breadLeft}/${ME.citizen.breadLimit || 10} · Makan: +${sel.tier * 10} energi.</p>
      <div class="row"><button class="btn-gold" type="button" data-eat="${sel.tier}">MAKAN · +${sel.tier * 10} ⚡</button></div>`;
    } else if (sel.name === 'Minuman Energi') {
      actions += `<p class="muted small">Sekali tekan minum sampai energi penuh (atau sampai kaleng habis) — bukan satu kaleng per tekan. Beli dari ADMIN — 0,10 emas/kaleng, langsung masuk inventaris. Minum memakai kaleng tier terendah dulu (tier tidak mengubah efek: +1 energi per kaleng).</p>
      <div class="kv"><span class="k">Kaleng yang kamu punya</span><span class="v"><b>×${drinkQty}</b></span></div>
      <div class="kv"><span class="k">Energi sekarang</span><span class="v">${ME.citizen.energy}/${ME.citizen.energyCap || 100} ⚡</span></div>
      <div class="row">
        <label>JUMLAH BELI<input id="drink-buy-qty" type="number" value="10" min="1"></label>
        <button class="btn-gold" id="btn-drink-buy" type="button">BELI DARI ADMIN · 0,10 emas/kaleng</button>
        <button class="btn-gold" id="btn-drink" type="button" ${drinkQty > 0 ? '' : 'disabled'}>MINUM SAMPAI PENUH</button>
      </div>`;
    }
    detailHtml = `<div class="panel" id="inv-detail"><div class="panel-head"><h3>${esc(sel.name.toUpperCase())}</h3><span class="inv-tier">T${sel.tier}</span></div>
      <div class="inv-detail-body"><span class="inv-ico big">${invIcon(sel.name)}</span>
      <p>Kamu memegang <b>${fmt(sel.qty)}</b> dari ${fmt(totalQty)} unit di inventaris</p></div>
      ${actions}</div>`;
  }

  // Beli kaleng harus tetap bisa saat stok 0 (halaman lama selalu menampilkan
  // panel MINUMAN ENERGI dengan tombol beli walau kaleng habis — tanpa kartu,
  // pemain tidak bisa membeli). Panel mandiri ini hanya tampil bila tidak ada
  // kaleng sama sekali; bila ada kaleng, aksinya hidup di panel detail kartu.
  let drinkEmptyHtml = '';
  if (drinkQty === 0) {
    drinkEmptyHtml = `<div class="panel"><h3>🥤 MINUMAN ENERGI</h3>
    <p class="muted small">Sekali tekan minum sampai energi penuh (atau sampai kaleng habis) — bukan satu kaleng per tekan. Beli dari ADMIN — 0,10 emas/kaleng, langsung masuk inventaris. Minum memakai kaleng tier terendah dulu (tier tidak mengubah efek: +1 energi per kaleng).</p>
    <div class="kv"><span class="k">Kaleng yang kamu punya</span><span class="v"><b>×0</b></span></div>
    <div class="kv"><span class="k">Energi sekarang</span><span class="v">${ME.citizen.energy}/${ME.citizen.energyCap || 100} ⚡</span></div>
    <div class="row">
      <label>JUMLAH BELI<input id="drink-buy-qty" type="number" value="10" min="1"></label>
      <button class="btn-gold" id="btn-drink-buy" type="button">BELI DARI ADMIN · 0,10 emas/kaleng</button>
      <button class="btn-gold" id="btn-drink" type="button" disabled>MINUM SAMPAI PENUH</button>
    </div></div>`;
  }

  $('#page').innerHTML = page('INVENTARIS', 'Ketuk kartu untuk melihat detail & aksi.', `
  <div class="inv-toolbar"><span class="inv-gold">◆ ${fmt(ME.citizen.gold)} emas</span><button class="btn-gold btn-sm" type="button" data-goto="#/shop">🛒 TOKO</button></div>
  <div class="tabs">${tabs.map((tb) => `<button type="button" class="tab${invTab === tb.key ? ' active' : ''}" data-inv-tab="${tb.key}">${tb.icon} ${tb.label} ${fmt(tb.qty)}</button>`).join('')}</div>
  <div class="stat-grid">
    <div class="stat-cell"><div class="stat-label">📦 Unit Dimiliki</div><div class="stat-num">${fmt(totalQty)}</div><div class="stat-sub">${items.length} jenis barang</div></div>
    <div class="stat-cell"><div class="stat-label">🗄️ Rak Terpenuh</div><div class="stat-num">${rackPct === null ? '–' : rackPct + '%'}</div><div class="stat-sub">${rackPct === null ? 'data pasar tidak termuat' : `${items.length} dari ${totalTypes} jenis barang`}</div></div>
    <div class="stat-cell"><div class="stat-label">💰 Nilai Pasar</div><div class="stat-num gold">${fmt(marketValue)}</div><div class="stat-sub">dengan harga terbaik hari ini</div></div>
    <div class="stat-cell"><div class="stat-label">🥤 Minuman Energi</div><div class="stat-num">${fmt(drinkQty)}</div><div class="stat-sub">+1 energi per botol</div></div>
  </div>
  ${items.length ? `<div class="inv-grid">${shown.map(cardHtml).join('')}</div>${detailHtml}${drinkEmptyHtml}`
    : `<p class="muted">Inventaris kosong.</p>${drinkEmptyHtml}`}`);

  $$('[data-inv-tab]').forEach((b) => b.onclick = () => { invTab = b.dataset.invTab; renderInventoryPage(invLast.inv, invLast.market); });
  $$('[data-inv]').forEach((b) => b.onclick = () => { invSelected = b.dataset.inv; renderInventoryPage(invLast.inv, invLast.market); });
  $$('[data-eat]').forEach((b) => b.onclick = async () => {
    try { const r = await post('/api/eat', { tier: Number(b.dataset.eat) }); toast(`Energi +${r.gained} (sekarang ${r.energy}/${ME.citizen.energyCap || 100}).`); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  });
  const buyBtn = $('#btn-drink-buy');
  if (buyBtn) buyBtn.onclick = async () => {
    try { const r = await post('/api/shop/energy-drink', { qty: Number($('#drink-buy-qty').value || 1) }); toast(`Membeli ${r.qty} kaleng Minuman Energi seharga ${r.cost} emas.`); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  };
  const drinkBtn = $('#btn-drink');
  if (drinkBtn) drinkBtn.onclick = async () => {
    try { const r = await post('/api/inventory/drink', {}); toast(`Energi +${r.gained} (sekarang ${r.energy}/${r.cap}). Sisa kaleng: ${r.remaining}. Minum lagi dalam ${Math.round((r.cooldownMs || 120000) / 60000)} menit.`); await refreshMe(); route(); }
    catch (e) { toast(e.message); }
  };
}
