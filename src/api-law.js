// API Penegakan Hukum + Transportasi (v7.0.1, perintah pemilik 29 Nov 2026).
// ATURAN MUTLAK modul ini: TIDAK ADA penangkapan atau penyitaan tanpa
// persetujuan admin. Pengajuan (tangkap/sita) hanya masuk antrean
// 'menunggu'; yang memberlakukan hanyalah endpoint admin di bawah
// (adminOnly + logAction). Pelanggaran aturan ini = gagal total.
import { sql, one, run, tx, forUpdate } from './db.js';
import { authRequired, citizenRequired, fmtRp, fmtLocalMoney, homeCurrencyFor, RP_PER_USD, publicId } from './util.js';
import { adminOnly, logAction } from './api-admin.js';
import { TRANSFER_BANKS } from './banks.js';
import { getMyCountry, getMpCountry, getIncomeTaxRate, isMpCitizen, officialRole, lawJobKindOf, notify, countryDisplayName, goldFxMidRate } from './api-civic.js';
import {
  CAR_PRICE_GOLD, PLANE_PRICE_GOLD, FUEL_BENSIN_PRICE_RP, FUEL_PERTAMAX_PRICE_RP, FUEL_AVTUR_PRICE_RP,
  FUEL_BENSIN_NAME, FUEL_PERTAMAX_NAME, FUEL_AVTUR_NAME, CORRUPT_MAX_PCT, CORRUPT_MAX_USD,
  CORRUPT_COOLDOWN_MS, CORRUPT_DETECT_CHANCE, JAIL_DURATION_MS, SEIZE_MAX_USD,
  LAW_AUDIT_COOLDOWN_MS, LAW_AUDIT_ENERGY_COST, DAY_MS,
  VEHICLE_TAX_WEEK_MS, VEHICLE_TAX_MAX_WEEKS, GOLD_FX_FALLBACK_RATE_USD,
  vehicleTaxValueUsd, vehicleTaxWeeklyUsd, vehicleTaxOverdue,
  usdToLocal, localToUsd,
} from './game.js';

// Penjara: warga yang jailed_until-nya masih di masa depan TIDAK BOLEH
// kerja / chat / pasar / bepergian / melamar — dipakai sebagai middleware
// di api-core.js (shift, pasar, travel, lamar) + api-civic.js (chat).
// Diekspor supaya modul lain memakai gate yang SAMA (satu sumber).
export function requireNotJailed(req, res, next) {
  const until = Number(req.citizen?.jailed_until || 0);
  if (until > Date.now()) {
    const hours = Math.max(1, Math.ceil((until - Date.now()) / 3600000));
    return res.status(403).json({ error: `Kamu sedang di penjara (${hours} jam lagi). Tunggu bebas dulu — admin bisa membebaskan lebih awal.` });
  }
  next();
}

export function registerLaw(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // Salinan lokal helper inventaris (pola yang sama seperti registerCore —
  // addItem/takeItem di sana lokal, bukan ekspor db.js).
  async function addItem(citizenId, commodityId, tier, qty, t) {
    const db = t || { sql, one, run };
    const row = await db.one('SELECT * FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = ?', [citizenId, commodityId, tier]);
    if (row) await db.run('UPDATE inventory SET qty = qty + ? WHERE id = ?', [qty, row.id]);
    else await db.run('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,?,?) RETURNING id', [citizenId, commodityId, tier, qty]);
  }
  async function fuelStock(citizenId, name) {
    const row = await one(
      `SELECT COALESCE(SUM(i.qty),0) AS n FROM inventory i JOIN commodities co ON co.id = i.commodity_id
       WHERE i.citizen_id = ? AND co.name = ?`, [citizenId, name]);
    return Number(row?.n || 0);
  }
  async function lawOfficersOf(countryId, kind) {
    // Agen penegak hukum SATU NEGARA (kewarganegaraan = home_region_id di
    // wilayah negara itu) dengan peran `kind` — dipakai notifikasi KPK.
    return sql(
      `SELECT c.id FROM citizens c JOIN jobs j ON j.id = c.job_id JOIN regions r ON r.id = c.home_region_id
       WHERE j.kind = ? AND r.country_id = ?`, [kind, countryId]);
  }

  // ---------- STATUS ----------
  app.get('/api/law/status', authRequired, citizenRequired, r(async (req, res) => {
    const c = req.citizen;
    const country = await getMyCountry({ one }, c);
    const againstMe = await sql(
      `SELECT lr.*, u.username AS requester_name FROM law_requests lr JOIN citizens rc ON rc.id = lr.requester_id
       JOIN users u ON u.id = rc.user_id WHERE lr.target_id = ? AND lr.status = 'menunggu' ORDER BY lr.created_at DESC`,
      [c.id]);
    const mine = await sql(
      `SELECT lr.*, u.username AS target_name FROM law_requests lr JOIN citizens tc ON tc.id = lr.target_id
       JOIN users u ON u.id = tc.user_id WHERE lr.requester_id = ? ORDER BY lr.created_at DESC LIMIT 20`,
      [c.id]);
    const midRate = await goldFxMidRate(null);
    const fxRate = midRate ?? GOLD_FX_FALLBACK_RATE_USD;
    res.json({
      jobKind: await lawJobKindOf(c),
      officialRole: await officialRole(c),
      hasCar: !!Number(c.has_car || 0),
      hasPlane: !!Number(c.has_plane || 0),
      // Pajak kendaraan (v7.0.38): jatuh tempo per kendaraan (epoch ms) +
      // kurs emas + nilai kendaraan + pajak mingguan (3% nilai, ikut kurs).
      carTaxUntil: Number(c.car_tax_until || 0),
      planeTaxUntil: Number(c.plane_tax_until || 0),
      goldFxRate: fxRate,
      goldFxRateFallback: midRate === null,
      carGoldPrice: CAR_PRICE_GOLD,
      planeGoldPrice: PLANE_PRICE_GOLD,
      carValueUsd: vehicleTaxValueUsd('car', fxRate),
      planeValueUsd: vehicleTaxValueUsd('plane', fxRate),
      carTaxPerWeek: vehicleTaxWeeklyUsd('car', fxRate),
      planeTaxPerWeek: vehicleTaxWeeklyUsd('plane', fxRate),
      bensin: await fuelStock(c.id, FUEL_BENSIN_NAME),
      pertamax: await fuelStock(c.id, FUEL_PERTAMAX_NAME),
      avtur: await fuelStock(c.id, FUEL_AVTUR_NAME),
      jailedUntil: Number(c.jailed_until || 0),
      country: country ? { id: country.id, name: country.name } : null,
      pendingAgainstMe: againstMe, myRequests: mine,
    });
    // Notifikasi jatuh tempo (malas, sekali per periode): halaman ini yang
    // dibaca pemilik saat mengurus kendaraan — bila pajak sudah lewat dan
    // belum pernah diberitahu untuk periode ini, beri tahu + tandai.
    const now = Date.now();
    for (const kind of ['car', 'plane']) {
      const untilCol = kind === 'car' ? 'car_tax_until' : 'plane_tax_until';
      const notifCol = kind === 'car' ? 'car_tax_notified_at' : 'plane_tax_notified_at';
      if (vehicleTaxOverdue(c, kind, now) && Number(c[notifCol] || 0) < Number(c[untilCol] || 0)) {
        const label = kind === 'car' ? 'mobil' : 'pesawat';
        const weekly = vehicleTaxWeeklyUsd(kind, fxRate);
        try {
          await notify(c.id, 'PAJAK', `Pajak ${label} jatuh tempo`,
            `Pajak ${label}mu jatuh tempo (${fmtRp(weekly)}/minggu). Bayar di Penegakan Hukum (#/law) — kendaraan terkunci sampai pajak dibayar.`);
          await run(`UPDATE citizens SET ${notifCol} = ? WHERE id = ?`, [now, c.id]);
        } catch { /* notifikasi gagal: jangan gagalkan status */ }
      }
    }
  }));

  // ---------- KORUPSI ----------
  // Hanya pejabat negara (presiden/menteri/MP). Mengambil sebagian kas
  // negara (treasury_usd) ke Rupiah pribadi. Cap + cooldown + peluang
  // ketahuan lihat game.js (CORRUPT_*). Tercatat di corruption_acts +
  // treasury_tx (kind 'korupsi') — jejak audit tidak bisa dihapus pemain.
  app.post('/api/law/corrupt', authRequired, citizenRequired, r(async (req, res) => {
    const role = await officialRole(req.citizen);
    if (!role) return res.status(403).json({ error: 'Hanya pejabat negara (presiden, menteri, anggota parlemen) yang bisa korupsi.' });
    // Fix #97: MP yang ditunjuk ke kursi negara lain mengorupsi kas
    // parlemen tempat ia duduk (getMpCountry), bukan kas negaranya.
    const country = role === 'parlemen' ? await getMpCountry({ one }, req.citizen) : await getMyCountry({ one }, req.citizen);
    if (!country) return res.status(400).json({ error: 'Kamu tidak punya negara.' });
    const wanted = Math.floor(Number((req.body || {}).amount_usd) || 0);
    const result = await tx(async (t) => {
      const locked = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      const co = await t.one(forUpdate('SELECT * FROM country WHERE id = ?'), [country.id]);
      const maxAllowed = Math.min(Math.floor(Number(co.treasury_usd || 0) * CORRUPT_MAX_PCT), CORRUPT_MAX_USD);
      if (maxAllowed <= 0) throw Object.assign(new Error('Kas negara kosong — tidak ada yang bisa dikorupsi.'), { status: 400 });
      const amount = wanted > 0 ? wanted : maxAllowed;
      if (amount > maxAllowed) throw Object.assign(new Error(`Maksimal korupsi sekali jalan ${fmtRp(maxAllowed)} (5% kas negara, maks Rp50.000).`), { status: 400 });
      const last = await t.one('SELECT created_at FROM corruption_acts WHERE official_id = ? ORDER BY created_at DESC LIMIT 1', [locked.id]);
      if (last && Date.now() - Number(last.created_at) < CORRUPT_COOLDOWN_MS) {
        const hours = Math.ceil((Number(last.created_at) + CORRUPT_COOLDOWN_MS - Date.now()) / 3600000);
        throw Object.assign(new Error(`Korupsi bisa dilakukan lagi dalam ${hours} jam.`), { status: 400 });
      }
      const detected = Math.random() < CORRUPT_DETECT_CHANCE ? 1 : 0;
      await t.run('UPDATE country SET treasury_usd = treasury_usd - ? WHERE id = ? AND treasury_usd >= ?', [amount, co.id, amount]);
      // v7.0.46: hasil korupsi (acuan USD) masuk dompet pejabat sebagai
      // unit lokal di kurs domisilinya. treasury_tx tetap mencatat USD.
      const offCur = await homeCurrencyFor(t, locked);
      await t.run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [usdToLocal(amount, offCur.rate), locked.id]);
      await t.run('INSERT INTO treasury_tx (kind, currency, amount, note, country_id, created_at) VALUES (?,?,?,?,?,?) RETURNING id',
        ['korupsi', 'usd', amount, `Korupsi oleh pejabat (${role})`, co.id, Date.now()]);
      const act = await t.one('INSERT INTO corruption_acts (official_id, country_id, amount_usd, detected, created_at) VALUES (?,?,?,?,?) RETURNING id',
        [locked.id, co.id, amount, detected, Date.now()]);
      return { amount, detected, actId: act.id };
    });
    if (result.detected) {
      // Ketahuan langsung: semua Agen KPK negara itu diberi tahu.
      const kpk = await lawOfficersOf(country.id, 'kpk');
      for (const k of kpk) {
        await notify(k.id, 'HUKUM', 'Korupsi terungkap!',
          `Ada aliran dana mencurigakan dari kas negara sebesar ${fmtRp(result.amount)}. Periksa panel KPK di Penegakan Hukum.`);
      }
    }
    res.json({ ok: true, amount: result.amount, detected: !!result.detected, actId: result.actId });
  }));

  // ---------- JEJAK KORUPSI (KPK / Polisi) ----------
  // Agen KPK + Polisi melihat jejak korupsi negaranya yang TERUNGKAP
  // (detected = 1). Jejak tersembunyi hanya terlihat setelah Audit Kas.
  // Pejabat melihat aksinya SENDIRI (terungkap atau tidak) sebagai riwayat.
  app.get('/api/law/corruption', authRequired, citizenRequired, r(async (req, res) => {
    const kind = await lawJobKindOf(req.citizen);
    const country = await getMyCountry({ one }, req.citizen);
    if (!country) return res.json({ acts: [], canAudit: false });
    if (kind !== 'kpk' && kind !== 'polisi') {
      const mine = await sql(
        `SELECT ca.*, u.username AS official_name FROM corruption_acts ca JOIN citizens oc ON oc.id = ca.official_id
         JOIN users u ON u.id = oc.user_id WHERE ca.official_id = ? AND ca.country_id = ? ORDER BY ca.created_at DESC LIMIT 20`,
        [req.citizen.id, country.id]);
      return res.json({ acts: mine, canAudit: false });
    }
    const acts = await sql(
      `SELECT ca.*, u.username AS official_name FROM corruption_acts ca JOIN citizens oc ON oc.id = ca.official_id
       JOIN users u ON u.id = oc.user_id WHERE ca.country_id = ? AND ca.detected = 1 ORDER BY ca.created_at DESC LIMIT 50`,
      [country.id]);
    res.json({ acts, canAudit: kind === 'kpk' });
  }));

  // ---------- AUDIT KAS (KPK) ----------
  // Agen KPK mengaudit kas negaranya: biaya 20 energi, jeda 12 jam per
  // agen — mengungkap SATU jejak korupsi tersembunyi (acak) bila ada.
  app.post('/api/law/audit', authRequired, citizenRequired, r(async (req, res) => {
    const kind = await lawJobKindOf(req.citizen);
    if (kind !== 'kpk') return res.status(403).json({ error: 'Hanya Agen KPK yang bisa mengaudit kas negara.' });
    const country = await getMyCountry({ one }, req.citizen);
    if (!country) return res.status(400).json({ error: 'Kamu tidak punya negara.' });
    const key = `law_audit_last_${req.citizen.id}`;
    const result = await tx(async (t) => {
      const c = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      if ((c.energy || 0) < LAW_AUDIT_ENERGY_COST) throw Object.assign(new Error(`Audit butuh ${LAW_AUDIT_ENERGY_COST} energi.`), { status: 400 });
      const lastRow = await t.one('SELECT value FROM db_meta WHERE key = ?', [key]);
      const last = lastRow ? Number(lastRow.value) || 0 : 0;
      if (Date.now() - last < LAW_AUDIT_COOLDOWN_MS) {
        const hours = Math.ceil((last + LAW_AUDIT_COOLDOWN_MS - Date.now()) / 3600000);
        throw Object.assign(new Error(`Audit bisa dilakukan lagi dalam ${hours} jam.`), { status: 400 });
      }
      const hidden = await t.sql('SELECT * FROM corruption_acts WHERE country_id = ? AND detected = 0 ORDER BY created_at DESC', [country.id]);
      await t.run('UPDATE citizens SET energy = energy - ? WHERE id = ?', [LAW_AUDIT_ENERGY_COST, c.id]);
      if (lastRow) await t.run('UPDATE db_meta SET value = ? WHERE key = ?', [String(Date.now()), key]);
      else await t.run('INSERT INTO db_meta (key, value) VALUES (?, ?)', [key, String(Date.now())]);
      if (!hidden.length) return { revealed: null };
      const pick = hidden[Math.floor(Math.random() * hidden.length)];
      await t.run('UPDATE corruption_acts SET detected = 1 WHERE id = ?', [pick.id]);
      return { revealed: pick };
    });
    if (!result.revealed) return res.json({ ok: true, revealed: null, message: 'Audit selesai — tidak ada jejak korupsi tersembunyi di kas negara.' });
    const official = await one('SELECT u.username FROM citizens c JOIN users u ON u.id = c.user_id WHERE c.id = ?', [result.revealed.official_id]);
    res.json({ ok: true, revealed: { ...result.revealed, official_name: official?.username || '?' } });
  }));

  // ---------- PENANGKAPAN (pengajuan — BUKAN eksekusi) ----------
  // Polisi / Agen KPK mengajukan penangkapan. Target HARUS satu negara
  // dengan pemohon (KPK bersifat per-negara). Alasan min 10 karakter.
  // corruption_act_id (opsional) harus milik target + negara yang sama.
  // Satu pengajuan 'menunggu' per target per jenis — anti-spam.
  app.post('/api/law/arrest', authRequired, citizenRequired, r(async (req, res) => {
    const kind = await lawJobKindOf(req.citizen);
    if (kind !== 'polisi' && kind !== 'kpk') return res.status(403).json({ error: 'Hanya Polisi atau Agen KPK yang bisa mengajukan penangkapan.' });
    const { target_id, reason, corruption_act_id } = req.body || {};
    const targetId = Number(target_id);
    const cleanReason = String(reason || '').trim();
    if (!targetId) return res.status(400).json({ error: 'Target tidak dikenal.' });
    if (cleanReason.length < 10) return res.status(400).json({ error: 'Alasan penangkapan minimal 10 karakter.' });
    if (targetId === req.citizen.id) return res.status(400).json({ error: 'Kamu tidak bisa menangkap dirimu sendiri.' });
    const myCountry = await getMyCountry({ one }, req.citizen);
    if (!myCountry) return res.status(400).json({ error: 'Kamu tidak punya negara — KPK/Polisi bertindak untuk negaranya.' });
    const target = await one('SELECT * FROM citizens WHERE id = ?', [targetId]);
    if (!target) return res.status(404).json({ error: 'Target tidak ditemukan.' });
    const targetCountry = await getMyCountry({ one }, target);
    if (!targetCountry || targetCountry.id !== myCountry.id) return res.status(400).json({ error: 'Target bukan warga negaramu. KPK/Polisi hanya berwenang di negaranya sendiri.' });
    let actId = null;
    if (corruption_act_id) {
      const act = await one('SELECT * FROM corruption_acts WHERE id = ?', [Number(corruption_act_id)]);
      if (!act || act.official_id !== targetId || act.country_id !== myCountry.id) {
        return res.status(400).json({ error: 'Jejak korupsi itu tidak cocok dengan target/negara ini.' });
      }
      actId = act.id;
    }
    const dup = await one("SELECT id FROM law_requests WHERE kind = 'tangkap' AND target_id = ? AND status = 'menunggu' LIMIT 1", [targetId]);
    if (dup) return res.status(400).json({ error: 'Sudah ada pengajuan penangkapan yang menunggu keputusan admin untuk target ini.' });
    const row = await run(
      `INSERT INTO law_requests (kind, target_id, requester_id, country_id, corruption_act_id, amount_usd, reason, status, created_at)
       VALUES ('tangkap', ?, ?, ?, ?, NULL, ?, 'menunggu', ?) RETURNING id`,
      [targetId, req.citizen.id, myCountry.id, actId, cleanReason, Date.now()]);
    await notify(targetId, 'HUKUM', 'Pengajuan penangkapan',
      `Polisi/KPK mengajukan penangkapan terhadapmu (${cleanReason}). Keputusan ada di tangan admin.`);
    res.json({ ok: true, id: row.id, message: 'Pengajuan penangkapan dikirim — berlaku HANYA setelah admin menyetujui.' });
  }));

  // ---------- PENYITAAN (pengajuan — BUKAN eksekusi) ----------
  // Petugas Pajak mengajukan penyitaan uang. Target satu negara dengan
  // pemohon. Jumlah 1..SEIZE_MAX_USD. Uang yang disita (bila disetujui
  // admin) masuk KAS NEGARA tempat KPK/pemohon berdiri.
  app.post('/api/law/seize', authRequired, citizenRequired, r(async (req, res) => {
    const kind = await lawJobKindOf(req.citizen);
    if (kind !== 'pajak') return res.status(403).json({ error: 'Hanya Petugas Pajak yang bisa mengajukan penyitaan.' });
    const { target_id, amount_usd, reason } = req.body || {};
    const targetId = Number(target_id);
    const amount = Math.floor(Number(amount_usd) || 0);
    const cleanReason = String(reason || '').trim();
    if (!targetId) return res.status(400).json({ error: 'Target tidak dikenal.' });
    if (!amount || amount < 1 || amount > SEIZE_MAX_USD) return res.status(400).json({ error: `Jumlah sitaan 1–${fmtRp(SEIZE_MAX_USD)}.` });
    if (cleanReason.length < 10) return res.status(400).json({ error: 'Alasan penyitaan minimal 10 karakter.' });
    if (targetId === req.citizen.id) return res.status(400).json({ error: 'Kamu tidak bisa menyita uangmu sendiri.' });
    const myCountry = await getMyCountry({ one }, req.citizen);
    if (!myCountry) return res.status(400).json({ error: 'Kamu tidak punya negara.' });
    const target = await one('SELECT * FROM citizens WHERE id = ?', [targetId]);
    if (!target) return res.status(404).json({ error: 'Target tidak ditemukan.' });
    const targetCountry = await getMyCountry({ one }, target);
    if (!targetCountry || targetCountry.id !== myCountry.id) return res.status(400).json({ error: 'Target bukan warga negaramu.' });
    const dup = await one("SELECT id FROM law_requests WHERE kind = 'sita' AND target_id = ? AND status = 'menunggu' LIMIT 1", [targetId]);
    if (dup) return res.status(400).json({ error: 'Sudah ada pengajuan penyitaan yang menunggu keputusan admin untuk target ini.' });
    const row = await run(
      `INSERT INTO law_requests (kind, target_id, requester_id, country_id, corruption_act_id, amount_usd, reason, status, created_at)
       VALUES ('sita', ?, ?, ?, NULL, ?, ?, 'menunggu', ?) RETURNING id`,
      [targetId, req.citizen.id, myCountry.id, amount, cleanReason, Date.now()]);
    await notify(targetId, 'HUKUM', 'Pengajuan penyitaan',
      `Petugas Pajak mengajukan penyitaan ${fmtRp(amount)} darimu (${cleanReason}). Keputusan ada di tangan admin.`);
    res.json({ ok: true, id: row.id, message: 'Pengajuan penyitaan dikirim — berlaku HANYA setelah admin menyetujui.' });
  }));

  // ---------- DAFTAR PENGAJUAN SAYA / TERHADAP SAYA ----------
  app.get('/api/law/requests', authRequired, citizenRequired, r(async (req, res) => {
    const rows = await sql(
      `SELECT lr.*, tu.username AS target_name, ru.username AS requester_name
       FROM law_requests lr
       JOIN citizens tc ON tc.id = lr.target_id JOIN users tu ON tu.id = tc.user_id
       JOIN citizens rc ON rc.id = lr.requester_id JOIN users ru ON ru.id = rc.user_id
       WHERE lr.requester_id = ? OR lr.target_id = ? ORDER BY lr.created_at DESC LIMIT 30`,
      [req.citizen.id, req.citizen.id]);
    res.json({ requests: rows });
  }));

  // ---------- PERIKSA REKENING (v7.0.33) ----------
  // Agen KPK + Petugas Pajak ("Dirjen Pajak" = peran pajak) bisa melihat
  // rekening warga NEGARANYA SENDIRI (pola tangkap/sita: satu negara) —
  // saldo Rupiah/emas + bank pilihan + deposito + riwayat transfer
  // (dari siapa ke siapa). ADMIN bisa memeriksa siapa saja (semua negara).
  // Setiap pemeriksaan DICATAT di account_inspections (audit log) —
  // bisa dilihat ADMIN di GET /api/law/inspections. Target TIDAK
  // diberitahu (pengawasan diam-diam; jejak ada di audit log).
  // ID DI SINI ADALAH NOMOR PL (v7.0.42, fix #78): :id adalah users.id —
  // SAMA dengan PL-ID yang ditampilkan panel admin/CS/profil. Dulu :id
  // dibaca sebagai citizens.id, sehingga PL-000473 (users.id 473) malah
  // memeriksa warga dengan citizens.id 473 (orang lain). Pemetaan
  // users.id → citizens.id dilakukan di query (WHERE c.user_id = ?);
  // id internal (citizens.id) TETAP dipakai untuk semua query internal
  // (deposito, transfer, audit log) dan untuk field `id` di respons.
  app.get('/api/law/inspect/:id', authRequired, citizenRequired, r(async (req, res) => {
    const me = req.citizen;
    const kind = await lawJobKindOf(me);
    const isAdmin = !!me.is_admin;
    if (!isAdmin && kind !== 'kpk' && kind !== 'pajak') {
      return res.status(403).json({ error: 'Hanya Agen KPK, Petugas Pajak, atau admin yang bisa memeriksa rekening.' });
    }
    const targetUserId = Number(req.params.id);
    if (!targetUserId) return res.status(400).json({ error: 'Target tidak dikenal.' });
    const target = await one('SELECT c.*, u.username FROM citizens c JOIN users u ON u.id = c.user_id WHERE c.user_id = ?', [targetUserId]);
    if (!target) return res.status(404).json({ error: 'Target tidak ditemukan.' });
    if (!isAdmin) {
      const myCountry = await getMyCountry({ one }, me);
      if (!myCountry) return res.status(400).json({ error: 'Kamu tidak punya negara.' });
      const targetCountry = await getMyCountry({ one }, target);
      if (!targetCountry || targetCountry.id !== myCountry.id) return res.status(400).json({ error: 'Target bukan warga negaramu.' });
    }
    // Catat pemeriksaan (audit log) — SEBELUM mengembalikan data.
    // target_id di audit log TETAP citizens.id (id internal).
    const targetId = target.id;
    await run('INSERT INTO account_inspections (inspector_id, inspector_kind, target_id, created_at) VALUES (?,?,?,?)',
      [me.id, isAdmin ? 'admin' : kind, targetId, Date.now()]);
    const bank = TRANSFER_BANKS.find((b) => b.id === (target.bank_code || 'parlementer')) || TRANSFER_BANKS[1];
    const targetCountry = await getMyCountry({ one }, target);
    const deposits = await sql(`SELECT * FROM deposits WHERE citizen_id = ? ORDER BY
      CASE WHEN status = 'active' THEN 0 ELSE 1 END, created_at DESC LIMIT 20`, [targetId]);
    const sent = await sql(`SELECT t.*, u.username AS other_name, u.id AS other_user_id FROM transfers t
      JOIN citizens c ON c.id = t.receiver_id JOIN users u ON u.id = c.user_id
      WHERE t.sender_id = ? ORDER BY t.created_at DESC LIMIT 30`, [targetId]);
    const received = await sql(`SELECT t.*, u.username AS other_name, u.id AS other_user_id FROM transfers t
      JOIN citizens c ON c.id = t.sender_id JOIN users u ON u.id = c.user_id
      WHERE t.receiver_id = ? ORDER BY t.created_at DESC LIMIT 30`, [targetId]);
    const transfers = [
      ...sent.map((x) => ({ ...x, direction: 'out' })),
      ...received.map((x) => ({ ...x, direction: 'in' })),
    ].sort((a, b) => b.created_at - a.created_at).slice(0, 30)
      .map((x) => ({
        id: x.id, direction: x.direction, currency: x.currency, amount: x.amount,
        // v7.0.46: amount 'idr' = unit lokal pengirim; amountRp = nilai
        // Rupiah-nya (NULL = baris legacy, amount sebagai USD).
        amountRp: x.amount_rp ?? (x.currency === 'idr' ? x.amount * 18300 : null),
        unit: x.currency === 'gold' ? 'gold' : (x.amount_rp != null ? 'local' : 'usd'),
        fee: x.fee, bank: x.bank, status: x.status, created_at: x.created_at,
        deliver_at: x.deliver_at, delivered_at: x.delivered_at,
        other_name: x.other_name, other_plId: publicId(x.other_user_id),
      }));
    // v7.0.46: saldo target (usd) kini UNIT LOKAL — sertakan mata uang
    // domisilinya supaya klien bisa menampilkan + nilai Rupiah-nya.
    // Deposito target (pokok/bunga acuan USD) ikut dikonversi ke lokal
    // target di kurs saat dibaca.
    const targetCur = await homeCurrencyFor({ one }, target);
    res.json({
      target: {
        id: target.id, username: target.username, plId: publicId(target.user_id), level: target.level,
        country: targetCountry ? countryDisplayName(targetCountry) : null,
        bank: { id: bank.id, name: bank.name },
        usd: Number(target.usd), gold: Number(target.gold),
        currency: targetCur, balanceRp: targetCur.rate * Number(target.usd || 0),
      },
      deposits: deposits.map((d) => ({
        id: d.id, currency: d.currency, amount: d.amount, bank: d.bank,
        bankName: (TRANSFER_BANKS.find((b) => b.id === d.bank) || {}).name || d.bank,
        term_days: d.term_days, rate: d.rate, interest: d.interest, status: d.status,
        created_at: d.created_at, mature_at: d.mature_at, closed_at: d.closed_at,
        amountLocal: d.currency === 'idr' ? usdToLocal(d.amount, targetCur.rate) : d.amount,
        interestLocal: d.currency === 'idr' ? usdToLocal(d.interest, targetCur.rate) : d.interest,
      })),
      transfers,
    });
  }));

  // ---------- AUDIT LOG PENGAWASAN REKENING (admin saja) ----------
  // PL-ID di log memakai users.id (v7.0.42, fix #78) — sama seperti
  // admin/CS/profil. inspector_id/target_id mentah TETAP citizens.id.
  app.get('/api/law/inspections', authRequired, adminOnly, r(async (req, res) => {
    const rows = await sql(`SELECT ai.*, iu.username AS inspector_name, tu.username AS target_name,
      iu.id AS inspector_user_id, tu.id AS target_user_id
      FROM account_inspections ai
      JOIN citizens ic ON ic.id = ai.inspector_id JOIN users iu ON iu.id = ic.user_id
      JOIN citizens tc ON tc.id = ai.target_id JOIN users tu ON tu.id = tc.user_id
      ORDER BY ai.created_at DESC LIMIT 50`);
    res.json({
      inspections: rows.map((x) => ({
        id: x.id, inspector_id: x.inspector_id, inspector_kind: x.inspector_kind, target_id: x.target_id,
        created_at: x.created_at, inspector_name: x.inspector_name, target_name: x.target_name,
        inspector_plId: publicId(x.inspector_user_id), target_plId: publicId(x.target_user_id),
      })),
    });
  }));

  // ---------- KENDARAAN: BELI MOBIL / PESAWAT (emas, sekali beli) ----------
  // Pembelian SUDAH termasuk minggu pertama pajak (v7.0.38): jatuh tempo
  // 7 hari sejak beli; bayar memperpanjang dari jatuh tempo itu.
  app.post('/api/shop/car', authRequired, citizenRequired, r(async (req, res) => {
    if (Number(req.citizen.has_car || 0)) return res.status(400).json({ error: 'Kamu sudah punya mobil.' });
    const firstDue = Date.now() + VEHICLE_TAX_WEEK_MS;
    const upd = await run('UPDATE citizens SET gold = gold - ?, has_car = 1, car_tax_until = ? WHERE id = ? AND gold >= ? AND has_car = 0',
      [CAR_PRICE_GOLD, firstDue, req.citizen.id, CAR_PRICE_GOLD]);
    if (!upd.changes) return res.status(400).json({ error: `Butuh ${CAR_PRICE_GOLD} emas untuk membeli mobil.` });
    res.json({ ok: true, price: CAR_PRICE_GOLD, carTaxUntil: firstDue });
  }));
  app.post('/api/shop/plane', authRequired, citizenRequired, r(async (req, res) => {
    if (Number(req.citizen.has_plane || 0)) return res.status(400).json({ error: 'Kamu sudah punya pesawat.' });
    const firstDue = Date.now() + VEHICLE_TAX_WEEK_MS;
    const upd = await run('UPDATE citizens SET gold = gold - ?, has_plane = 1, plane_tax_until = ? WHERE id = ? AND gold >= ? AND has_plane = 0',
      [PLANE_PRICE_GOLD, firstDue, req.citizen.id, PLANE_PRICE_GOLD]);
    if (!upd.changes) return res.status(400).json({ error: `Butuh ${PLANE_PRICE_GOLD} emas untuk membeli pesawat.` });
    res.json({ ok: true, price: PLANE_PRICE_GOLD, planeTaxUntil: firstDue });
  }));

  // ---------- PAJAK KENDARAAN (v7.0.38): BAYAR MANUAL, PER MINGGU, RUPIAH ----------
  // Tarif = 3% dari nilai kendaraan (harga emas × kurs tengah FX; fallback
  // kurs acuan 10 USD/emas = Rp183.000 — lihat VEHICLE_TAX_PCT di game.js).
  // Bayar 1–12 minggu sekaligus; perpanjangan dari max(jatuh tempo lama,
  // sekarang) — telat bayar tidak dapat minggu gratis. Uang masuk kas negara
  // pemilik (bila bernegara; tanpa negara uang tetap dipotong tapi tidak ada
  // kas yang dituju). Tanpa denda tambahan.
  app.post('/api/law/vehicle-tax/pay', authRequired, citizenRequired, r(async (req, res) => {
    const vehicle = String((req.body || {}).vehicle || '');
    if (vehicle !== 'car' && vehicle !== 'plane') return res.status(400).json({ error: 'Kendaraan tidak dikenal (car/plane).' });
    const weeks = (() => { const w = Number((req.body || {}).weeks); return Number.isFinite(w) ? Math.floor(w) : 1; })();
    if (!Number.isInteger(weeks) || weeks < 1 || weeks > VEHICLE_TAX_MAX_WEEKS) {
      return res.status(400).json({ error: `Bayar 1–${VEHICLE_TAX_MAX_WEEKS} minggu sekaligus.` });
    }
    const label = vehicle === 'car' ? 'mobil' : 'pesawat';
    const result = await tx(async (t) => {
      const locked = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      const owned = vehicle === 'car' ? Number(locked.has_car || 0) : Number(locked.has_plane || 0);
      if (!owned) throw Object.assign(new Error(`Kamu belum punya ${label}.`), { status: 400 });
      // Tarif ikut kurs tengah FX SAAT BAYAR (dibaca di dalam tx yang sama
      // dengan potongan saldo — konsisten). Bila belum ada penawaran,
      // kurs acuan GOLD_FX_FALLBACK_RATE_USD (10 USD/emas = Rp183.000).
      const mid = await goldFxMidRate(t);
      const rate = mid ?? GOLD_FX_FALLBACK_RATE_USD;
      const perWeek = vehicleTaxWeeklyUsd(vehicle, rate);
      const cost = Math.round(perWeek * weeks * 100) / 100;
      // v7.0.46: pajak kendaraan (acuan USD) dibayar dalam unit lokal di
      // kurs domisili; kas negara menerima nilai USD-nya.
      const myCur = await homeCurrencyFor(t, locked);
      const costLocal = usdToLocal(cost, myCur.rate);
      if (Number(locked.usd || 0) < costLocal) throw Object.assign(new Error(`Butuh ${fmtLocalMoney(costLocal, myCur.code)} untuk pajak ${label} ${weeks} minggu.`), { status: 400 });
      const untilCol = vehicle === 'car' ? 'car_tax_until' : 'plane_tax_until';
      const base = Math.max(Number(locked[untilCol] || 0), Date.now());
      const paidUntil = base + weeks * VEHICLE_TAX_WEEK_MS;
      await t.run('UPDATE citizens SET usd = usd - ?, ' + untilCol + ' = ? WHERE id = ?', [costLocal, paidUntil, locked.id]);
      const country = await getMyCountry(t, locked);
      if (country) {
        await t.run('UPDATE country SET treasury_usd = treasury_usd + ? WHERE id = ?', [cost, country.id]);
        await t.run("INSERT INTO treasury_tx (kind, currency, amount, note, country_id, created_at) VALUES (?,?,?,?,?,?) RETURNING id",
          ['pajak_kendaraan', 'usd', cost, `Pajak ${label} ${weeks} minggu`, country.id, Date.now()]);
      }
      return { paidUntil, cost, rate, rateFallback: mid === null, perWeek };
    });
    res.json({ ok: true, vehicle, weeks, cost: result.cost, paidUntil: result.paidUntil, rate: result.rate, rateFallback: result.rateFallback, perWeek: result.perWeek });
  }));

  // ---------- BAHAN BAKAR (Rupiah) ----------
  // Bensin Rp10.000/unit, Pertamax Rp18.000/unit, Avtur Rp23.315/unit
  // (1 liter, harga dunia nyata per 1 Nov 2026 — Kemenhub) — masuk
  // inventaris (tier 1), dipakai otomatis saat bepergian dengan
  // mobil/pesawat (1 unit per 5 menit). Pertamax 25% lebih cepat
  // (perintah pemilik 14:17 WIB 30 Nov 2026, v7.0.26) — lihat
  // carTravelMinutes di src/game.js.
  app.post('/api/shop/fuel', authRequired, citizenRequired, r(async (req, res) => {
    const kind = String((req.body || {}).kind || '');
    const qty = Math.floor(Number((req.body || {}).qty) || 0);
    if (kind !== 'bensin' && kind !== 'pertamax' && kind !== 'avtur') return res.status(400).json({ error: 'Jenis bahan bakar tidak dikenal (bensin/pertamax/avtur).' });
    if (!Number.isInteger(qty) || qty < 1 || qty > 1000) return res.status(400).json({ error: 'Jumlah 1–1000 unit.' });
    const name = kind === 'bensin' ? FUEL_BENSIN_NAME : kind === 'pertamax' ? FUEL_PERTAMAX_NAME : FUEL_AVTUR_NAME;
    // Harga toko dalam RUPIAH (FUEL_*_PRICE_RP) — saldo citizens.usd
    // tersimpan dalam UNIT LOKAL (v7.0.46), jadi konversi dua langkah:
    // cost (USD acuan) = harga Rp ÷ RP_PER_USD (18300), lalu ke lokal
    // di kurs domisili (usdToLocal). v7.0.26: dulu cost = price * qty
    // langsung dipotong dari usd — 1000 Bensin ditagih 3000 USD = Rp54,9 jt
    // (tiket Vincent PL-000038), padahal UI/panduan menjanjikan Rp3.000.
    // Revisi harga 14:17 WIB 30 Nov 2026 (perintah pemilik): Bensin
    // Rp3 → Rp10.000; Pertamax Rp18.000 (baru). Revisi harga 14:40 WIB
    // 30 Nov 2026 (perintah pemilik, v7.0.30): Avtur Rp8 → Rp23.315/liter
    // (harga dunia nyata per 1 Nov 2026 — Kemenhub).
    // Respons tetap bersatuan USD acuan (konvensi API) — klien menampilkan
    // fmtLocal(cost, kurs domisili).
    const priceRp = kind === 'bensin' ? FUEL_BENSIN_PRICE_RP : kind === 'pertamax' ? FUEL_PERTAMAX_PRICE_RP : FUEL_AVTUR_PRICE_RP;
    const cost = (priceRp * qty) / RP_PER_USD;
    const priceEach = priceRp / RP_PER_USD;
    const com = await one('SELECT id FROM commodities WHERE name = ?', [name]);
    if (!com) return res.status(500).json({ error: `${name} belum tersedia.` });
    const myCur = await homeCurrencyFor({ one }, req.citizen);
    const costLocal = usdToLocal(cost, myCur.rate);
    await tx(async (t) => {
      const upd = await t.run('UPDATE citizens SET usd = usd - ? WHERE id = ? AND usd >= ?', [costLocal, req.citizen.id, costLocal]);
      if (!upd.changes) throw Object.assign(new Error(`Butuh ${fmtLocalMoney(costLocal, myCur.code)} untuk ${qty} unit ${name}.`), { status: 400 });
      await addItem(req.citizen.id, com.id, 1, qty, t);
    });
    res.json({ ok: true, kind, qty, cost, priceEach });
  }));

  // ---------- ADMIN: ANTRIAN PENGAJUAN ----------
  app.get('/api/admin/law/requests', authRequired, adminOnly, r(async (req, res) => {
    const rows = await sql(
      `SELECT lr.*, tu.username AS target_name, ru.username AS requester_name,
         (SELECT name FROM country WHERE id = lr.country_id) AS country_name
       FROM law_requests lr
       JOIN citizens tc ON tc.id = lr.target_id JOIN users tu ON tu.id = tc.user_id
       JOIN citizens rc ON rc.id = lr.requester_id JOIN users ru ON ru.id = rc.user_id
       ORDER BY CASE WHEN lr.status = 'menunggu' THEN 0 ELSE 1 END, lr.created_at DESC LIMIT 100`);
    res.json({ requests: rows });
  }));

  // Keputusan admin: SATU-SATUNYA jalan penangkapan/penyitaan berlaku.
  // Setujui tangkap -> target masuk penjara 24 jam. Setujui sita -> potong
  // min(jumlah, saldo target) -> kas negara pemohon. Tolak -> status saja.
  app.post('/api/admin/law/requests/:id/decision', authRequired, adminOnly, r(async (req, res) => {
    const id = Number(req.params.id);
    const approve = (req.body || {}).approve === true;
    const result = await tx(async (t) => {
      const rq = await t.one(forUpdate('SELECT * FROM law_requests WHERE id = ?'), [id]);
      if (!rq) throw Object.assign(new Error('Pengajuan tidak ditemukan.'), { status: 404 });
      if (rq.status !== 'menunggu') throw Object.assign(new Error('Pengajuan ini sudah diputuskan.'), { status: 400 });
      const status = approve ? 'disetujui' : 'ditolak';
      await t.run('UPDATE law_requests SET status = ?, decided_at = ?, decided_by = ? WHERE id = ?',
        [status, Date.now(), req.userId, id]);
      let detail = '';
      if (approve && rq.kind === 'tangkap') {
        const until = Date.now() + JAIL_DURATION_MS;
        await t.run('UPDATE citizens SET jailed_until = ? WHERE id = ?', [until, rq.target_id]);
        detail = `Penangkapan disetujui — target dipenjara 24 jam (sampai ${new Date(until).toLocaleString('id-ID')}).`;
        await t.run("INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?) RETURNING id",
          [rq.target_id, 'HUKUM', 'Kamu ditangkap!', `Admin menyetujui penangkapan terhadapmu. Kamu di penjara 24 jam — tidak bisa kerja, chat, pasar, atau bepergian. Alasan: ${rq.reason}`, Date.now()]);
        await t.run("INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?) RETURNING id",
          [rq.requester_id, 'HUKUM', 'Penangkapan disetujui', `Admin menyetujui pengajuan penangkapanmu. Target dipenjara 24 jam.`, Date.now()]);
      } else if (approve && rq.kind === 'sita') {
        const target = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [rq.target_id]);
        // v7.0.46: jumlah sita (acuan USD) dipotong dari saldo lokal
        // target (dibatasi saldo lokalnya); kas negara menerima nilai
        // USD-nya kembali. Pesan memakai unit lokal target.
        const targetCur = await homeCurrencyFor(t, target);
        const wantedLocal = usdToLocal(Number(rq.amount_usd) || 0, targetCur.rate);
        const seizedLocal = Math.min(wantedLocal, Math.max(0, Number(target?.usd || 0)));
        const seizedUsd = localToUsd(seizedLocal, targetCur.rate);
        if (seizedLocal > 0) {
          await t.run('UPDATE citizens SET usd = usd - ? WHERE id = ?', [seizedLocal, rq.target_id]);
          await t.run('UPDATE country SET treasury_usd = treasury_usd + ? WHERE id = ?', [seizedUsd, rq.country_id]);
          await t.run('INSERT INTO treasury_tx (kind, currency, amount, note, country_id, created_at) VALUES (?,?,?,?,?,?) RETURNING id',
            ['sita', 'usd', seizedUsd, `Penyitaan oleh Petugas Pajak (disetujui admin)`, rq.country_id, Date.now()]);
        }
        detail = `Penyitaan disetujui — ${fmtLocalMoney(seizedLocal, targetCur.code)} masuk kas negara.`;
        await t.run("INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?) RETURNING id",
          [rq.target_id, 'HUKUM', 'Uangmu disita!', `Admin menyetujui penyitaan ${fmtLocalMoney(seizedLocal, targetCur.code)} darimu. Uang masuk kas negara. Alasan: ${rq.reason}`, Date.now()]);
        await t.run("INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?) RETURNING id",
          [rq.requester_id, 'HUKUM', 'Penyitaan disetujui', `Admin menyetujui pengajuan penyitaanmu: ${fmtLocalMoney(seizedLocal, targetCur.code)} masuk kas negara.`, Date.now()]);
      } else {
        detail = `Pengajuan ${rq.kind === 'tangkap' ? 'penangkapan' : 'penyitaan'} ditolak admin.`;
        await t.run("INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?) RETURNING id",
          [rq.requester_id, 'HUKUM', 'Pengajuan ditolak', `Admin menolak pengajuan ${rq.kind === 'tangkap' ? 'penangkapan' : 'penyitaan'}mu.`, Date.now()]);
      }
      await logAction(t, req.userId, rq.target_id, approve ? `law_${rq.kind}_approve` : `law_${rq.kind}_reject`, detail);
      return { status, detail };
    });
    res.json({ ok: true, ...result });
  }));

  // Admin membebaskan tahanan lebih awal.
  app.post('/api/admin/law/release', authRequired, adminOnly, r(async (req, res) => {
    const citizenId = Number((req.body || {}).citizen_id);
    if (!citizenId) return res.status(400).json({ error: 'Warga tidak dikenal.' });
    const target = await one('SELECT * FROM citizens WHERE id = ?', [citizenId]);
    if (!target) return res.status(404).json({ error: 'Warga tidak ditemukan.' });
    await tx(async (t) => {
      await t.run('UPDATE citizens SET jailed_until = 0 WHERE id = ?', [citizenId]);
      await logAction(t, req.userId, citizenId, 'law_release', 'Tahanan dibebaskan lebih awal oleh admin.');
    });
    await notify(citizenId, 'HUKUM', 'Kamu bebas!', 'Admin membebaskanmu dari penjara lebih awal.');
    res.json({ ok: true });
  }));
}
