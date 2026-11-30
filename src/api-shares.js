// API Bursa Saham Publik + Dividen (v7.0.26, perintah pemilik 30 Nov 2026).
//
// Perusahaan pemain bisa GO PUBLIC (IPO): pemilik menetapkan jumlah total
// saham + harga per lembar; maksimal 49% lembar dijual ke publik (pemilik
// tetap pegang kendali 51%+). Saham bersifat PUBLIK — pemain mana saja bisa
// membeli di bursa #/saham. Pemegang saham bisa menjual kembali lewat order
// jual (pasar sekunder, harga 50–200% harga IPO, dibeli utuh). Pemegang
// saham menerima DIVIDEN tiap tick harian dunia dari nilai produksi
// perusahaan hari itu (lihat settleShareDividends di bawah).
//
// UANG: semua nilai saham dalam Rupiah (kolom `usd`, tampil fmtRp) —
// konsisten dengan transfer bank. Harga input dari klien dalam Rupiah
// (priceRp, bilangan bulat) lalu disimpan sebagai usd = Rp / 18300.
// Harga IPO TIDAK PERNAH berubah setelah IPO (satu sumber kebenaran untuk
// band harga jual + refund hapus perusahaan).
//
// KEPEMILIKAN: share_holdings mencatat lembar publik saja. Pemilik
// perusahaan TIDAK punya baris holding — dia memegang sisa lembar
// (total − publik) secara implisit, termasuk untuk dividen.
// Order jual MENGUNCI lembarnya (dikurangi dari holding saat dibuat) —
// lembar escrow tetap milik penjual dan tetap menerima dividen.
//
// HAPUS PERUSAHAAN: perusahaan publik yang dihapus WAJIB membeli kembali
// saham publiknya (refundAndCloseListing — dipakai api-core.js): pemegang
// dibayar kembali seharga IPO dari saldo pemilik; bila saldo pemilik tidak
// cukup, hapus DITOLAK (400). Riwayat dividen dipertahankan (audit).
import { sql, one, run, tx, forUpdate, getWorldDay } from './db.js';
import { authRequired, citizenRequired, fmtRp, RP_PER_USD } from './util.js';
import {
  SHARE_IPO_MIN_LEVEL, SHARE_MAX_PUBLIC_PCT, SHARE_TOTAL_MIN, SHARE_TOTAL_MAX,
  SHARE_PRICE_RP_MIN, SHARE_PRICE_RP_MAX, SHARE_DEFAULT_DIVIDEND_PCT,
  SHARE_DIVIDEND_PCT_MAX, SHARE_SELL_PRICE_MIN_PCT, SHARE_SELL_PRICE_MAX_PCT,
  tieredRef,
} from './game.js';

// Rupiah (bulat) <-> usd (kolom uang game). Harga saham selalu bilangan
// bulat Rupiah di API; di database disimpan sebagai usd (bisa pecahan).
export const rpToUsd = (rp) => Number(rp) / RP_PER_USD;
export const usdToRp = (usd) => Math.round(Number(usd || 0) * RP_PER_USD);
// Batas publik: 49% dari total lembar (dibulatkan ke bawah).
export function maxPublicShares(totalShares) {
  return Math.floor(Number(totalShares || 0) * SHARE_MAX_PUBLIC_PCT / 100);
}
// Lembar yang SUDAH di tangan publik = holding warga non-pemilik + lembar
// yang dikunci di order jual terbuka (masih milik penjual).
async function publicShares(t, companyId, ownerId) {
  const h = await t.one(
    'SELECT COALESCE(SUM(shares),0) AS n FROM share_holdings WHERE company_id = ? AND citizen_id <> ?',
    [companyId, ownerId]);
  const o = await t.one(
    "SELECT COALESCE(SUM(shares),0) AS n FROM share_orders WHERE company_id = ? AND status = 'open'",
    [companyId]);
  return Number(h?.n || 0) + Number(o?.n || 0);
}
async function notifyTx(t, citizenId, category, title, content = '') {
  await t.run('INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?) RETURNING id',
    [citizenId, category, title, content, Date.now()]);
}
function err(status, message) {
  return Object.assign(new Error(message), { status });
}

export function registerShares(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // ---------- BURSA ----------
  // Satu panggilan untuk halaman #/saham: daftar perusahaan publik (dengan
  // harga, ketersediaan IPO, jumlah pemegang, order jual terbuka), holding
  // saya, order jual saya, perusahaan saya (status IPO + syarat), dan
  // total dividen yang pernah saya terima.
  app.get('/api/shares', authRequired, citizenRequired, r(async (req, res) => {
    const me = req.citizen;
    const listings = await sql(
      `SELECT cs.*, co.name AS company_name, co.type AS company_type, co.level AS company_level,
              co.owner_id, u.username AS owner_name
       FROM company_shares cs JOIN companies co ON co.id = cs.company_id
       JOIN users u ON u.id = (SELECT user_id FROM citizens WHERE id = co.owner_id)
       ORDER BY cs.created_at DESC`);
    const out = [];
    for (const l of listings) {
      const sold = await publicShares({ one }, l.company_id, l.owner_id);
      const holders = await one('SELECT COUNT(*) AS n FROM share_holdings WHERE company_id = ? AND shares > 0', [l.company_id]);
      const orders = await sql(
        `SELECT o.*, u.username AS seller_name FROM share_orders o
         JOIN users u ON u.id = (SELECT user_id FROM citizens WHERE id = o.seller_id)
         WHERE o.company_id = ? AND o.status = 'open' ORDER BY o.price_usd ASC, o.created_at ASC`,
        [l.company_id]);
      out.push({
        companyId: l.company_id, companyName: l.company_name, companyType: l.company_type,
        companyLevel: l.company_level, ownerId: l.owner_id, ownerName: l.owner_name,
        totalShares: l.total_shares, priceRp: usdToRp(l.price_usd),
        dividendPct: l.dividend_pct, maxPublic: maxPublicShares(l.total_shares),
        soldPublic: sold, available: Math.max(0, maxPublicShares(l.total_shares) - sold),
        holders: Number(holders?.n || 0),
        orders: orders.map((o) => ({ id: o.id, sellerId: o.seller_id, sellerName: o.seller_name, shares: o.shares, priceRp: usdToRp(o.price_usd), totalRp: usdToRp(o.price_usd * o.shares), createdAt: o.created_at })),
      });
    }
    const holdings = await sql(
      `SELECT h.*, co.name AS company_name, cs.price_usd, cs.total_shares, cs.dividend_pct
       FROM share_holdings h JOIN companies co ON co.id = h.company_id
       JOIN company_shares cs ON cs.company_id = h.company_id
       WHERE h.citizen_id = ? AND h.shares > 0 ORDER BY h.company_id`,
      [me.id]);
    const myOrders = await sql(
      `SELECT o.*, co.name AS company_name FROM share_orders o JOIN companies co ON co.id = o.company_id
       WHERE o.seller_id = ? AND o.status = 'open' ORDER BY o.created_at DESC`, [me.id]);
    const myCompanies = await sql(
      `SELECT co.id, co.name, co.type, co.level, cs.company_id AS listed, cs.total_shares, cs.price_usd, cs.dividend_pct
       FROM companies co LEFT JOIN company_shares cs ON cs.company_id = co.id WHERE co.owner_id = ? ORDER BY co.id`,
      [me.id]);
    const divTotal = await one('SELECT COALESCE(SUM(amount),0) AS n FROM share_dividends WHERE citizen_id = ?', [me.id]);
    res.json({
      listings: out,
      holdings: holdings.map((h) => ({
        companyId: h.company_id, companyName: h.company_name, shares: h.shares,
        priceRp: usdToRp(h.price_usd), valueRp: usdToRp(h.price_usd * h.shares),
        totalShares: h.total_shares, dividendPct: h.dividend_pct,
        pct: Math.round(h.shares / Math.max(1, h.total_shares) * 10000) / 100,
      })),
      myOrders: myOrders.map((o) => ({ id: o.id, companyId: o.company_id, companyName: o.company_name, shares: o.shares, priceRp: usdToRp(o.price_usd), totalRp: usdToRp(o.price_usd * o.shares), createdAt: o.created_at })),
      myCompanies: myCompanies.map((c) => ({
        id: c.id, name: c.name, type: c.type, level: c.level,
        listed: !!c.listed, totalShares: c.total_shares || null,
        priceRp: c.price_usd ? usdToRp(c.price_usd) : null, dividendPct: c.dividend_pct ?? null,
        ipoEligible: (c.level || 1) >= SHARE_IPO_MIN_LEVEL,
      })),
      myDividendTotalRp: usdToRp(divTotal?.n || 0),
      limits: {
        ipoMinLevel: SHARE_IPO_MIN_LEVEL, maxPublicPct: SHARE_MAX_PUBLIC_PCT,
        totalMin: SHARE_TOTAL_MIN, totalMax: SHARE_TOTAL_MAX,
        priceRpMin: SHARE_PRICE_RP_MIN, priceRpMax: SHARE_PRICE_RP_MAX,
        defaultDividendPct: SHARE_DEFAULT_DIVIDEND_PCT, dividendPctMax: SHARE_DIVIDEND_PCT_MAX,
        sellPriceMinPct: SHARE_SELL_PRICE_MIN_PCT, sellPriceMaxPct: SHARE_SELL_PRICE_MAX_PCT,
      },
    });
  }));

  // ---------- IPO ----------
  // Pemilik go public: tetapkan total lembar + harga/lembar + % dividen.
  // Syarat: perusahaan tingkat >= 2 (sudah jalan) + belum pernah IPO.
  app.post('/api/shares/:companyId/ipo', authRequired, citizenRequired, r(async (req, res) => {
    const companyId = Number(req.params.companyId);
    const totalShares = Number(req.body?.totalShares);
    const priceRp = Number(req.body?.priceRp);
    const dividendPct = req.body?.dividendPct === undefined ? SHARE_DEFAULT_DIVIDEND_PCT : Number(req.body.dividendPct);
    if (!Number.isInteger(totalShares) || totalShares < SHARE_TOTAL_MIN || totalShares > SHARE_TOTAL_MAX)
      return res.status(400).json({ error: `Total saham harus ${SHARE_TOTAL_MIN}–${SHARE_TOTAL_MAX} lembar.` });
    if (!Number.isInteger(priceRp) || priceRp < SHARE_PRICE_RP_MIN || priceRp > SHARE_PRICE_RP_MAX)
      return res.status(400).json({ error: `Harga per lembar harus Rp${SHARE_PRICE_RP_MIN.toLocaleString('id-ID')}–Rp${SHARE_PRICE_RP_MAX.toLocaleString('id-ID')}.` });
    if (!Number.isInteger(dividendPct) || dividendPct < 0 || dividendPct > SHARE_DIVIDEND_PCT_MAX)
      return res.status(400).json({ error: `Porsi dividen harus 0–${SHARE_DIVIDEND_PCT_MAX}%.` });
    const co = await one('SELECT * FROM companies WHERE id = ?', [companyId]);
    if (!co) return res.status(404).json({ error: 'Perusahaan tidak ditemukan.' });
    if (co.owner_id !== req.citizen.id) return res.status(403).json({ error: 'Hanya pemilik perusahaan yang bisa go public.' });
    if ((co.level || 1) < SHARE_IPO_MIN_LEVEL)
      return res.status(400).json({ error: `Perusahaan harus tingkat ${SHARE_IPO_MIN_LEVEL}+ untuk go public (naikkan dulu tingkatnya).` });
    const existing = await one('SELECT id FROM company_shares WHERE company_id = ?', [companyId]);
    if (existing) return res.status(400).json({ error: 'Perusahaan ini sudah go public.' });
    const row = await run(
      'INSERT INTO company_shares (company_id, total_shares, price_usd, dividend_pct, created_at) VALUES (?,?,?,?,?) RETURNING id',
      [companyId, totalShares, rpToUsd(priceRp), dividendPct, Date.now()]);
    res.json({ ok: true, listingId: row.id, companyId, companyName: co.name, totalShares, priceRp, dividendPct, maxPublic: maxPublicShares(totalShares) });
  }));

  // ---------- BELI SAHAM IPO ----------
  // Beli lembar dari jatah publik (maks 49%) seharga IPO. Uang pembeli
  // (Rupiah) langsung masuk ke pemilik perusahaan (dana IPO). Pemilik
  // TIDAK bisa membeli saham perusahaannya sendiri.
  app.post('/api/shares/:companyId/buy', authRequired, citizenRequired, r(async (req, res) => {
    const companyId = Number(req.params.companyId);
    const shares = Number(req.body?.shares);
    if (!Number.isInteger(shares) || shares <= 0)
      return res.status(400).json({ error: 'Jumlah lembar harus bilangan bulat positif.' });
    const result = await tx(async (t) => {
      const listing = await t.one(forUpdate('SELECT * FROM company_shares WHERE company_id = ?'), [companyId]);
      if (!listing) throw err(404, 'Perusahaan ini belum go public.');
      const co = await t.one('SELECT * FROM companies WHERE id = ?', [companyId]);
      if (!co) throw err(404, 'Perusahaan tidak ditemukan.');
      if (co.owner_id === req.citizen.id) throw err(403, 'Pemilik tidak perlu membeli saham sendiri — kamu sudah memegang 51%+ perusahaan ini.');
      const sold = await publicShares(t, companyId, co.owner_id);
      const available = maxPublicShares(listing.total_shares) - sold;
      if (shares > available) throw err(400, `Jatah publik tersisa ${available} lembar (maks ${maxPublicShares(listing.total_shares)} dari ${listing.total_shares}).`);
      const cost = shares * Number(listing.price_usd);
      const buyer = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      if (Number(buyer.usd || 0) < cost) throw err(400, `Saldo tidak cukup (butuh ${fmtRp(cost)}, saldomu ${fmtRp(buyer.usd || 0)}).`);
      const buyerName = (await t.one('SELECT u.username AS n FROM users u JOIN citizens c ON c.user_id = u.id WHERE c.id = ?', [buyer.id]))?.n || 'Seorang pemain';
      await t.run('UPDATE citizens SET usd = usd - ? WHERE id = ?', [cost, buyer.id]);
      await t.run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [cost, co.owner_id]);
      const hold = await t.one('SELECT * FROM share_holdings WHERE company_id = ? AND citizen_id = ?', [companyId, buyer.id]);
      if (hold) await t.run('UPDATE share_holdings SET shares = shares + ? WHERE id = ?', [shares, hold.id]);
      else await t.run('INSERT INTO share_holdings (company_id, citizen_id, shares) VALUES (?,?,?) RETURNING id', [companyId, buyer.id, shares]);
      await notifyTx(t, co.owner_id, 'EKONOMI', 'Saham perusahaanmu dibeli',
        `${buyerName} membeli ${shares} lembar saham ${co.name} seharga ${fmtRp(cost)} (dana IPO masuk ke saldomu).`);
      return { cost, holding: (hold?.shares || 0) + shares };
    });
    res.json({ ok: true, companyId, shares, costRp: usdToRp(result.cost), holding: result.holding });
  }));

  // ---------- JUAL SAHAM (ORDER JUAL) ----------
  // Pemegang saham memasang order jual: N lembar @ harga/lembar pilihannya
  // (50–200% harga IPO). Lembar DIKUNCI dari holding saat order dibuat.
  app.post('/api/shares/:companyId/sell', authRequired, citizenRequired, r(async (req, res) => {
    const companyId = Number(req.params.companyId);
    const shares = Number(req.body?.shares);
    const priceRp = Number(req.body?.priceRp);
    if (!Number.isInteger(shares) || shares <= 0)
      return res.status(400).json({ error: 'Jumlah lembar harus bilangan bulat positif.' });
    if (!Number.isInteger(priceRp) || priceRp <= 0)
      return res.status(400).json({ error: 'Harga jual per lembar harus bilangan bulat Rupiah.' });
    const result = await tx(async (t) => {
      const listing = await t.one(forUpdate('SELECT * FROM company_shares WHERE company_id = ?'), [companyId]);
      if (!listing) throw err(404, 'Perusahaan ini belum go public.');
      const ipoRp = usdToRp(listing.price_usd);
      const minRp = Math.ceil(ipoRp * SHARE_SELL_PRICE_MIN_PCT / 100);
      const maxRp = Math.floor(ipoRp * SHARE_SELL_PRICE_MAX_PCT / 100);
      if (priceRp < minRp || priceRp > maxRp)
        throw err(400, `Harga jual harus ${SHARE_SELL_PRICE_MIN_PCT}–${SHARE_SELL_PRICE_MAX_PCT}% harga IPO (Rp${minRp.toLocaleString('id-ID')}–Rp${maxRp.toLocaleString('id-ID')} per lembar).`);
      const hold = await t.one(forUpdate('SELECT * FROM share_holdings WHERE company_id = ? AND citizen_id = ?'), [companyId, req.citizen.id]);
      if (!hold || Number(hold.shares) < shares)
        throw err(400, `Kamu hanya memegang ${hold?.shares || 0} lembar saham perusahaan ini.`);
      await t.run('UPDATE share_holdings SET shares = shares - ? WHERE id = ?', [shares, hold.id]);
      const ord = await t.run(
        'INSERT INTO share_orders (company_id, seller_id, shares, price_usd, status, created_at) VALUES (?,?,?,?,?,?) RETURNING id',
        [companyId, req.citizen.id, shares, rpToUsd(priceRp), 'open', Date.now()]);
      return { orderId: ord.id };
    });
    res.json({ ok: true, orderId: result.orderId, companyId, shares, priceRp });
  }));

  // ---------- BELI ORDER JUAL ----------
  // Beli order jual UTUH (tanpa partial fill): uang pembeli ke penjual,
  // lembar pindah ke pembeli.
  app.post('/api/shares/orders/:orderId/buy', authRequired, citizenRequired, r(async (req, res) => {
    const orderId = Number(req.params.orderId);
    const result = await tx(async (t) => {
      const ord = await t.one(forUpdate('SELECT * FROM share_orders WHERE id = ?'), [orderId]);
      if (!ord) throw err(404, 'Order jual tidak ditemukan.');
      if (ord.status !== 'open') throw err(400, 'Order jual ini sudah tidak terbuka.');
      if (ord.seller_id === req.citizen.id) throw err(400, 'Kamu tidak bisa membeli order jualmu sendiri — batalkan saja bila berubah pikiran.');
      const cost = Number(ord.shares) * Number(ord.price_usd);
      const buyer = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      if (Number(buyer.usd || 0) < cost) throw err(400, `Saldo tidak cukup (butuh ${fmtRp(cost)}, saldomu ${fmtRp(buyer.usd || 0)}).`);
      const buyerName = (await t.one('SELECT u.username AS n FROM users u JOIN citizens c ON c.user_id = u.id WHERE c.id = ?', [buyer.id]))?.n || 'Seorang pemain';
      const co = await t.one('SELECT name FROM companies WHERE id = ?', [ord.company_id]);
      await t.run('UPDATE citizens SET usd = usd - ? WHERE id = ?', [cost, buyer.id]);
      await t.run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [cost, ord.seller_id]);
      const hold = await t.one('SELECT * FROM share_holdings WHERE company_id = ? AND citizen_id = ?', [ord.company_id, buyer.id]);
      if (hold) await t.run('UPDATE share_holdings SET shares = shares + ? WHERE id = ?', [ord.shares, hold.id]);
      else await t.run('INSERT INTO share_holdings (company_id, citizen_id, shares) VALUES (?,?,?) RETURNING id', [ord.company_id, buyer.id, ord.shares]);
      await t.run("UPDATE share_orders SET status = 'filled', filled_at = ? WHERE id = ?", [Date.now(), ord.id]);
      await notifyTx(t, ord.seller_id, 'EKONOMI', 'Order jual sahammu laku',
        `${buyerName} membeli ${ord.shares} lembar saham ${co?.name || ''} darimu seharga ${fmtRp(cost)}.`);
      return { cost, companyId: ord.company_id, shares: ord.shares, companyName: co?.name || '' };
    });
    res.json({ ok: true, orderId, companyId: result.companyId, companyName: result.companyName, shares: result.shares, costRp: usdToRp(result.cost) });
  }));

  // ---------- BATAL ORDER JUAL ----------
  // Hanya penjual; lembar yang dikunci kembali ke holding.
  app.post('/api/shares/orders/:orderId/cancel', authRequired, citizenRequired, r(async (req, res) => {
    const orderId = Number(req.params.orderId);
    await tx(async (t) => {
      const ord = await t.one(forUpdate('SELECT * FROM share_orders WHERE id = ?'), [orderId]);
      if (!ord) throw err(404, 'Order jual tidak ditemukan.');
      if (ord.status !== 'open') throw err(400, 'Order jual ini sudah tidak terbuka.');
      if (ord.seller_id !== req.citizen.id) throw err(403, 'Hanya penjual yang bisa membatalkan order ini.');
      const hold = await t.one('SELECT * FROM share_holdings WHERE company_id = ? AND citizen_id = ?', [ord.company_id, req.citizen.id]);
      if (hold) await t.run('UPDATE share_holdings SET shares = shares + ? WHERE id = ?', [ord.shares, hold.id]);
      else await t.run('INSERT INTO share_holdings (company_id, citizen_id, shares) VALUES (?,?,?) RETURNING id', [ord.company_id, req.citizen.id, ord.shares]);
      await t.run("UPDATE share_orders SET status = 'cancelled' WHERE id = ?", [ord.id]);
    });
    res.json({ ok: true, orderId });
  }));

  // ---------- UBAH % DIVIDEN ----------
  // Pemilik mengatur porsi nilai produksi harian yang dibagikan (0–50%).
  app.patch('/api/shares/:companyId/dividend-pct', authRequired, citizenRequired, r(async (req, res) => {
    const companyId = Number(req.params.companyId);
    const pct = Number(req.body?.dividendPct);
    if (!Number.isInteger(pct) || pct < 0 || pct > SHARE_DIVIDEND_PCT_MAX)
      return res.status(400).json({ error: `Porsi dividen harus 0–${SHARE_DIVIDEND_PCT_MAX}%.` });
    const co = await one('SELECT * FROM companies WHERE id = ?', [companyId]);
    if (!co) return res.status(404).json({ error: 'Perusahaan tidak ditemukan.' });
    if (co.owner_id !== req.citizen.id) return res.status(403).json({ error: 'Hanya pemilik perusahaan yang bisa mengubah porsi dividen.' });
    const listing = await one('SELECT id FROM company_shares WHERE company_id = ?', [companyId]);
    if (!listing) return res.status(404).json({ error: 'Perusahaan ini belum go public.' });
    await run('UPDATE company_shares SET dividend_pct = ? WHERE company_id = ?', [pct, companyId]);
    res.json({ ok: true, companyId, dividendPct: pct });
  }));

  // ---------- RIWAYAT DIVIDEN SAYA ----------
  app.get('/api/shares/dividends', authRequired, citizenRequired, r(async (req, res) => {
    const rows = await sql(
      `SELECT d.*, COALESCE(co.name, 'Perusahaan (dihapus)') AS company_name
       FROM share_dividends d LEFT JOIN companies co ON co.id = d.company_id
       WHERE d.citizen_id = ? ORDER BY d.created_at DESC LIMIT 50`, [req.citizen.id]);
    res.json({
      dividends: rows.map((d) => ({
        companyId: d.company_id, companyName: d.company_name, day: d.day,
        perShareRp: usdToRp(d.per_share), shares: d.shares, amountRp: usdToRp(d.amount),
        productionValueRp: usdToRp(d.production_value), createdAt: d.created_at,
      })),
    });
  }));
}

// ---------- DIVIDEN HARIAN (dipanggil runDailyTick, SEKALI per hari dunia) ----------
// produced: Map companyId -> { units, commodity, level } — unit yang
// BENAR-BENAR diproduksi tick hari itu (dicatat di loop produksi tick.js).
//   Nilai produksi = units × harga acuan bertingkat produk (ref_usd × tingkat).
//   Pool dividen = floor(nilai × dividend_pct%) — default 30%.
//   Per lembar = pool ÷ total lembar terbit; SETIAP pemegang (termasuk
//   pemilik, yang memegang sisa lembar) menerima floor(per lembar × lembarnya).
//   Sisa pembulatan jatuh ke pemilik (tidak ada uang hilang/tercipta liar).
//   Syarat: perusahaan go public DAN ada >= 1 lembar di tangan publik DAN
//   pool > 0. Bila perusahaan tidak berproduksi hari itu (stok bahan habis),
//   TIDAK ada dividen — dividen berasal dari keuntungan nyata, bukan cetakan.
//   Satu transaksi per perusahaan; kegagalan satu perusahaan tidak
//   menghentikan perusahaan lain (try/catch per perusahaan + try/catch
//   pemanggil di tick.js).
export async function settleShareDividends(produced) {
  if (!produced || produced.size === 0) return { settled: 0, paid: 0 };
  const day = await getWorldDay();
  let settled = 0;
  let paid = 0;
  for (const [companyId, prod] of produced) {
    try {
      const listing = await one('SELECT * FROM company_shares WHERE company_id = ?', [companyId]);
      if (!listing) continue;
      const co = await one('SELECT * FROM companies WHERE id = ?', [companyId]);
      if (!co) continue;
      const com = await one('SELECT ref_usd FROM commodities WHERE name = ?', [prod.commodity]);
      if (!com) continue;
      const productionValue = Number(prod.units) * tieredRef(Number(com.ref_usd), Number(prod.level) || 1);
      const pool = Math.floor(productionValue * Number(listing.dividend_pct || 0) / 100 * 100) / 100;
      if (!(pool > 0)) continue;
      const totalShares = Number(listing.total_shares);
      const perShare = pool / totalShares;
      // Pemegang publik: holding + lembar yang dikunci di order jual terbuka
      // (tetap milik penjual). Pemilik memegang sisanya.
      const holdings = await sql('SELECT citizen_id, shares FROM share_holdings WHERE company_id = ? AND shares > 0', [companyId]);
      const openOrders = await sql("SELECT seller_id, shares FROM share_orders WHERE company_id = ? AND status = 'open'", [companyId]);
      const byCitizen = new Map();
      for (const h of holdings) byCitizen.set(h.citizen_id, (byCitizen.get(h.citizen_id) || 0) + Number(h.shares));
      for (const o of openOrders) byCitizen.set(o.seller_id, (byCitizen.get(o.seller_id) || 0) + Number(o.shares));
      const publicTotal = [...byCitizen.values()].reduce((a, b) => a + b, 0);
      if (publicTotal <= 0) continue;
      const ownerShares = totalShares - publicTotal;
      const payouts = [];
      let distributed = 0;
      for (const [citizenId, shares] of byCitizen) {
        const amount = Math.floor(perShare * shares * 100) / 100;
        if (amount > 0) { payouts.push({ citizenId, shares, amount }); distributed += amount; }
      }
      // Pemilik: bagiannya + sisa pembulatan.
      const ownerAmount = Math.round((pool - distributed) * 100) / 100;
      if (ownerShares > 0 && ownerAmount > 0) payouts.push({ citizenId: co.owner_id, shares: ownerShares, amount: ownerAmount });
      if (!payouts.length) continue;
      await tx(async (t) => {
        for (const p of payouts) {
          await t.run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [p.amount, p.citizenId]);
          await t.run(
            'INSERT INTO share_dividends (company_id, citizen_id, day, per_share, shares, amount, production_value, created_at) VALUES (?,?,?,?,?,?,?,?) RETURNING id',
            [companyId, p.citizenId, day, perShare, p.shares, p.amount, productionValue, Date.now()]);
        }
        for (const p of payouts) {
          const isOwner = p.citizenId === co.owner_id;
          await notifyTx(t, p.citizenId, 'EKONOMI', isOwner ? `Dividen ${co.name} (bagian pemilik)` : `Dividen saham ${co.name}`,
            `${isOwner ? 'Sebagai pemilik' : 'Sebagai pemegang saham'} kamu menerima dividen ${fmtRp(p.amount)} dari ${co.name} (hari dunia ${day}, ${p.shares} lembar × ${fmtRp(perShare)}).`);
        }
      });
      settled++;
      paid += payouts.reduce((a, p) => a + p.amount, 0);
    } catch (e) {
      console.error(`[dividen] perusahaan ${companyId} gagal:`, e.message);
    }
  }
  if (settled) console.log(`[dividen] ${settled} perusahaan, total ${fmtRp(paid)} (hari dunia ${day})`);
  return { settled, paid };
}

// ---------- TUTUP BURSA SAAT PERUSAHAAN DIHAPUS (dipakai api-core.js) ----------
// Beli kembali SEMUA saham publik seharga IPO dari saldo pemilik. Bila
// saldo pemilik tidak cukup -> throw 400 dan hapus perusahaan GAGAL
// (pemegang saham tidak boleh dirugikan). Dipanggil DI DALAM transaksi
// hapus perusahaan (t = tx api-core). Riwayat dividen dipertahankan.
export async function refundAndCloseListing(t, companyId, ownerId) {
  const listing = await t.one('SELECT * FROM company_shares WHERE company_id = ?', [companyId]);
  if (!listing) return { refunded: 0, holders: 0 };
  const price = Number(listing.price_usd);
  const holdings = await t.sql('SELECT citizen_id, shares FROM share_holdings WHERE company_id = ? AND shares > 0', [companyId]);
  const openOrders = await t.sql("SELECT seller_id, shares FROM share_orders WHERE company_id = ? AND status = 'open'", [companyId]);
  const byCitizen = new Map();
  for (const h of holdings) byCitizen.set(h.citizen_id, (byCitizen.get(h.citizen_id) || 0) + Number(h.shares));
  for (const o of openOrders) byCitizen.set(o.seller_id, (byCitizen.get(o.seller_id) || 0) + Number(o.shares));
  let totalRefund = 0;
  for (const shares of byCitizen.values()) totalRefund += shares * price;
  totalRefund = Math.round(totalRefund * 100) / 100;
  const co = await t.one('SELECT name FROM companies WHERE id = ?', [companyId]);
  if (totalRefund > 0) {
    const owner = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [ownerId]);
    if (Number(owner?.usd || 0) < totalRefund)
      throw err(400, `Perusahaan ini sudah go public dan saldo kamu (${fmtRp(owner?.usd || 0)}) tidak cukup untuk membeli kembali saham publik (${fmtRp(totalRefund)} seharga IPO). Isi saldo dulu atau biarkan perusahaan tetap jalan.`);
    await t.run('UPDATE citizens SET usd = usd - ? WHERE id = ?', [totalRefund, ownerId]);
    for (const [citizenId, shares] of byCitizen) {
      const amount = Math.round(shares * price * 100) / 100;
      await t.run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [amount, citizenId]);
      await notifyTx(t, citizenId, 'EKONOMI', `Saham ${co?.name || ''} dibeli kembali`,
        `Perusahaan ${co?.name || ''} ditutup — ${shares} lembar sahammu dibeli kembali seharga IPO (${fmtRp(amount)}).`);
    }
  }
  await t.run('DELETE FROM share_holdings WHERE company_id = ?', [companyId]);
  await t.run('DELETE FROM share_orders WHERE company_id = ?', [companyId]);
  await t.run('DELETE FROM company_shares WHERE company_id = ?', [companyId]);
  return { refunded: totalRefund, holders: byCitizen.size };
}
