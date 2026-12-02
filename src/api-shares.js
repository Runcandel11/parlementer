// Parlementer — bursa saham publik + dividen (v7.0.26, perintah pemilik 30 Nov 2026;
// diadaptasi ke model mata uang daerah v7.0.46 pada v7.0.68 — dibangun ulang dari
// master v7.0.65 via cherry-pick 52dafd9; cabang asli fork v7.0.18, semantik pra-46).
//
// UANG (v7.0.46 — citizens.usd = UNIT LOKAL mata uang daerah, BUKAN Rupiah/USD):
// denominasi internal harga saham / dividen / refund = ACUAN USD (seperti
// deposito, preseden v7.0.46). Konversi HANYA di batas transaksi, per pihak,
// via localToUsd / usdToLocal + homeCurrencyFor — tiap pemegang punya kurs
// domisili berbeda, jadi dividen/refund dikonversi per penerima, bukan sekali:
//   - IPO: pemilik mengetik harga/lembar dalam MATA UANG DAERAHNYA (priceLocal)
//     → disimpan price_usd = localToUsd(priceLocal, kurs pemilik). Batas
//     Rp1.000–Rp10.000.000 dicek sebagai NILAI ACUAN (priceUsd × 18300).
//   - BELI (IPO / order): pembeli membayar usdToLocal(costUsd, kurs pembeli)
//     dari saldo lokalnya; penjual/pemilik menerima usdToLocal(costUsd, kursnya).
//   - ORDER JUAL: penjual mengetik harga lokal → price_usd = localToUsd(...);
//     band 50–200% harga BERJALAN (v7.0.72; dulu harga IPO) dicek dalam acuan USD.
//   - DIVIDEN: pool + per lembar dalam acuan USD; tiap penerima dikredit
//     usdToLocal(jumlahUsd, kurs domisili penerima). Riwayat menyimpan jumlah
//     acuan USD; API mengonversi ke lokal pemanggil saat dibaca.
//   - BUYBACK (hapus perusahaan): total refund acuan USD dicek terhadap saldo
//     pemilik dalam LOKAL pemilik (usdToLocal(totalUsd, kurs pemilik)); tiap
//     pemegang dibayar usdToLocal(refundUsd, kurs pemegang).
// Tampil ke pemain SELALU dalam mata uang daerah (field *Local + fmtLocalMoney),
// bukan fmtRp. Harga IPO (price_usd) TIDAK PERNAH berubah — satu sumber
// kebenaran untuk refund hapus perusahaan (buyback seharga IPO); HARGA
// BERJALAN (current_price_usd, v7.0.72) naik-turun tiap hari dunia dari
// produksi + tekanan beli/jual + tren Bursa (maks ±10%/hari), dan band harga
// jual 50–200% kini mengacu harga BERJALAN, bukan IPO.
//   IPO_MIN_LEVEL = 2 — perusahaan harus sudah "jalan" (naik tingkat butuh
//     50 emas + bahan), bukan perusahaan T1 yang baru didirikan.
//   MAX_PUBLIC_PCT = 49 — pemilik tetap pegang kendali (mayoritas 51%+).
//   TOTAL_MIN/MAX = 100–10.000 lembar; harga Rp1.000–Rp10.000.000/lembar (acuan).
//   DEFAULT_DIVIDEND_PCT = 30 — pemilik boleh ubah 0–50% (PATCH).
//   SELL_PRICE_MIN/MAX_PCT = 50–200% dari harga BERJALAN (v7.0.72; dulu
//     harga IPO) — order jual di luar band ini ditolak (anti harga absurd).
//   Dividen dibayar tiap tick harian dunia dari NILAI PRODUKSI hari itu
//     (unit yang benar-benar diproduksi × harga acuan bertingkat); bila
//     perusahaan tidak berproduksi (stok habis) tidak ada dividen.
import { authRequired, citizenRequired, fmtLocalMoney, homeCurrencyFor, RP_PER_USD } from './util.js';
import { SHARE_IPO_MIN_LEVEL, SHARE_MAX_PUBLIC_PCT, SHARE_TOTAL_MIN, SHARE_TOTAL_MAX, SHARE_PRICE_RP_MIN, SHARE_PRICE_RP_MAX, SHARE_DEFAULT_DIVIDEND_PCT, SHARE_DIVIDEND_PCT_MAX, SHARE_SELL_PRICE_MIN_PCT, SHARE_SELL_PRICE_MAX_PCT, SHARE_PRICE_MAX_DAILY_MOVE_PCT, SHARE_PRICE_PROD_UP_PCT, SHARE_PRICE_PROD_DOWN_PCT, SHARE_PRICE_PRESSURE_MAX_PCT, SHARE_PRICE_TREND_MAX_PCT, SHARE_PRICE_FILL_NUDGE_MAX_PCT, SHARE_PRICE_FILL_NUDGE_SCALE_PCT, tieredRef, usdToLocal, localToUsd } from './game.js';
import { sql, one, tx, forUpdate, getWorldDay } from './db.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;
const floor2 = (n) => Math.floor((Number(n) || 0) * 100) / 100;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// Harga BERJALAN (v7.0.72): price_usd = harga IPO (TETAP — referensi +
// buyback hapus perusahaan); current_price_usd = harga pasar saat ini
// (awal = IPO, bergerak tiap hari dunia + sedikit saat pembelian laku).
//   - day_open_usd + price_day = harga buka hari dunia ini (penjaga
//     circuit breaker ±10%/hari).
//   - buys_today = lembar yang dibeli hari dunia ini (IPO + order laku),
//     direset tiap tick; sinyal tekanan beli.
//   - Rumus gerak harian (recalcSharePrices): produksi (+2% / −1,5%) +
//     tekanan beli/jual (imbalance × 4%) + tren Bursa (× 1,5%), dijepit ±10%.
//   - Nudge saat pembelian laku: min(1%, lembar ÷ jatah publik × 5%),
//     dijepit cap harian — di DALAM transaksi beli yang sama (baris
//     company_shares sudah terkunci forUpdate, aman dari race).
async function ensurePriceDay(t, listing, day) {
  if (Number(listing.price_day || 0) !== day || !(Number(listing.day_open_usd) > 0)) {
    const open = Number(listing.current_price_usd) || Number(listing.price_usd);
    await t.run('UPDATE company_shares SET day_open_usd = ?, price_day = ? WHERE company_id = ?', [open, day, listing.company_id]);
    listing.day_open_usd = open;
    listing.price_day = day;
  }
  return listing;
}
async function nudgePriceOnFill(t, listing, shares) {
  const day = await getWorldDay(t);
  await ensurePriceDay(t, listing, day);
  const float = Math.max(1, maxPublicShares(listing.total_shares));
  const pct = Math.min(SHARE_PRICE_FILL_NUDGE_MAX_PCT, (Number(shares) / float) * SHARE_PRICE_FILL_NUDGE_SCALE_PCT) / 100;
  if (!(pct > 0)) return Number(listing.current_price_usd) || Number(listing.price_usd);
  const open = Number(listing.day_open_usd) || Number(listing.price_usd);
  const cur = Number(listing.current_price_usd) || Number(listing.price_usd);
  const cap = SHARE_PRICE_MAX_DAILY_MOVE_PCT / 100;
  const next = round4(clamp(cur * (1 + pct), open * (1 - cap), open * (1 + cap)));
  const safe = Math.max(0.0001, next);
  if (safe !== cur) await t.run('UPDATE company_shares SET current_price_usd = ? WHERE company_id = ?', [safe, listing.company_id]);
  return safe;
}
// Harga berjalan vs IPO / vs buka hari (persen, 2 desimal) — untuk tampil.
function priceMoves(ipoUsd, currentUsd, openUsd) {
  const ipo = Number(ipoUsd) || 0;
  const cur = Number(currentUsd) || ipo;
  const open = Number(openUsd) || cur;
  return {
    changeVsIpoPct: ipo > 0 ? round2(((cur - ipo) / ipo) * 100) : 0,
    dayChangePct: open > 0 ? round2(((cur - open) / open) * 100) : 0,
  };
}

// Batas publik: 49% dari total lembar (dibulatkan ke bawah).
function maxPublicShares(totalShares) {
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

// Harga acuan (Rupiah) dari harga acuan USD — dipakai HANYA untuk validasi
// batas IPO (Rp1.000–Rp10.000.000 sebagai nilai acuan), bukan untuk tampil.
const usdToRpRef = (usd) => Math.round((Number(usd) || 0) * RP_PER_USD);

export function registerShares(app) {
  // GET /api/shares — bursa: listing publik + saham saya + order saya +
  // perusahaanku + batas. Semua jumlah uang dalam MATA UANG DAERAH pemanggil
  // (field *Local); nilai internal tetap acuan USD.
  app.get('/api/shares', authRequired, citizenRequired, async (req, res) => {
    try {
    const me = req.citizen;
    const myCur = await homeCurrencyFor({ one }, me);
    const listings = await sql(`
      SELECT cs.*, c.name AS company_name, c.type AS company_type, c.level AS company_level,
        u.username AS owner_name, c.owner_id
      FROM company_shares cs
      JOIN companies c ON c.id = cs.company_id
      JOIN citizens co ON co.id = c.owner_id
      JOIN users u ON u.id = co.user_id
      ORDER BY cs.created_at DESC`);
    const out = [];
    for (const l of listings) {
      const soldPublic = await publicShares({ one }, l.company_id, l.owner_id);
      const orders = await sql(`SELECT o.*, u.username AS seller_name FROM share_orders o
        JOIN citizens sc ON sc.id = o.seller_id JOIN users u ON u.id = sc.user_id
        WHERE o.company_id = ? AND o.status = 'open' ORDER BY o.price_usd ASC, o.created_at ASC`, [l.company_id]);
      const holders = await one('SELECT COUNT(*) AS n FROM share_holdings WHERE company_id = ? AND shares > 0', [l.company_id]);
      const curUsd = Number(l.current_price_usd) || Number(l.price_usd);
      const moves = priceMoves(l.price_usd, curUsd, l.day_open_usd);
      const bandMinUsd = (curUsd * SHARE_SELL_PRICE_MIN_PCT) / 100;
      const bandMaxUsd = (curUsd * SHARE_SELL_PRICE_MAX_PCT) / 100;
      out.push({
        companyId: l.company_id,
        companyName: l.company_name,
        companyType: l.company_type,
        companyLevel: l.company_level,
        ownerName: l.owner_name,
        ownerId: l.owner_id,
        totalShares: l.total_shares,
        priceUsd: l.price_usd,
        priceLocal: usdToLocal(l.price_usd, myCur.rate),
        // Harga BERJALAN (v7.0.72): priceUsd/priceLocal di atas tetap IPO.
        currentPriceUsd: curUsd,
        currentPriceLocal: usdToLocal(curUsd, myCur.rate),
        changeVsIpoPct: moves.changeVsIpoPct,
        dayChangePct: moves.dayChangePct,
        sellBandMinUsd: round4(bandMinUsd),
        sellBandMaxUsd: round4(bandMaxUsd),
        sellBandMinLocal: usdToLocal(bandMinUsd, myCur.rate),
        sellBandMaxLocal: usdToLocal(bandMaxUsd, myCur.rate),
        dividendPct: l.dividend_pct,
        maxPublic: maxPublicShares(l.total_shares),
        soldPublic,
        available: Math.max(0, maxPublicShares(l.total_shares) - soldPublic),
        holders: Number(holders?.n || 0),
        orders: orders.map((o) => ({ id: o.id, sellerId: o.seller_id, sellerName: o.seller_name, shares: o.shares, priceUsd: o.price_usd, priceLocal: usdToLocal(o.price_usd, myCur.rate), createdAt: o.created_at })),
      });
    }
    const holdings = await sql(`SELECT h.*, c.name AS company_name, cs.price_usd, cs.current_price_usd, cs.day_open_usd, cs.dividend_pct
      FROM share_holdings h JOIN companies c ON c.id = h.company_id
      JOIN company_shares cs ON cs.company_id = h.company_id
      WHERE h.citizen_id = ? AND h.shares > 0 ORDER BY h.company_id`, [me.id]);
    const myOrders = await sql(`SELECT o.*, c.name AS company_name FROM share_orders o
      JOIN companies c ON c.id = o.company_id WHERE o.seller_id = ? AND o.status = 'open' ORDER BY o.created_at DESC`, [me.id]);
    const myCompanies = await sql(`SELECT c.id, c.name, c.type, c.level, cs.total_shares, cs.price_usd, cs.current_price_usd, cs.day_open_usd, cs.dividend_pct,
        (SELECT COALESCE(SUM(shares),0) FROM share_holdings WHERE company_id = c.id)
        + (SELECT COALESCE(SUM(shares),0) FROM share_orders WHERE company_id = c.id AND status = 'open') AS sold_public
      FROM companies c LEFT JOIN company_shares cs ON cs.company_id = c.id
      WHERE c.owner_id = ? ORDER BY c.id`, [me.id]);
    const divTotal = await one('SELECT COALESCE(SUM(amount),0) AS s FROM share_dividends WHERE citizen_id = ?', [me.id]);
    res.json({
      ok: true,
      currencyCode: myCur.code,
      listings: out,
      holdings: holdings.map((h) => {
        const curUsd = Number(h.current_price_usd) || Number(h.price_usd);
        const moves = priceMoves(h.price_usd, curUsd, h.day_open_usd);
        return { companyId: h.company_id, companyName: h.company_name, shares: h.shares, priceUsd: h.price_usd, priceLocal: usdToLocal(h.price_usd, myCur.rate), currentPriceUsd: curUsd, currentPriceLocal: usdToLocal(curUsd, myCur.rate), changeVsIpoPct: moves.changeVsIpoPct, dayChangePct: moves.dayChangePct, valueUsd: round2(h.shares * curUsd), valueLocal: usdToLocal(h.shares * curUsd, myCur.rate), dividendPct: h.dividend_pct };
      }),
      myOrders: myOrders.map((o) => ({ id: o.id, companyId: o.company_id, companyName: o.company_name, shares: o.shares, priceUsd: o.price_usd, priceLocal: usdToLocal(o.price_usd, myCur.rate), createdAt: o.created_at })),
      myCompanies: myCompanies.map((c) => {
        const curUsd = c.price_usd ? (Number(c.current_price_usd) || Number(c.price_usd)) : null;
        const moves = c.price_usd ? priceMoves(c.price_usd, curUsd, c.day_open_usd) : { changeVsIpoPct: 0, dayChangePct: 0 };
        return {
          id: c.id, name: c.name, type: c.type, level: c.level,
          isPublic: !!c.total_shares, totalShares: c.total_shares, priceUsd: c.price_usd,
          priceLocal: c.price_usd ? usdToLocal(c.price_usd, myCur.rate) : null,
          currentPriceUsd: curUsd,
          currentPriceLocal: curUsd ? usdToLocal(curUsd, myCur.rate) : null,
          changeVsIpoPct: moves.changeVsIpoPct,
          dayChangePct: moves.dayChangePct,
          dividendPct: c.dividend_pct, soldPublic: Number(c.sold_public || 0),
        };
      }),
      myDividendTotal: Number(divTotal?.s || 0),
      myDividendTotalLocal: usdToLocal(Number(divTotal?.s || 0), myCur.rate),
      limits: {
        ipoMinLevel: SHARE_IPO_MIN_LEVEL, maxPublicPct: SHARE_MAX_PUBLIC_PCT,
        totalMin: SHARE_TOTAL_MIN, totalMax: SHARE_TOTAL_MAX,
        // Batas harga sebagai nilai acuan Rupiah (tidak berubah sejak v7.0.26).
        priceRpMin: SHARE_PRICE_RP_MIN, priceRpMax: SHARE_PRICE_RP_MAX,
        // ...dan padanannya dalam mata uang daerah pemanggil (untuk form IPO).
        priceLocalMin: usdToLocal(SHARE_PRICE_RP_MIN / RP_PER_USD, myCur.rate),
        priceLocalMax: usdToLocal(SHARE_PRICE_RP_MAX / RP_PER_USD, myCur.rate),
        defaultDividendPct: SHARE_DEFAULT_DIVIDEND_PCT, dividendPctMax: SHARE_DIVIDEND_PCT_MAX,
        sellPriceMinPct: SHARE_SELL_PRICE_MIN_PCT, sellPriceMaxPct: SHARE_SELL_PRICE_MAX_PCT,
        // Harga berjalan (v7.0.72): band jual mengacu harga berjalan; gerak
        // harian maks ±10% (circuit breaker).
        maxDailyMovePct: SHARE_PRICE_MAX_DAILY_MOVE_PCT,
      },
    });
    } catch (e) {
      console.error('[saham] GET /api/shares gagal:', e.message);
      res.status(500).json({ error: 'Gagal memuat bursa.' });
    }
  });

  // GET /api/shares/dividends — 50 riwayat dividen terakhir milik saya.
  // amount/perShare/productionValue = acuan USD (audit); *Local = mata uang
  // daerah pemanggil saat dibaca.
  app.get('/api/shares/dividends', authRequired, citizenRequired, async (req, res) => {
    try {
    const me = req.citizen;
    const myCur = await homeCurrencyFor({ one }, me);
    const rows = await sql(`SELECT d.*, COALESCE(c.name, '(dihapus)') AS company_name
      FROM share_dividends d LEFT JOIN companies c ON c.id = d.company_id
      WHERE d.citizen_id = ? ORDER BY d.created_at DESC LIMIT 50`, [me.id]);
    res.json({
      ok: true,
      currencyCode: myCur.code,
      dividends: rows.map((d) => ({
        companyId: d.company_id, companyName: d.company_name, day: d.day,
        shares: d.shares,
        perShare: d.per_share, perShareLocal: usdToLocal(d.per_share, myCur.rate),
        amount: d.amount, amountLocal: usdToLocal(d.amount, myCur.rate),
        productionValue: d.production_value, productionValueLocal: usdToLocal(d.production_value, myCur.rate),
        createdAt: d.created_at,
      })),
    });
    } catch (e) {
      console.error('[saham] GET /api/shares/dividends gagal:', e.message);
      res.status(500).json({ error: 'Gagal memuat riwayat dividen.' });
    }
  });

  // POST /api/shares/:companyId/ipo — pemilik go public. Harga diinput dalam
  // MATA UANG DAERAH pemilik (priceLocal) → price_usd = localToUsd(...).
  app.post('/api/shares/:companyId/ipo', authRequired, citizenRequired, async (req, res) => {
    const me = req.citizen;
    const companyId = Number(req.params.companyId);
    const { totalShares, priceLocal, dividendPct } = req.body || {};
    const total = Number(totalShares);
    if (!Number.isInteger(total) || total < SHARE_TOTAL_MIN || total > SHARE_TOTAL_MAX) {
      return res.status(400).json({ error: `Total saham harus ${SHARE_TOTAL_MIN}–${SHARE_TOTAL_MAX} lembar.` });
    }
    const priceL = Number(priceLocal);
    if (!Number.isFinite(priceL) || priceL <= 0) {
      return res.status(400).json({ error: 'Harga per lembar harus diisi (dalam mata uang daerahmu).' });
    }
    const pct = dividendPct === undefined ? SHARE_DEFAULT_DIVIDEND_PCT : Number(dividendPct);
    if (!Number.isInteger(pct) || pct < 0 || pct > SHARE_DIVIDEND_PCT_MAX) {
      return res.status(400).json({ error: `% dividen harus 0–${SHARE_DIVIDEND_PCT_MAX}.` });
    }
    const myCur = await homeCurrencyFor({ one }, me);
    const priceUsd = localToUsd(priceL, myCur.rate);
    if (!(priceUsd > 0)) return res.status(400).json({ error: 'Harga per lembar tidak valid.' });
    const priceRpRef = usdToRpRef(priceUsd);
    if (priceRpRef < SHARE_PRICE_RP_MIN || priceRpRef > SHARE_PRICE_RP_MAX) {
      return res.status(400).json({ error: `Harga per lembar harus setara Rp${SHARE_PRICE_RP_MIN.toLocaleString('id-ID')}–Rp${SHARE_PRICE_RP_MAX.toLocaleString('id-ID')} (kamu mengisi ${fmtLocalMoney(priceL, myCur.code)} ≈ Rp${priceRpRef.toLocaleString('id-ID')}).` });
    }
    try {
      const result = await tx(async (t) => {
        const co = await t.one('SELECT * FROM companies WHERE id = ?', [companyId]);
        if (!co) throw Object.assign(new Error('Perusahaan tidak ditemukan.'), { status: 404 });
        if (co.owner_id !== me.id) throw Object.assign(new Error('Hanya pemilik perusahaan yang bisa go public.'), { status: 403 });
        if (Number(co.level) < SHARE_IPO_MIN_LEVEL) throw Object.assign(new Error(`Perusahaan harus tingkat ${SHARE_IPO_MIN_LEVEL}+ untuk go public.`), { status: 400 });
        const existing = await t.one('SELECT id FROM company_shares WHERE company_id = ?', [companyId]);
        if (existing) throw Object.assign(new Error('Perusahaan ini sudah go public.'), { status: 400 });
        const dayNow = await getWorldDay(t);
        await t.run('INSERT INTO company_shares (company_id, total_shares, price_usd, dividend_pct, current_price_usd, day_open_usd, price_day, buys_today, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
          [companyId, total, priceUsd, pct, priceUsd, priceUsd, dayNow, 0, Date.now()]);
        return { maxPublic: Math.floor((total * SHARE_MAX_PUBLIC_PCT) / 100) };
      });
      res.json({ ok: true, companyId, totalShares: total, maxPublic: result.maxPublic, priceUsd, priceLocal: priceL, currencyCode: myCur.code });
    } catch (e) {
      res.status(e.status || 400).json({ error: e.message });
    }
  });

  // POST /api/shares/:companyId/buy — beli saham dari jatah publik (IPO).
  // Pembeli membayar dalam lokalnya; pemilik menerima dalam lokalnya.
  // Harga beli = harga BERJALAN saat ini (v7.0.72; dulu harga IPO) — harga
  // IPO hanya referensi awal. Pembelian menaikkan harga sedikit (nudge,
  // maks +1%) + dicatat di buys_today untuk gerak harian di tick.
  app.post('/api/shares/:companyId/buy', authRequired, citizenRequired, async (req, res) => {
    const me = req.citizen;
    const companyId = Number(req.params.companyId);
    const shares = Number(req.body?.shares);
    if (!Number.isInteger(shares) || shares <= 0) return res.status(400).json({ error: 'Jumlah lembar harus bilangan bulat > 0.' });
    try {
      const result = await tx(async (t) => {
        const listing = await t.one(forUpdate('SELECT cs.*, c.owner_id, c.name AS company_name FROM company_shares cs JOIN companies c ON c.id = cs.company_id WHERE cs.company_id = ?'), [companyId]);
        if (!listing) throw Object.assign(new Error('Perusahaan ini belum go public.'), { status: 404 });
        if (listing.owner_id === me.id) throw Object.assign(new Error('Pemilik tidak bisa membeli saham perusahaannya sendiri.'), { status: 403 });
        const soldPublic = await publicShares(t, companyId, listing.owner_id);
        const maxPublic = maxPublicShares(listing.total_shares);
        if (soldPublic + shares > maxPublic) throw Object.assign(new Error(`Jatah publik tersisa ${maxPublic - soldPublic} lembar.`), { status: 400 });
        const tradeUsd = Number(listing.current_price_usd) || Number(listing.price_usd);
        const costUsd = round2(shares * tradeUsd);
        const buyerCur = await homeCurrencyFor(t, me);
        const costLocal = usdToLocal(costUsd, buyerCur.rate);
        const buyer = await t.one(forUpdate('SELECT usd FROM citizens WHERE id = ?'), [me.id]);
        if ((Number(buyer?.usd) || 0) < costLocal - 1e-9) throw Object.assign(new Error(`Saldo tidak cukup: butuh ${fmtLocalMoney(costLocal, buyerCur.code)} untuk ${shares} lembar.`), { status: 400 });
        const ownerCur = await homeCurrencyFor(t, { home_region_id: (await t.one('SELECT home_region_id FROM citizens WHERE id = ?', [listing.owner_id]))?.home_region_id });
        const ownerGainLocal = usdToLocal(costUsd, ownerCur.rate);
        const updBuyer = await t.run('UPDATE citizens SET usd = usd - ? WHERE id = ? AND usd >= ?', [costLocal, me.id, costLocal]);
        if (!updBuyer.changes) throw Object.assign(new Error('Saldo tidak cukup.'), { status: 400 });
        await t.run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [ownerGainLocal, listing.owner_id]);
        await t.run(`INSERT INTO share_holdings (company_id, citizen_id, shares) VALUES (?,?,?)
          ON CONFLICT (company_id, citizen_id) DO UPDATE SET shares = shares + ?`, [companyId, me.id, shares, shares]);
        await t.run('UPDATE company_shares SET buys_today = buys_today + ? WHERE company_id = ?', [shares, companyId]);
        const newPriceUsd = await nudgePriceOnFill(t, listing, shares);
        const buyerName = (await t.one('SELECT u.username AS n FROM users u JOIN citizens c ON c.user_id = u.id WHERE c.id = ?', [me.id]))?.n || 'Seorang pemain';
        await notifyTx(t, listing.owner_id, 'EKONOMI', 'Saham perusahaanmu dibeli',
          `${buyerName} membeli ${shares} lembar saham ${listing.company_name} seharga ${fmtLocalMoney(ownerGainLocal, ownerCur.code)} (dana IPO masuk ke saldomu).`);
        const holding = await t.one('SELECT shares FROM share_holdings WHERE company_id = ? AND citizen_id = ?', [companyId, me.id]);
        return { holding: Number(holding?.shares || 0), costUsd, costLocal, currencyCode: buyerCur.code, priceUsd: tradeUsd, currentPriceUsd: newPriceUsd };
      });
      res.json({ ok: true, companyId, shares, ...result });
    } catch (e) {
      res.status(e.status || 400).json({ error: e.message });
    }
  });

  // POST /api/shares/:companyId/sell — pasang order jual. Harga diinput dalam
  // mata uang daerah penjual → band 50–200% harga BERJALAN (v7.0.72; dulu
  // harga IPO) dicek dalam acuan USD.
  app.post('/api/shares/:companyId/sell', authRequired, citizenRequired, async (req, res) => {
    const me = req.citizen;
    const companyId = Number(req.params.companyId);
    const shares = Number(req.body?.shares);
    const priceL = Number(req.body?.priceLocal);
    if (!Number.isInteger(shares) || shares <= 0) return res.status(400).json({ error: 'Jumlah lembar harus bilangan bulat > 0.' });
    if (!Number.isFinite(priceL) || priceL <= 0) return res.status(400).json({ error: 'Harga jual harus diisi (dalam mata uang daerahmu).' });
    try {
      const result = await tx(async (t) => {
        const listing = await t.one(forUpdate('SELECT * FROM company_shares WHERE company_id = ?'), [companyId]);
        if (!listing) throw Object.assign(new Error('Perusahaan ini belum go public.'), { status: 404 });
        const myCur = await homeCurrencyFor(t, me);
        const priceUsd = localToUsd(priceL, myCur.rate);
        const baseUsd = Number(listing.current_price_usd) || Number(listing.price_usd);
        const minUsd = (baseUsd * SHARE_SELL_PRICE_MIN_PCT) / 100;
        const maxUsd = (baseUsd * SHARE_SELL_PRICE_MAX_PCT) / 100;
        if (priceUsd < minUsd - 1e-9 || priceUsd > maxUsd + 1e-9) {
          throw Object.assign(new Error(`Harga jual harus ${SHARE_SELL_PRICE_MIN_PCT}–${SHARE_SELL_PRICE_MAX_PCT}% harga berjalan (${fmtLocalMoney(usdToLocal(minUsd, myCur.rate), myCur.code)}–${fmtLocalMoney(usdToLocal(maxUsd, myCur.rate), myCur.code)} per lembar; harga IPO ${fmtLocalMoney(usdToLocal(Number(listing.price_usd), myCur.rate), myCur.code)}).`), { status: 400 });
        }
        const holding = await t.one(forUpdate('SELECT shares FROM share_holdings WHERE company_id = ? AND citizen_id = ?'), [companyId, me.id]);
        if ((Number(holding?.shares) || 0) < shares) throw Object.assign(new Error('Lembar yang kamu pegang tidak cukup.'), { status: 400 });
        await t.run('UPDATE share_holdings SET shares = shares - ? WHERE company_id = ? AND citizen_id = ?', [shares, companyId, me.id]);
        const ins = await t.run('INSERT INTO share_orders (company_id, seller_id, shares, price_usd, status, created_at, filled_at) VALUES (?,?,?,?,?,?,?) RETURNING id',
          [companyId, me.id, shares, priceUsd, 'open', Date.now(), 0]);
        return { orderId: ins.id, priceUsd, priceLocal: priceL, currencyCode: myCur.code };
      });
      res.json({ ok: true, companyId, shares, ...result });
    } catch (e) {
      res.status(e.status || 400).json({ error: e.message });
    }
  });

  // POST /api/shares/orders/:orderId/buy — beli order jual (utuh).
  // Pembeli membayar dalam lokalnya; penjual menerima dalam lokalnya.
  app.post('/api/shares/orders/:orderId/buy', authRequired, citizenRequired, async (req, res) => {
    const me = req.citizen;
    const orderId = Number(req.params.orderId);
    try {
      const result = await tx(async (t) => {
        const order = await t.one(forUpdate('SELECT * FROM share_orders WHERE id = ?'), [orderId]);
        if (!order) throw Object.assign(new Error('Order tidak ditemukan.'), { status: 404 });
        if (order.status !== 'open') throw Object.assign(new Error('Order sudah tidak tersedia.'), { status: 400 });
        if (order.seller_id === me.id) throw Object.assign(new Error('Tidak bisa membeli order jualanmu sendiri.'), { status: 403 });
        const costUsd = round2(order.shares * order.price_usd);
        const buyerCur = await homeCurrencyFor(t, me);
        const costLocal = usdToLocal(costUsd, buyerCur.rate);
        const buyer = await t.one(forUpdate('SELECT usd FROM citizens WHERE id = ?'), [me.id]);
        if ((Number(buyer?.usd) || 0) < costLocal - 1e-9) throw Object.assign(new Error(`Saldo tidak cukup: butuh ${fmtLocalMoney(costLocal, buyerCur.code)} untuk ${order.shares} lembar.`), { status: 400 });
        const sellerCur = await homeCurrencyFor(t, { home_region_id: (await t.one('SELECT home_region_id FROM citizens WHERE id = ?', [order.seller_id]))?.home_region_id });
        const sellerGainLocal = usdToLocal(costUsd, sellerCur.rate);
        const updBuyer = await t.run('UPDATE citizens SET usd = usd - ? WHERE id = ? AND usd >= ?', [costLocal, me.id, costLocal]);
        if (!updBuyer.changes) throw Object.assign(new Error('Saldo tidak cukup.'), { status: 400 });
        await t.run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [sellerGainLocal, order.seller_id]);
        await t.run("UPDATE share_orders SET status = 'filled', filled_at = ? WHERE id = ? AND status = 'open'", [Date.now(), orderId]);
        await t.run(`INSERT INTO share_holdings (company_id, citizen_id, shares) VALUES (?,?,?)
          ON CONFLICT (company_id, citizen_id) DO UPDATE SET shares = shares + ?`, [order.company_id, me.id, order.shares, order.shares]);
        // Harga berjalan (v7.0.72): order laku = pembelian — catat di
        // buys_today + dorong harga sedikit (dalam transaksi yang sama).
        const fillListing = await t.one(forUpdate('SELECT * FROM company_shares WHERE company_id = ?'), [order.company_id]);
        if (fillListing) {
          await t.run('UPDATE company_shares SET buys_today = buys_today + ? WHERE company_id = ?', [order.shares, order.company_id]);
          await nudgePriceOnFill(t, fillListing, order.shares);
        }
        const buyerName = (await t.one('SELECT u.username AS n FROM users u JOIN citizens c ON c.user_id = u.id WHERE c.id = ?', [me.id]))?.n || 'Seorang pemain';
        const coName = (await t.one('SELECT name FROM companies WHERE id = ?', [order.company_id]))?.name || '';
        await notifyTx(t, order.seller_id, 'EKONOMI', 'Order jual sahammu laku',
          `${buyerName} membeli ${order.shares} lembar saham ${coName} darimu seharga ${fmtLocalMoney(sellerGainLocal, sellerCur.code)}.`);
        return { shares: order.shares, costUsd, costLocal, currencyCode: buyerCur.code };
      });
      res.json({ ok: true, orderId, ...result });
    } catch (e) {
      res.status(e.status || 400).json({ error: e.message });
    }
  });

  // POST /api/shares/orders/:orderId/cancel — batalkan order jual sendiri.
  app.post('/api/shares/orders/:orderId/cancel', authRequired, citizenRequired, async (req, res) => {
    const me = req.citizen;
    const orderId = Number(req.params.orderId);
    try {
      await tx(async (t) => {
        const order = await t.one(forUpdate('SELECT * FROM share_orders WHERE id = ?'), [orderId]);
        if (!order) throw Object.assign(new Error('Order tidak ditemukan.'), { status: 404 });
        if (order.seller_id !== me.id) throw Object.assign(new Error('Hanya penjual yang bisa membatalkan order ini.'), { status: 403 });
        if (order.status !== 'open') throw Object.assign(new Error('Order sudah tidak terbuka.'), { status: 400 });
        await t.run("UPDATE share_orders SET status = 'cancelled' WHERE id = ?", [orderId]);
        await t.run(`INSERT INTO share_holdings (company_id, citizen_id, shares) VALUES (?,?,?)
          ON CONFLICT (company_id, citizen_id) DO UPDATE SET shares = shares + ?`, [order.company_id, me.id, order.shares, order.shares]);
      });
      res.json({ ok: true, orderId });
    } catch (e) {
      res.status(e.status || 400).json({ error: e.message });
    }
  });

  // PATCH /api/shares/:companyId/dividend-pct — pemilik ubah % dividen (0–50).
  app.patch('/api/shares/:companyId/dividend-pct', authRequired, citizenRequired, async (req, res) => {
    const me = req.citizen;
    const companyId = Number(req.params.companyId);
    const pct = Number(req.body?.dividendPct);
    if (!Number.isInteger(pct) || pct < 0 || pct > SHARE_DIVIDEND_PCT_MAX) {
      return res.status(400).json({ error: `% dividen harus 0–${SHARE_DIVIDEND_PCT_MAX}.` });
    }
    try {
      await tx(async (t) => {
        const listing = await t.one('SELECT cs.*, c.owner_id FROM company_shares cs JOIN companies c ON c.id = cs.company_id WHERE cs.company_id = ?', [companyId]);
        if (!listing) throw Object.assign(new Error('Perusahaan ini belum go public.'), { status: 404 });
        if (listing.owner_id !== me.id) throw Object.assign(new Error('Hanya pemilik yang bisa mengubah % dividen.'), { status: 403 });
        await t.run('UPDATE company_shares SET dividend_pct = ? WHERE company_id = ?', [pct, companyId]);
      });
      res.json({ ok: true, companyId, dividendPct: pct });
    } catch (e) {
      res.status(e.status || 400).json({ error: e.message });
    }
  });
}

// Harga berjalan harian (v7.0.72, dipanggil runDailyTick SEKALI per hari
// dunia, try/catch di pemanggil). WAJIB dipanggil SESUDAH day+1 di tick
// (bukan di seksi 2) — memakai getWorldDay() untuk menggulirkan day_open;
// bila dipanggil sebelum increment, day masih hari lama dan day_open tidak
// pernah bergulir. produced = Map companyId → { units, ... }
// yang sama dengan settleShareDividends (hanya perusahaan yang benar-benar
// berproduksi hari itu ada di map).
//   gerak% per perusahaan = produksi (+2% bila berproduksi, −1,5% bila tidak)
//     + tekanan beli/jual (imbalance × 4%; imbalance = (beli hari ini −
//       jual terbuka) ÷ jatah publik, dijepit ±1)
//     + tren Bursa (imbalance pasar keseluruhan × 1,5%)
//   lalu dijepit circuit breaker ±10% per hari dunia vs harga buka hari itu.
//   buys_today direset ke 0 sesudah dihitung. Per perusahaan dalam tx
//   sendiri (gagal satu ≠ gagal semua, pola settleShareDividends).
export async function recalcSharePrices(produced) {
  const day = await getWorldDay();
  const listings = await sql('SELECT cs.*, c.owner_id FROM company_shares cs JOIN companies c ON c.id = cs.company_id');
  if (!listings.length) return;
  const stats = new Map();
  let totalBuys = 0;
  let totalOpenSell = 0;
  let totalFloat = 0;
  for (const l of listings) {
    const openSell = Number((await one("SELECT COALESCE(SUM(shares),0) AS n FROM share_orders WHERE company_id = ? AND status = 'open'", [l.company_id]))?.n || 0);
    const float = Math.max(1, maxPublicShares(l.total_shares));
    stats.set(l.company_id, { openSell, float });
    totalBuys += Number(l.buys_today || 0);
    totalOpenSell += openSell;
    totalFloat += float;
  }
  const marketImbalance = clamp((totalBuys - totalOpenSell) / Math.max(1, totalFloat), -1, 1);
  const trendPct = marketImbalance * SHARE_PRICE_TREND_MAX_PCT;
  const cap = SHARE_PRICE_MAX_DAILY_MOVE_PCT / 100;
  for (const l of listings) {
    try {
      await tx(async (t) => {
        const row = await t.one(forUpdate('SELECT * FROM company_shares WHERE company_id = ?'), [l.company_id]);
        if (!row) return;
        await ensurePriceDay(t, row, day);
        const open = Number(row.day_open_usd) || Number(row.price_usd);
        const cur = Number(row.current_price_usd) || Number(row.price_usd);
        const prodPct = (produced.get(l.company_id)?.units || 0) > 0 ? SHARE_PRICE_PROD_UP_PCT : -SHARE_PRICE_PROD_DOWN_PCT;
        const st = stats.get(l.company_id);
        const imbalance = clamp((Number(row.buys_today || 0) - st.openSell) / st.float, -1, 1);
        const pressurePct = imbalance * SHARE_PRICE_PRESSURE_MAX_PCT;
        const movePct = clamp(prodPct + pressurePct + trendPct, -SHARE_PRICE_MAX_DAILY_MOVE_PCT, SHARE_PRICE_MAX_DAILY_MOVE_PCT);
        const next = Math.max(0.0001, round4(clamp(cur * (1 + movePct / 100), open * (1 - cap), open * (1 + cap))));
        await t.run('UPDATE company_shares SET current_price_usd = ?, buys_today = 0 WHERE company_id = ?', [next, l.company_id]);
      });
    } catch (e) {
      console.error(`[saham] harga berjalan perusahaan ${l.company_id} gagal:`, e.message);
    }
  }
}

// Dividen harian (dipanggil runDailyTick SEKALI per hari dunia, try/catch di
// pemanggil). produced = Map companyId → { units, commodity, level } — hanya
// perusahaan yang benar-benar berproduksi hari itu. Pool = floor(nilai
// produksi × dividend_pct%); per lembar = pool ÷ total lembar; tiap pemegang
// menerima floor(per lembar × lembarnya); sisa pembulatan jatuh ke pemilik.
// Kredit per penerima dalam MATA UANG DAERAHNYA (usdToLocal dengan kurs
// domisili penerima); riwayat menyimpan jumlah acuan USD.
export async function settleShareDividends(produced) {
  const listings = await sql('SELECT cs.*, c.owner_id FROM company_shares cs JOIN companies c ON c.id = cs.company_id');
  const day = await getWorldDay();
  for (const l of listings) {
    try {
      const prod = produced.get(l.company_id);
      if (!prod || !(prod.units > 0)) continue;
      const com = await one('SELECT ref_usd FROM commodities WHERE name = ?', [prod.commodity]);
      if (!com) continue;
      const productionValue = round2(prod.units * tieredRef(Number(com.ref_usd), prod.level));
      if (!(productionValue > 0)) continue;
      const pool = floor2((productionValue * l.dividend_pct) / 100);
      if (!(pool > 0)) continue;
      const holders = await sql('SELECT citizen_id, shares FROM share_holdings WHERE company_id = ? AND shares > 0', [l.company_id]);
      const soldPublic = holders.reduce((a, h) => a + Number(h.shares), 0);
      if (soldPublic <= 0) continue;
      const perShare = pool / l.total_shares;
      await tx(async (t) => {
        let distributed = 0;
        for (const h of holders) {
          const amountUsd = floor2(perShare * Number(h.shares));
          if (!(amountUsd > 0)) continue;
          const holderCur = await homeCurrencyFor(t, { home_region_id: (await t.one('SELECT home_region_id FROM citizens WHERE id = ?', [h.citizen_id]))?.home_region_id });
          const amountLocal = usdToLocal(amountUsd, holderCur.rate);
          await t.run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [amountLocal, h.citizen_id]);
          await t.run('INSERT INTO share_dividends (company_id, citizen_id, day, per_share, shares, amount, production_value, created_at) VALUES (?,?,?,?,?,?,?,?)',
            [l.company_id, h.citizen_id, day, round2(perShare), Number(h.shares), amountUsd, productionValue, Date.now()]);
          await notifyTx(t, h.citizen_id, 'EKONOMI', 'Dividen saham diterima',
            `Kamu menerima dividen ${fmtLocalMoney(amountLocal, holderCur.code)} dari ${Number(h.shares)} lembar saham (hari dunia ${day}).`);
          distributed = round2(distributed + amountUsd);
        }
        // Pemilik: sisa lembar (total − publik) + sisa pembulatan pool.
        const ownerShares = l.total_shares - soldPublic;
        const ownerAmountUsd = round2(pool - distributed);
        if (ownerShares > 0 && ownerAmountUsd > 0) {
          const ownerCur = await homeCurrencyFor(t, { home_region_id: (await t.one('SELECT home_region_id FROM citizens WHERE id = ?', [l.owner_id]))?.home_region_id });
          const ownerAmountLocal = usdToLocal(ownerAmountUsd, ownerCur.rate);
          await t.run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [ownerAmountLocal, l.owner_id]);
          await t.run('INSERT INTO share_dividends (company_id, citizen_id, day, per_share, shares, amount, production_value, created_at) VALUES (?,?,?,?,?,?,?,?)',
            [l.company_id, l.owner_id, day, round2(perShare), ownerShares, ownerAmountUsd, productionValue, Date.now()]);
          await notifyTx(t, l.owner_id, 'EKONOMI', 'Dividen saham diterima',
            `Perusahaanmu membagikan dividen ${fmtLocalMoney(ownerAmountLocal, ownerCur.code)} (jatah pemilik ${ownerShares} lembar + sisa pembulatan, hari dunia ${day}).`);
        }
      });
    } catch (e) {
      console.error(`[saham] dividen perusahaan ${l.company_id} gagal:`, e.message);
    }
  }
}

// Buyback saat perusahaan publik dihapus (dipakai api-core.js DELETE
// /api/companies/:id). Semua saham publik + order terbuka dibeli kembali
// seharga IPO dari saldo pemilik — saldo dicek dalam LOKAL pemilik
// (usdToLocal(totalRefundUsd, kurs pemilik)); tiap pemegang dibayar dalam
// LOKALNYA. Bila saldo pemilik tidak cukup → throw 400, hapus GAGAL.
// Mengembalikan { refunded (acuan USD), refundedLocal (lokal pemilik),
// holders (jumlah pemegang yang dibayar) }.
export async function refundAndCloseListing(t, companyId, ownerId) {
  const listing = await t.one('SELECT * FROM company_shares WHERE company_id = ?', [companyId]);
  if (!listing) return null;
  const holders = await t.sql('SELECT citizen_id, shares FROM share_holdings WHERE company_id = ? AND shares > 0', [companyId]);
  const openOrders = await t.sql("SELECT seller_id, shares FROM share_orders WHERE company_id = ? AND status = 'open'", [companyId]);
  const totalRefundUsd = round2((holders.reduce((a, h) => a + Number(h.shares), 0) + openOrders.reduce((a, o) => a + Number(o.shares), 0)) * listing.price_usd);
  if (!(totalRefundUsd > 0)) {
    await t.run('DELETE FROM share_orders WHERE company_id = ?', [companyId]);
    await t.run('DELETE FROM share_holdings WHERE company_id = ?', [companyId]);
    await t.run('DELETE FROM company_shares WHERE company_id = ?', [companyId]);
    return { refunded: 0, refundedLocal: 0, holders: 0 };
  }
  const ownerRow = await t.one(forUpdate('SELECT home_region_id, usd FROM citizens WHERE id = ?'), [ownerId]);
  const ownerCur = await homeCurrencyFor(t, { home_region_id: ownerRow?.home_region_id });
  const totalRefundLocal = usdToLocal(totalRefundUsd, ownerCur.rate);
  if ((Number(ownerRow?.usd) || 0) < totalRefundLocal - 1e-9) {
    throw Object.assign(new Error(`Saldo pemilik tidak cukup untuk membeli kembali saham publik (${fmtLocalMoney(totalRefundLocal, ownerCur.code)}).`), { status: 400 });
  }
  const updOwner = await t.run('UPDATE citizens SET usd = usd - ? WHERE id = ? AND usd >= ?', [totalRefundLocal, ownerId, totalRefundLocal]);
  if (!updOwner.changes) throw Object.assign(new Error('Saldo pemilik tidak cukup untuk membeli kembali saham publik.'), { status: 400 });
  let paidHolders = 0;
  for (const h of holders) {
    const refundUsd = round2(Number(h.shares) * listing.price_usd);
    const holderCur = await homeCurrencyFor(t, { home_region_id: (await t.one('SELECT home_region_id FROM citizens WHERE id = ?', [h.citizen_id]))?.home_region_id });
    await t.run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [usdToLocal(refundUsd, holderCur.rate), h.citizen_id]);
    await notifyTx(t, h.citizen_id, 'EKONOMI', 'Saham dibeli kembali',
      `Perusahaan publik yang kamu pegang sahamnya dihapus — ${Number(h.shares)} lembar dibeli kembali seharga IPO (${fmtLocalMoney(usdToLocal(refundUsd, holderCur.rate), holderCur.code)}).`);
    paidHolders += 1;
  }
  for (const o of openOrders) {
    const refundUsd = round2(Number(o.shares) * listing.price_usd);
    const sellerCur = await homeCurrencyFor(t, { home_region_id: (await t.one('SELECT home_region_id FROM citizens WHERE id = ?', [o.seller_id]))?.home_region_id });
    await t.run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [usdToLocal(refundUsd, sellerCur.rate), o.seller_id]);
    await notifyTx(t, o.seller_id, 'EKONOMI', 'Order saham dibatalkan (perusahaan dihapus)',
      `Order jualmu ${Number(o.shares)} lembar dibatalkan karena perusahaannya dihapus — lembar kembali seharga IPO (${fmtLocalMoney(usdToLocal(refundUsd, sellerCur.rate), sellerCur.code)}).`);
    paidHolders += 1;
  }
  await t.run('DELETE FROM share_orders WHERE company_id = ?', [companyId]);
  await t.run('DELETE FROM share_holdings WHERE company_id = ?', [companyId]);
  await t.run('DELETE FROM company_shares WHERE company_id = ?', [companyId]);
  return { refunded: totalRefundUsd, refundedLocal: totalRefundLocal, holders: paidHolders };
}
