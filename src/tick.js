// Daily tick Parlementer: dunia maju 1 hari tiap tengah malam.
// Dipanggil otomatis saat ada request (cek tanggal) + interval 10 menit.
// Aman di Render free (tanpa cron eksternal): tick jalan saat ada yang membuka game.
import { sql, one, run, getParliamentOpensAt, recomputeAllRegionEducation } from './db.js';
import { declareCountryWar, parliamentPetitionNeeded, notifyCountry } from './api-civic.js';
import { grantChatDayRewards, wibDateStr } from './chat-leaderboard.js';
import { settleChatMissionFines } from './chat-missions.js';
import { processDueTransfers } from './api-transfer.js';
import { processDueDeposits } from './api-deposit.js';
import { settleShareDividends } from './api-shares.js';
import { fmtRp, fmtLocalMoney, homeCurrencyFor } from './util.js';
import { MILITARY_UNITS, worldEventFor, worldEventEndsDay, RETENTION, productionWithBonusCount, BUDGET_KINDS, BUDGET_DURATION_MS, CHAT_LB_MIN_DAILY, lawEffectText, COUNTRY_IDEOLOGIES, GOVERNMENT_SYSTEMS, systemDef, COUNTRY_JOIN_MIN_YES, DAY_MS, ELECTION_VOTE_MS, PRESIDENT_ELECTION_DELAY_DAYS, PARLIAMENT_ELECTION_CYCLE_DAYS, WAR_DECLARE_NOTICE_MS, hasParliamentMajority, COUNTRY_NAME_PLACEHOLDER, companyProductionTierOf, tieredName, companyProduct, companyDailyOutput, productionInputsForProduct, substitutableValue, planTierSubstitution, normalizeCityFactor, computeCityIndex, regionRateFromIndex, NO_COUNTRY_TREASURY_SCORE, usdToLocal } from './game.js';
import { processBankDaily } from './api-bank.js';

function todayStr(d = new Date()) { return d.toISOString().slice(0, 10); }

// Jadwalkan pemilu PER NEGARA (redesain dunia — dulu satu pasang pemilu
// global). Dijalankan tiap tick + saat server siap (app.js ensureReady).
// - Presiden: pemilu otomatis tiap 7 hari HANYA untuk sistem presidensial /
//   parlementer. Imperial/diktator TIDAK punya pemilu otomatis — pemilu
//   pengisi kekosongan dijadwalkan sekali bila jabatan presiden kosong.
// - Parlemen: pemilu PERTAMA paling cepat saat parlemen dibuka
//   (28 Nov 2026 20:00 WIB — dari db_meta, bukan hardcode tanggal):
//   opens_at = max(parOpensAt, now). Siklus 30 hari HANYA untuk pemilu
//   parlemen BERIKUTNYA (setelah satu pemilu parlemen negara itu berstatus
//   closed) — v5.7.5 (aturan pemilik 28 Nov 2026: "kenapa pemilu belum
//   dimulai?"). Negara baru sudah membawa jadwal pemilu pertamanya dari
//   pendirian (POST /api/countries) — fungsi ini hanya mengisi bila belum ada.
//
// (Tahap 8) INSERT ATOMIK: dulu SELECT lalu INSERT — dua panggilan
// bersamaan (cold start serverless ganda, ensureReady + tick di request
// yang sama) bisa sama-sama melihat "belum ada" lalu sama-sama INSERT,
// menghasilkan pemilu ganda per negara+tipe. Sekarang satu statement
// INSERT ... SELECT ... WHERE NOT EXISTS, dan indeks unik parsial
// idx_elections_one_active (migrateStage8Columns) menolak duplikat sebagai
// pengaman terakhir — pelanggaran unik (23505 / UNIQUE constraint) ditelan,
// error lain tetap dilempar.
export async function ensureElections() {
  const now = Date.now();
  const parOpensAt = await getParliamentOpensAt();
  const countries = await sql('SELECT * FROM country');
  // (v8.0.79, Lane 8 — hemat query): tiga cek keberadaan pemilu dihitung
  // SEKALI untuk semua negara (dulu sampai 3 query PER negara — cek
  // presiden, cek parlemen, cek parlemen tertutup). Di bawah hanya
  // keberadaan yang dipakai, jadi himpunan country_id sudah cukup
  // (Number() menyeragamkan tipe id antar dialek; baris tanpa negara
  // — arsip era negara tunggal — disaring).
  const idSet = (rows) => new Set(rows.map((r) => r.country_id).filter((v) => v !== null && v !== undefined).map((v) => Number(v)));
  const presSet = idSet(await sql("SELECT country_id FROM elections WHERE type = 'president' AND status IN ('scheduled','open')"));
  const parlSet = idSet(await sql("SELECT country_id FROM elections WHERE type = 'parliament' AND status IN ('scheduled','open')"));
  const parlClosedSet = idSet(await sql("SELECT country_id FROM elections WHERE type = 'parliament' AND status = 'closed'"));
  const insertElection = async (country, type, opens) => {
    try {
      await run(`INSERT INTO elections (type, status, opens_at, closes_at, country_id, created_at)
        SELECT ?, 'scheduled', ?, ?, ?, ? WHERE NOT EXISTS
        (SELECT 1 FROM elections WHERE country_id = ? AND type = ? AND status IN ('scheduled','open'))`,
        [type, opens, opens + ELECTION_VOTE_MS, country.id, now, country.id, type]);
    } catch (e) {
      if (/23505|UNIQUE constraint/i.test(e.message || '') || e.code === '23505') return;
      throw e;
    }
  };
  for (const country of countries) {
    const needsPresident = systemDef(country.system).autoPresidentElection || !country.president_id;
    if (!presSet.has(Number(country.id)) && needsPresident) {
      await insertElection(country, 'president', now + PRESIDENT_ELECTION_DELAY_DAYS * DAY_MS);
    }
    if (!parlSet.has(Number(country.id))) {
      // v5.7.5: pemilu parlemen PERTAMA (belum pernah ada yang closed)
      // dibuka langsung saat parlemen buka; siklus 30 hari hanya untuk
      // pemilu BERIKUTNYA (setelah satu pemilu parlemen selesai/closed).
      // Petisi TETAP menjadi gate pembukaan (processDueElections) — jadwal
      // yang dimajukan tidak melonggarkan petisi.
      const opens = parlClosedSet.has(Number(country.id)) ? now + PARLIAMENT_ELECTION_CYCLE_DAYS * DAY_MS : Math.max(parOpensAt, now);
      await insertElection(country, 'parliament', opens);
    }
  }
}

// Petisi pembuka pemilu parlemen (v5.7.0, Tugas 6): terpenuhi bila
// MASING-MASING wilayah negara itu punya >= ambang pendukung — 1 untuk
// pemilu parlemen PERTAMA, 5 untuk siklus berikutnya (v6.0.0, ambang
// pertama 3→1 per perintah pemilik 29 Nov 2026 17:52 WIB; lihat
// parliamentPetitionNeeded di api-civic.js). Dukungan dihitung dari
// election_petitions; pendukung yang sudah pindah kewarganegaraan tidak
// lagi dihitung (JOIN home_region_id).
// CATATAN: wilayah yang total warganya < ambang tidak akan pernah
// memenuhi petisi — pemilu parlemen negara itu tidak bisa dibuka sampai
// wilayah tersebut punya cukup warga (aturan pemilik).
export async function parliamentPetitionMet(election) {
  if (!election?.country_id) return false;
  const regions = await sql('SELECT id FROM regions WHERE country_id = ?', [election.country_id]);
  if (!regions.length) return false;
  const needed = await parliamentPetitionNeeded(election.country_id);
  for (const r of regions) {
    const row = await one(
      `SELECT COUNT(*) AS n FROM election_petitions ep JOIN citizens c ON c.id = ep.citizen_id AND c.home_region_id = ep.region_id
       WHERE ep.election_id = ? AND ep.region_id = ?`, [election.id, r.id]);
    if ((row?.n || 0) < needed) return false;
  }
  return true;
}

async function notify(citizenId, category, title, content = '') {
  await run('INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?) RETURNING id',
    [citizenId, category, title, content, Date.now()]);
}

async function notifyAll(category, title, content = '') {
  await run('INSERT INTO notifications (citizen_id, category, title, content, created_at) SELECT id, ?, ?, ?, ? FROM citizens',
    [category, title, content, Date.now()]);
}

// Terapkan efek UU yang disahkan ke baris country MILIKNYA (Tahap 5,
// BUG-9 + redesain dunia). kind 'general' tidak mengubah angka apa pun.
// effect_applied = 1 menandai UU sudah diterapkan (idempotent bila tick
// diulang). UU tanpa country_id (arsip era negara tunggal) dilewati.
async function applyLawEffect(law) {
  const kind = law.kind || 'general';
  if (!law.country_id) { await run('UPDATE laws SET effect_applied = 1 WHERE id = ?', [law.id]); return; }
  if (kind === 'tax_income') {
    await run('UPDATE country SET tax_income = ? WHERE id = ?', [Number(law.value), law.country_id]);
  } else if (kind === 'tax_import') {
    // (Tahap 7) UU pajak impor: tarif impor negara berubah 1–5%. Sebelumnya
    // jenis UU ini tidak ada — kolom tax_import tidak bisa diubah dan pasar
    // global mengabaikannya (selalu 2%). Sekarang tarifnya benar-benar
    // berlaku lewat getImportTaxRate.
    await run('UPDATE country SET tax_import = ? WHERE id = ?', [Number(law.value), law.country_id]);
  } else if (kind === 'admin_pay') {
    await run('UPDATE country SET admin_pay_mult = ? WHERE id = ?', [Number(law.value) / 100, law.country_id]);
  } else if (kind === 'travel') {
    await run('UPDATE country SET travel_tickets = ? WHERE id = ?', [Number(law.value), law.country_id]);
  } else if (kind === 'ideology') {
    const ide = COUNTRY_IDEOLOGIES[Math.round(Number(law.value))];
    if (ide) await run('UPDATE country SET ideology = ? WHERE id = ?', [ide.id, law.country_id]);
  } else if (kind === 'system') {
    const sys = GOVERNMENT_SYSTEMS[Math.round(Number(law.value))];
    if (sys) await run('UPDATE country SET system = ? WHERE id = ?', [sys.id, law.country_id]);
  }
  await run('UPDATE laws SET effect_applied = 1 WHERE id = ?', [law.id]);
}

// Mata uang daerah (v7.0.25): kurs tiap wilayah dihitung ulang tiap tick
// harian dari KEADAAN KOTA — populasi (domisili), produksi harian
// perusahaan, kas negara pemilik wilayah, aktivitas pasar 7 hari
// (transaksi selesai), pendidikan, dan skor kota bawaan. Rumus lengkap
// (bobot + normalisasi terhadap rata-rata seluruh wilayah) ada di
// game.js (computeCityIndex / regionRateFromIndex / normalizeCityFactor).
// Dijalankan SETELAH pendidikan wilayah dihitung ulang (langkah 1b)
// supaya faktor pendidikan segar. Dibungkus try/catch oleh pemanggil —
// kegagalan kurs tidak boleh menggagalkan tick (produksi/pemilu/perang).
export async function applyRegionCurrencyRates(now = Date.now()) {
  const regions = await sql('SELECT id, name, city_score, education, country_id FROM regions ORDER BY id');
  if (!regions.length) return { updated: 0 };
  const popRows = await sql('SELECT home_region_id AS region_id, COUNT(*) AS n FROM citizens WHERE home_region_id IS NOT NULL GROUP BY home_region_id');
  const popMap = Object.fromEntries(popRows.map((r) => [r.region_id, Number(r.n) || 0]));
  const companies = await sql('SELECT region_id, type, level, production_tier FROM companies');
  const prodMap = {};
  for (const co of companies) {
    prodMap[co.region_id] = (prodMap[co.region_id] || 0) + companyDailyOutput(co.type, companyProductionTierOf(co));
  }
  const since = now - 7 * DAY_MS;
  const txRows = await sql(
    `SELECT sc.home_region_id AS region_id, COUNT(*) AS n FROM market_tx t
     JOIN citizens sc ON sc.id = t.seller_id
     WHERE t.created_at > ? AND sc.home_region_id IS NOT NULL GROUP BY sc.home_region_id`, [since]);
  const txMap = Object.fromEntries(txRows.map((r) => [r.region_id, Number(r.n) || 0]));
  const treasuryRows = await sql('SELECT id, treasury_usd FROM country');
  const treasuryMap = Object.fromEntries(treasuryRows.map((r) => [r.id, Number(r.treasury_usd) || 0]));
  const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
  const avgPop = avg(regions.map((r) => popMap[r.id] || 0));
  const avgProd = avg(regions.map((r) => prodMap[r.id] || 0));
  const avgTr = avg(regions.map((r) => (r.country_id ? (treasuryMap[r.country_id] || 0) : 0)));
  const avgMk = avg(regions.map((r) => txMap[r.id] || 0));
  const avgEdu = avg(regions.map((r) => Number(r.education) || 0));
  const avgSc = avg(regions.map((r) => Number(r.city_score) || 0));
  let updated = 0;
  for (const r of regions) {
    const factors = {
      pop: normalizeCityFactor(popMap[r.id] || 0, avgPop),
      production: normalizeCityFactor(prodMap[r.id] || 0, avgProd),
      treasury: r.country_id ? normalizeCityFactor(treasuryMap[r.country_id] || 0, avgTr) : NO_COUNTRY_TREASURY_SCORE,
      market: normalizeCityFactor(txMap[r.id] || 0, avgMk),
      education: normalizeCityFactor(Number(r.education) || 0, avgEdu),
      cityScore: normalizeCityFactor(Number(r.city_score) || 0, avgSc),
    };
    const cityIndex = Math.round(computeCityIndex(factors) * 100) / 100;
    const rate = regionRateFromIndex(cityIndex);
    await run('UPDATE regions SET exchange_rate = ?, city_index = ?, currency_factors = ? WHERE id = ?',
      [rate, cityIndex, JSON.stringify(factors), r.id]);
    updated += 1;
  }
  return { updated };
}

export async function runDailyTick() {
  const world = await one('SELECT * FROM world WHERE id = 1');
  const today = todayStr();
  if (!world || world.last_tick_date === today) return { ticked: false, day: world?.day || 1 };
  // Klaim hari ini secara atomik SEBELUM mengerjakan apa pun: di serverless
  // beberapa instance bisa menerima request bersamaan dan menjalankan tick
  // yang sama — tanpa klaim ini, hari bisa maju 2× dan produksi/notifikasi
  // bisa terduplikasi. Yang gagal klaim langsung berhenti.
  // Catatan: bila proses crash di tengah tick setelah klaim, tick hari itu
  // terlewat (aman — tidak ada duplikasi; tick berikutnya jalan besok).
  const claimed = await run('UPDATE world SET last_tick_date = ? WHERE id = 1 AND last_tick_date <> ?', [today, today]);
  if (claimed.changes === 0) return { ticked: false, day: world.day };
  const now = Date.now();

  // 1) Warga: energi pulih penuh ke BATAS masing-masing (Tahap 4:
  // 100 + 5×(level−1), +20 Premium, +10 RS Lapangan — satu rumus
  // energyCapFor, bukan lagi hardcode 100/110/120), jatah harian reset,
  // kelelahan pulih sebagian. Jam regen ikut diperbarui ke sekarang.
  await run(`UPDATE citizens SET
    energy = 100 + 5 * (CASE WHEN level > 1 THEN level - 1 ELSE 0 END)
      + CASE WHEN (SELECT premium_until FROM users WHERE users.id = citizens.user_id) > ? THEN 20 ELSE 0 END
      + CASE WHEN EXISTS (SELECT 1 FROM convoys WHERE citizen_id = citizens.id AND building = 'health' AND expires_at > ?) THEN 10 ELSE 0 END,
    energy_updated_at = ?,
    bread_today = 0, energy_spent_today = 0,
    chat_today = 0, fatigue = CASE WHEN fatigue > 2000 THEN fatigue - 2000 ELSE 0 END`,
    [now, now, now]);
  // (Tahap 7) Reset misi harian: dulu `missions = '{}'` di UPDATE di atas
  // (kolom JSON sudah dihapus) — sekarang hapus baris progres + klaim misi
  // dari tabel relasional. Kronik TIDAK direset (progres tutorial permanen).
  await run('DELETE FROM mission_progress');
  await run('DELETE FROM mission_claims');

  // 1c) Denda misi chat wajib (v7.0.8, perintah pemilik 20:14 WIB): pemain
  // yang kemarin tidak menyelesaikan KEDUA misi chat (Global 5× DAN
  // Indonesia 5×) kena denda 20 emas sekali per hari — idempotent via
  // watermark db_meta + UNIQUE chat_mission_fines (lihat
  // settleChatMissionFines di src/chat-missions.js). Dibungkus try/catch:
  // kegagalan denda tidak boleh menggagalkan tick (produksi/pemilu/perang).
  try {
    const fine = await settleChatMissionFines({ one, sql, run }, now);
    if (fine.fined) console.log(`[tick] denda misi chat: ${fine.fined} pemain, hari ${fine.days.join(',')}`);
  } catch (e) { console.error('[tick] denda misi chat gagal:', e.message); }

  // 1b) Pendidikan kota (v6.0.14): Pendidikan tiap wilayah = rata-rata
  // atribut Pendidikan warga yang berdomisili di sana (home_region_id).
  // Satu query ringan per wilayah (17 wilayah); wilayah tanpa warga
  // mempertahankan nilai terakhirnya.
  await recomputeAllRegionEducation({ one, run, sql });

  // 1d) Mata uang daerah (v7.0.25): kurs tiap wilayah dihitung ulang
  // dari keadaan kota (lihat applyRegionCurrencyRates). Dibungkus
  // try/catch: kegagalan kurs tidak boleh menggagalkan tick.
  try {
    const cur = await applyRegionCurrencyRates(now);
    console.log(`[tick] kurs mata uang daerah: ${cur.updated} wilayah`);
  } catch (e) { console.error('[tick] kurs mata uang daerah gagal:', e.message); }

  // 2) Produksi perusahaan -> inventaris pemilik.
  // (v7.0.26) Catat unit yang BENAR-BENAR diproduksi tiap perusahaan —
  // dipakai settleShareDividends di bawah (dividen hanya dari produksi
  // nyata; perusahaan yang stoknya habis = 0 unit = tanpa dividen).
  const produced = new Map();
  const productionBonusCount = new Map((await sql(
    "SELECT citizen_id, COUNT(*) AS n FROM convoys WHERE building IN ('industry', 'workshop') AND expires_at > ? GROUP BY citizen_id", [now]))
    .map((r) => [r.citizen_id, Number(r.n) || 0]));
  const companies = await sql('SELECT * FROM companies');
  // (v8.0.79, Lane 8 — hemat query): peta id komoditas dimuat SEKALI di
  // sini (dulu 1 query `SELECT id FROM commodities WHERE name = ?` PER
  // bahan PER perusahaan + 1 PER perusahaan untuk hasil produksinya —
  // nama komoditas yang sama diulang di tiap perusahaan). Tabel komoditas
  // kecil + hanya dibaca, jadi cache per-tick aman (tidak ada tulis
  // komoditas selama tick berjalan).
  const commodityIds = new Map((await sql('SELECT id, name FROM commodities')).map((r) => [r.name, r.id]));
  for (const co of companies) {
    // v6.0.24: hasil harian SETINGKAT — bahan mentah 20÷tingkat, barang
    // jadi tetap (companyDailyOutput). v7.0.50: "tingkat" di sini adalah
    // tingkat PRODUKSI efektif (companyProductionTierOf) — pemilik boleh
    // memilih produksi di bawah tingkat perusahaannya; NULL = ikuti
    // tingkat perusahaan (perilaku lama persis).
    const ptier = companyProductionTierOf(co);
    const baseAmount = companyDailyOutput(co.type, ptier);
    // Bonus konvoi (Tahap 3, BUG-7; v7.0.81: Bengkel Lapangan menumpuk):
    // tiap bangunan produksi aktif (Gudang Industri + Bengkel Lapangan,
    // lihat PRODUCTION_BUILDINGS di game.js) mengalikan produksi ×1,1 —
    // dua bangunan aktif = ×1,21.
    const amount = productionWithBonusCount(baseAmount, productionBonusCount.get(co.owner_id) || 0);
    // v6.0.24 — produksi BERTINGKAT: perusahaan tingkat L menghasilkan
    // barang tingkat L (tingkat 1 = perilaku lama persis).
    let commodity = co.resource || '';
    if (co.type === 'factory') commodity = companyProduct(co);
    if (co.type === 'light') commodity = 'Makanan';
    if (co.type === 'heavy') commodity = 'Drone';
    if (!commodity || amount <= 0) continue;
    // Tahap 6 — rantai produksi penuh: SEMUA jenis perusahaan butuh bahan
    // baku (productionInputsForProduct di game.js — satu sumber kebenaran dengan
    // bonus shift). Bila bahan kurang, produksi hanya sebanyak bahannya
    // cukup (bisa 0 + notifikasi).
    // (v4.6.0, saran LIO): bahan diambil dari STOK PERUSAHAAN
    // (company_stock — diisi pemilik lewat halaman Industri), BUKAN LAGI
    // diam-diam dari inventaris pemilik.
    // v6.0.24: stok yang dipakai HARUS setingkat perusahaan — tanpa
    // fallback (Besi T1 murah tidak boleh jadi barang T5).
    // v7.0.16: bahan 1 tingkat DI ATAS bisa menggantikan (1 unit T+1 =
    // 2 unit setingkat, T+2 = 4×, dst., komoditas sama) — pakai setingkat
    // dulu, lalu tingkat atas; konsumsi unit utuh (kelebihan hangus).
    let produce = amount;
    // v6.0.32: resep per PRODUK (Pabrik Minuman Energi = Gandum).
    const inputs = productionInputsForProduct(co.type, commodity, ptier);
    const usedInputs = [];
    for (const input of inputs) {
      const inputId = commodityIds.get(input.commodity);
      const rows = inputId ? await sql('SELECT * FROM company_stock WHERE company_id = ? AND commodity_id = ? AND tier >= ? ORDER BY tier', [co.id, inputId, ptier]) : [];
      const value = substitutableValue(rows, ptier);
      produce = Math.min(produce, Math.floor(value / input.perUnit));
      usedInputs.push({ input, rows, value });
    }
    const stockText = (idx) => {
      const rows = usedInputs[idx].rows;
      if (!rows.length) return `0× ${tieredName(inputs[idx].commodity, ptier)}`;
      return rows.map((r) => `${r.qty}× ${tieredName(inputs[idx].commodity, r.tier)}`).join(', ');
    };
    if (inputs.length && produce <= 0) {
      await notify(co.owner_id, 'EKONOMI', `${co.name} kekurangan bahan`,
        `${co.name} tidak berproduksi hari ini: stok bahan habis (butuh ${inputs.map((i) => `${amount * i.perUnit}× ${tieredName(i.commodity, ptier)}`).join(' + ')}; stok sekarang ${inputs.map((i, idx) => stockText(idx)).join(', ')}). Isi stok dari halaman Industri → PERUSAHAANKU → ISI BAHAN.`);
      continue;
    }
    // Konsumsi per rencana substitusi (setingkat dulu, lalu tingkat atas).
    const consumedDesc = [];
    for (const { input, rows } of usedInputs) {
      const need = produce * input.perUnit;
      if (need <= 0) continue;
      const { plan, covered } = planTierSubstitution(need, rows, ptier);
      if (!covered) { produce = 0; break; } // stok berubah bersamaan — lewati hari ini
      for (const p of plan) {
        const row = rows.find((r) => Number(r.tier) === p.tier);
        if (!row) { produce = 0; break; } // stok hilang bersamaan — lewati hari ini
        const took = await run('UPDATE company_stock SET qty = qty - ? WHERE id = ? AND qty >= ?', [p.units, row.id, p.units]);
        if (!took.changes) { produce = 0; break; } // stok berubah bersamaan — lewati hari ini
        consumedDesc.push(`${p.units}× ${tieredName(input.commodity, p.tier)}`);
      }
      if (produce <= 0) break;
    }
    if (produce <= 0) continue;
    const comId = commodityIds.get(commodity);
    if (!comId) continue;
    const inv = await one('SELECT * FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = ?', [co.owner_id, comId, ptier]);
    if (inv) await run('UPDATE inventory SET qty = qty + ? WHERE id = ?', [produce, inv.id]);
    else await run('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,?,?) RETURNING id', [co.owner_id, comId, ptier, produce]);
    produced.set(co.id, { units: produce, commodity, level: ptier });
    await notify(co.owner_id, 'EKONOMI', 'Produksi perusahaan',
      inputs.length
        ? `${co.name} mengolah ${consumedDesc.join(' + ')} menjadi ${produce}× ${tieredName(commodity, ptier)} hari ini.`
        : `${co.name} memproduksi ${produce}× ${tieredName(commodity, ptier)} hari ini.`);
  }

  // 2b) Dividen saham (v7.0.26): perusahaan publik yang berproduksi hari
  // ini membagikan dividen ke pemegang sahamnya. Dibungkus try/catch —
  // kegagalan dividen tidak boleh menggagalkan tick (produksi/pemilu/perang).
  try {
    await settleShareDividends(produced);
  } catch (e) { console.error('[tick] dividen saham gagal:', e.message); }

  // 3) Pemilu — PINDAH ke processDueElections() (v6.0.41, lihat di
  // bawah, sebelum activateDeclaredWars): buka/tutup pemilu kini
  // dicek tiap request lewat maybeTick, bukan lagi di tick harian
  // (tick harian hanya 1×/hari — pemilu bisa telat dibuka 24 jam).
  // Tidak ada lagi logika pemilu di sini supaya tidak ada dua jalur
  // yang membuka pemilu yang sama.
  await ensureElections();

  // 4) UU: tutup voting yang berakhir. (Tahap 5, BUG-9): UU yang lolos
  // kini benar-benar MENGUBAH angka negara (applyLawEffect) — bukan lagi
  // sekadar ganti status jadi 'executed'. UU umum tidak mengubah angka.
  const laws = await sql("SELECT * FROM laws WHERE status = 'voting' AND ends_at <= ?", [now]);
  for (const law of laws) {
    if (law.yes > law.no) {
      await run("UPDATE laws SET status = 'executed' WHERE id = ?", [law.id]);
      await applyLawEffect(law);
      await notify(law.proposer_id, 'POLITIK', 'UU-mu disahkan', `"${law.title}" lolos voting dan mulai berlaku. ${lawEffectText(law.kind || 'general', law.value)}`);
    } else {
      await run("UPDATE laws SET status = 'failed' WHERE id = ?", [law.id]);
      await notify(law.proposer_id, 'POLITIK', 'UU-mu gagal', `"${law.title}" tidak lolos voting.`);
    }
  }

  // 4b) Anggaran (Tahap 5): tutup voting yang berakhir. Lolos = potong
  // biaya dari kas negara (bila kas kurang, anggaran gagal dengan
  // pemberitahuan) + efek berlaku 7 hari (country.budget_kind/until).
  // Anggaran baru menggantikan anggaran yang sedang berlaku.
  const budgets = await sql("SELECT * FROM budgets WHERE status = 'voting' AND ends_at <= ?", [now]);
  for (const b of budgets) {
    // Anggaran tanpa negara (arsip era negara tunggal) ditutup gagal.
    if (!b.country_id) { await run("UPDATE budgets SET status = 'failed' WHERE id = ?", [b.id]); continue; }
    if (b.yes > b.no) {
      const country = await one('SELECT * FROM country WHERE id = ?', [b.country_id]);
      if (!country) { await run("UPDATE budgets SET status = 'failed' WHERE id = ?", [b.id]); continue; }
      if (Number(country.treasury) < b.amount) {
        await run("UPDATE budgets SET status = 'failed' WHERE id = ?", [b.id]);
        await notify(b.proposer_id, 'POLITIK', 'Anggaran gagal dicairkan', `"${BUDGET_KINDS[b.kind]?.label || b.kind}" lolos voting, tetapi kas ${country.name || COUNTRY_NAME_PLACEHOLDER} tidak cukup (${b.amount} emas dibutuhkan).`);
      } else {
        await run('UPDATE country SET treasury = treasury - ?, budget_kind = ?, budget_until = ? WHERE id = ?',
          [b.amount, b.kind, now + BUDGET_DURATION_MS, country.id]);
        await run("INSERT INTO treasury_tx (kind, currency, amount, note, country_id, created_at) VALUES ('anggaran','gold',?,?,?,?) RETURNING id",
          [-b.amount, `Anggaran disahkan: ${BUDGET_KINDS[b.kind]?.label || b.kind} (7 hari)`, country.id, now]);
        await run("UPDATE budgets SET status = 'passed' WHERE id = ?", [b.id]);
        await notify(b.proposer_id, 'POLITIK', 'Anggaran disahkan', `"${BUDGET_KINDS[b.kind]?.label || b.kind}" lolos voting (${b.amount} emas dari kas ${country.name || COUNTRY_NAME_PLACEHOLDER}) dan berlaku 7 hari.`);
      }
    } else {
      await run("UPDATE budgets SET status = 'failed' WHERE id = ?", [b.id]);
      await notify(b.proposer_id, 'POLITIK', 'Anggaran gagal', `"${BUDGET_KINDS[b.kind]?.label || b.kind}" tidak lolos voting.`);
    }
  }

  // 4c) Pemakzulan (Tahap 5): tutup voting yang berakhir. Lolos = presiden
  // dicopot (president_id = NULL) sampai pemilu berikutnya; semua warga
  // diberitahu. Gagal = presiden tetap menjabat.
  const impeachments = await sql("SELECT * FROM impeachments WHERE status = 'voting' AND ends_at <= ?", [now]);
  for (const imp of impeachments) {
    if (!imp.country_id) { await run("UPDATE impeachments SET status = 'failed' WHERE id = ?", [imp.id]); continue; }
    const impCountry = await one('SELECT * FROM country WHERE id = ?', [imp.country_id]);
    const title = impCountry ? systemDef(impCountry.system).presidentTitle : 'Presiden';
    if (imp.yes > imp.no) {
      await run("UPDATE impeachments SET status = 'passed' WHERE id = ?", [imp.id]);
      await run('UPDATE country SET president_id = NULL WHERE id = ? AND president_id = ?', [imp.country_id, imp.president_id]);
      await notify(imp.president_id, 'POLITIK', 'Kamu dimakzulkan', `Parlemen meloloskan pemakzulan — kamu tidak lagi menjadi ${title}.`);
      await notifyAll('POLITIK', `${title} dimakzulkan`, `Parlemen meloloskan pemakzulan. Jabatan ${title.toLowerCase()} kosong sampai pemilu berikutnya.`);
    } else {
      await run("UPDATE impeachments SET status = 'failed' WHERE id = ?", [imp.id]);
      await notify(imp.president_id, 'POLITIK', 'Pemakzulan gagal', `Parlemen menolak pemakzulan terhadapmu — kamu tetap menjadi ${title}.`);
    }
  }

  // 4d) Unifikasi wilayah (redesain dunia): tutup voting yang berakhir.
  // Lolos bila YA > TIDAK dan YA minimal 3 — wilayah bergabung ke negara
  // tujuan (hanya bila wilayahnya masih merdeka saat ditutup). Gagal bila
  // tidak memenuhi syarat. Warga wilayah itu diberitahu hasilnya.
  const joins = await sql("SELECT * FROM country_joins WHERE status = 'voting' AND ends_at <= ?", [now]);
  for (const j of joins) {
    const country = await one('SELECT * FROM country WHERE id = ?', [j.country_id]);
    const region = await one('SELECT * FROM regions WHERE id = ?', [j.region_id]);
    const passed = country && region && !region.country_id && j.yes > j.no && j.yes >= COUNTRY_JOIN_MIN_YES;
    if (passed) {
      await run("UPDATE country_joins SET status = 'passed' WHERE id = ?", [j.id]);
      await run("UPDATE regions SET country_id = ?, controller = 'negara', controller_id = ? WHERE id = ? AND country_id IS NULL", [j.country_id, j.country_id, j.region_id]);
      // Notifikasi ke WARGA wilayah itu (kewarganegaraan = home_region_id),
      // bukan sekadar yang sedang berada di sana.
      await run('INSERT INTO notifications (citizen_id, category, title, content, created_at) SELECT id, ?, ?, ?, ? FROM citizens WHERE home_region_id = ?',
        ['POLITIK', `${region.name} bergabung dengan ${country.name || COUNTRY_NAME_PLACEHOLDER}`, `Voting unifikasi lolos (${j.yes} YA vs ${j.no} TIDAK). ${region.name} kini bagian dari ${country.name || COUNTRY_NAME_PLACEHOLDER}.`, now, j.region_id]);
      await notify(j.proposer_id, 'POLITIK', 'Unifikasi berhasil', `${region.name} resmi bergabung dengan ${country.name || COUNTRY_NAME_PLACEHOLDER}.`);
    } else {
      await run("UPDATE country_joins SET status = 'failed' WHERE id = ?", [j.id]);
      await notify(j.proposer_id, 'POLITIK', 'Unifikasi gagal', `Voting unifikasi ${region?.name || 'wilayahmu'} ke ${country?.name || 'negara tujuan'} tidak lolos (${j.yes} YA vs ${j.no} TIDAK${j.yes < COUNTRY_JOIN_MIN_YES ? ` — butuh minimal ${COUNTRY_JOIN_MIN_YES} suara YA` : ''}).`);
    }
  }

  // 4e) Mosi perang — PINDAH ke processDueWarMotions() (v8.0.73, lihat di
  // bawah, sebelum activateDeclaredWars): tutup voting kini dicek tiap
  // request lewat maybeTick, bukan lagi di tick harian (tick harian hanya
  // 1x/hari — mosi 5 jam bisa telat ditutup sampai ~19 jam; kasus nyata
  // 6 Des 2026: mosi Vincent berakhir ~13 WIB tapi masih 'voting' 20:14
  // WIB). Tidak ada lagi logika mosi perang di sini supaya tidak ada dua
  // jalur yang menutup mosi yang sama.

  // 4f) Mosi nama negara (v5.7.0): tutup voting yang berakhir. Lolos bila
  // YA > 50% dari suara yang masuk (mayoritas 51%+, v7.0.20 — bukan 31
  // tetap) — lalu country.name diisi (keunikan dicek ulang: bila nama
  // sudah dipakai negara lain, mosi tetap 'passed' tapi nama tidak berubah
  // — dicatat di notifikasi pengusul).
  const nameMotions = await sql("SELECT * FROM name_motions WHERE status = 'voting' AND ends_at <= ?", [now]);
  for (const m of nameMotions) {
    const passed = hasParliamentMajority(m.yes, m.no);
    if (passed) {
      const dup = await one('SELECT id FROM country WHERE LOWER(name) = LOWER(?) AND id <> ?', [m.name, m.country_id]);
      if (dup) {
        await run("UPDATE name_motions SET status = 'failed' WHERE id = ?", [m.id]);
        await notify(m.proposer_id, 'POLITIK', 'Mosi nama gagal diterapkan', `Mosi penetapan nama "${m.name}" lolos voting, tetapi nama itu sudah dipakai negara lain — nama negaramu tidak berubah.`);
      } else {
        await run("UPDATE name_motions SET status = 'passed' WHERE id = ?", [m.id]);
        await run('UPDATE country SET name = ? WHERE id = ?', [m.name, m.country_id]);
        await notify(m.proposer_id, 'POLITIK', 'Negara resmi bernama', `Parlemen menetapkan nama negaramu: ${m.name}.`);
      }
    } else {
      await run("UPDATE name_motions SET status = 'failed' WHERE id = ?", [m.id]);
      await notify(m.proposer_id, 'POLITIK', 'Mosi nama gagal', `Mosi penetapan nama "${m.name}" tidak lolos voting parlemen (${m.yes} YA vs ${m.no} TIDAK — butuh YA lebih dari 50% dari suara yang masuk).`);
    }
  }

  // 5) Perang: tutup yang berakhir, tentukan pemenang — dan UBAH
  // KEPEMILIKAN WILAYAH (Tahap 6, BUG-10): perang yang dimenangkan
  // benar-benar mengubah pengendali wilayah. Hasil tergantung JENIS
  // perang (v5.7.0):
  //   - 'country_war' (negara vs negara): penyerang menang -> wilayah
  //     DIJAJAH (occupied_by = negara penyerang, occupied_from = negara
  //     asal; country_id TETAP negara asal). Pembela menang -> tidak ada
  //     perubahan.
  //   - 'liberation' (pemberontakan di wilayah jajahan): pemberontak
  //     menang -> wilayah DIBEBASKAN (occupied_by/from dibersihkan,
  //     kembali ke negara asal). Pembela (penjajah) menang -> tetap dijajah.
  //   - 'rebellion' (lama): penyerang menang -> wilayah lepas dari
  //     negaranya (country_id NULL) dan dikuasai panglima perang
  //     (controller='pemberontak'); pembela menang di wilayah pemberontak
  //     -> dibebaskan (controller='bebas'); pembela menang di wilayah
  //     bernegara -> tidak ada perubahan.
  const wars = await sql("SELECT * FROM wars WHERE status = 'active' AND ends_at <= ?", [now]);
  for (const w of wars) {
    const winner = w.score_a > w.score_d ? 'attacker' : 'defender';
    await run("UPDATE wars SET status = 'ended', winner = ? WHERE id = ?", [winner, w.id]);
    const attackerWinText = w.kind === 'country_war'
      ? `${w.attacker_label} memenangkan perang atas wilayah ini.`
      : w.kind === 'liberation'
        ? 'Pemberontakan berhasil — wilayah ini dibebaskan dari penjajahan.'
        : 'Pemberontak memenangkan wilayah ini.';
    const fighters = await sql('SELECT DISTINCT citizen_id FROM war_attacks WHERE war_id = ?', [w.id]);
    for (const f of fighters) {
      await notify(f.citizen_id, 'PERANG', `Perang ${w.name} berakhir`,
        winner === 'attacker' ? attackerWinText : `${w.defender_label || 'Pembela'} berhasil mempertahankan wilayah ini.`);
    }
    const region = await one('SELECT * FROM regions WHERE id = ?', [w.region_id]);
    if (!region) continue;
    if (w.kind === 'country_war') {
      if (winner === 'attacker') {
        // Hanya jajah bila wilayahnya masih milik negara bertahan (bukan
        // sudah direbut/dijajah pihak lain sejak perang dimulai).
        if (region.country_id === w.defender_country_id && !region.occupied_by) {
          await run('UPDATE regions SET occupied_by = ?, occupied_from = ? WHERE id = ?', [w.attacker_country_id, w.defender_country_id, w.region_id]);
          const attackerCountry = w.attacker_country_id ? await one('SELECT name FROM country WHERE id = ?', [w.attacker_country_id]) : null;
          const aName = attackerCountry?.name || COUNTRY_NAME_PLACEHOLDER;
          await run('INSERT INTO notifications (citizen_id, category, title, content, created_at) SELECT id, ?, ?, ?, ? FROM citizens WHERE home_region_id = ?',
            ['PERANG', `${region.name} dijajah`, `${aName} merebut ${region.name} — wilayah ini kini dijajah oleh ${aName}. Pajak pasar wilayah ini mengalir ke kas penjajah.`, now, w.region_id]);
        }
      }
      // Pembela menang: tidak ada perubahan.
    } else if (w.kind === 'liberation') {
      if (winner === 'attacker' && region.occupied_by) {
        await run('UPDATE regions SET occupied_by = NULL, occupied_from = NULL WHERE id = ?', [w.region_id]);
        await run('INSERT INTO notifications (citizen_id, category, title, content, created_at) SELECT id, ?, ?, ?, ? FROM citizens WHERE home_region_id = ?',
          ['PERANG', `${region.name} dibebaskan`, `Pemberontakan berhasil — ${region.name} bebas dari penjajahan dan kembali ke negara asalnya.`, now, w.region_id]);
      }
      // Pembela (penjajah) menang: wilayah tetap dijajah.
    } else {
      if (winner === 'attacker') {
        const top = await sql("SELECT citizen_id, SUM(damage) AS dmg FROM war_attacks WHERE war_id = ? AND side = 'attacker' GROUP BY citizen_id ORDER BY dmg DESC, citizen_id ASC LIMIT 1", [w.id]);
        const warlordId = top[0]?.citizen_id || null;
        const warlord = warlordId ? await one('SELECT u.username FROM citizens c JOIN users u ON u.id = c.user_id WHERE c.id = ?', [warlordId]) : null;
        await run("UPDATE regions SET country_id = NULL, controller = 'pemberontak', controller_id = ? WHERE id = ?", [warlordId, w.region_id]);
        // Beritahu warga wilayah itu (kewarganegaraan = home_region_id).
        await run('INSERT INTO notifications (citizen_id, category, title, content, created_at) SELECT id, ?, ?, ?, ? FROM citizens WHERE home_region_id = ?',
          ['PERANG', `${region.name} jatuh ke tangan pemberontak`, warlord ? `${warlord.username} kini menguasai ${region.name} setelah memenangkan perang. Pajak pasar wilayah ini kini mengalir kepadanya.` : `${region.name} kini dikuasai pemberontak.`, now, w.region_id]);
        if (warlordId) await notify(warlordId, 'PERANG', `Kamu menguasai ${region.name}`, `Kamu menjadi panglima perang ${region.name} — pajak pasar wilayah ini kini mengalir kepadamu selama kamu berkuasa.`);
      } else if (region.controller === 'pemberontak') {
        await run("UPDATE regions SET controller = 'bebas', controller_id = NULL WHERE id = ?", [w.region_id]);
        await run('INSERT INTO notifications (citizen_id, category, title, content, created_at) SELECT id, ?, ?, ?, ? FROM citizens WHERE home_region_id = ?',
          ['PERANG', `${region.name} dibebaskan`, `Pembela berhasil merebut kembali ${region.name} dari pemberontak — wilayah ini kembali bebas.`, now, w.region_id]);
      }
    }
  }

  // 6) Penawaran valas kedaluwarsa -> kembalikan dana yang dikunci.
  // v7.0.46: refund dana terkunci (nilai Rupiah dipertahankan) —
  // dikonversi ke lokal pemilik di kurs SAAT INI.
  const expired = await sql('SELECT * FROM fx_offers WHERE expires_at <= ?', [now]);
  for (const o of expired) {
    const remaining = o.qty_gold - o.qty_filled;
    if (o.direction === 'sell') await run('UPDATE citizens SET gold = gold + ? WHERE id = ?', [remaining, o.citizen_id]);
    else {
      const ownerCur = await homeCurrencyFor({ one }, { home_region_id: (await one('SELECT home_region_id FROM citizens WHERE id = ?', [o.citizen_id]))?.home_region_id });
      await run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [usdToLocal(o.price * remaining, ownerCur.rate), o.citizen_id]);
    }
    await run('DELETE FROM fx_offers WHERE id = ?', [o.id]);
  }

  // 7) Konvoi kedaluwarsa (7 hari) roboh.
  await run('DELETE FROM convoys WHERE expires_at <= ?', [now]);

  // 8) Retensi data (Tahap 4, audit §5.6): hapus data lama yang tumbuh
  // tanpa batas — chat >90 hari, notifikasi TERBACA >30 hari, transaksi
  // pasar/valas + serangan perang >180 hari. Notifikasi yang belum dibaca,
  // buku kas negara (treasury_tx) dan pengumuman TIDAK dihapus.
  const pruned = {};
  pruned.chat = (await run('DELETE FROM chat_messages WHERE created_at < ?', [now - RETENTION.chatDays * 86400000])).changes;
  pruned.notifications = (await run('DELETE FROM notifications WHERE is_read = 1 AND created_at < ?', [now - RETENTION.notifReadDays * 86400000])).changes;
  pruned.market_tx = (await run('DELETE FROM market_tx WHERE created_at < ?', [now - RETENTION.txDays * 86400000])).changes;
  pruned.fx_history = (await run('DELETE FROM fx_history WHERE created_at < ?', [now - RETENTION.txDays * 86400000])).changes;
  pruned.war_attacks = (await run('DELETE FROM war_attacks WHERE created_at < ?', [now - RETENTION.txDays * 86400000])).changes;
  console.log(`[tick] retensi: ${JSON.stringify(pruned)}`);

  await run('UPDATE world SET day = day + 1, last_tick_date = ? WHERE id = 1', [today]);
  const after = await one('SELECT * FROM world WHERE id = 1');
  console.log(`[tick] Hari ${after.day} — ${today}`);

  // 9) Perawatan militer (Tahap 6): tiap unit menelan USD harian. Bila
  // saldo pemilik kurang, unit termahal desersi dulu (dihapus) sampai
  // biayanya cukup — saldo tidak pernah dibuat negatif. Pemilik diberi
  // tahu bila ada desersi.
  // v7.0.46: upkeep (acuan USD) dibayar dalam unit lokal pemilik di kurs
  // hari itu; desersi dihitung dalam lokal juga.
  const unitHolders = await sql('SELECT citizen_id, unit_type, qty FROM military_units WHERE qty > 0');
  const byCitizen = new Map();
  for (const u of unitHolders) {
    const list = byCitizen.get(u.citizen_id) || [];
    list.push(u);
    byCitizen.set(u.citizen_id, list);
  }
  for (const [citizenId, units] of byCitizen) {
    const upkeep = units.reduce((s, u) => s + (MILITARY_UNITS[u.unit_type]?.upkeep || 0) * u.qty, 0);
    if (upkeep <= 0) continue;
    const owner = await one('SELECT usd, home_region_id FROM citizens WHERE id = ?', [citizenId]);
    if (!owner) continue;
    const balance = Number(owner.usd) || 0;
    const ownerCur = await homeCurrencyFor({ one }, owner);
    let due = usdToLocal(upkeep, ownerCur.rate);
    if (balance >= due) {
      await run('UPDATE citizens SET usd = usd - ? WHERE id = ?', [due, citizenId]);
      continue;
    }
    // Desersi: hapus unit dengan perawatan tertinggi dulu, sampai biaya
    // sisa terjangkau saldo — atau semua unit bila saldo 0.
    const sorted = [...units].sort((a, b) => (MILITARY_UNITS[b.unit_type]?.upkeep || 0) - (MILITARY_UNITS[a.unit_type]?.upkeep || 0));
    const deserted = [];
    for (const u of sorted) {
      if (balance >= due) break;
      deserted.push(`${u.qty}× ${MILITARY_UNITS[u.unit_type]?.name || u.unit_type}`);
      await run('DELETE FROM military_units WHERE citizen_id = ? AND unit_type = ?', [citizenId, u.unit_type]);
      due -= usdToLocal((MILITARY_UNITS[u.unit_type]?.upkeep || 0) * u.qty, ownerCur.rate);
    }
    if (due > 0) await run('UPDATE citizens SET usd = usd - ? WHERE id = ? AND usd >= ?', [due, citizenId, due]);
    await notify(citizenId, 'PERANG', 'Pasukanmu desersi', `Kamu tidak mampu membayar perawatan ${fmtRp(upkeep)}/hari (saldo ${fmtLocalMoney(balance, ownerCur.code)}) — desersi: ${deserted.join(', ')}.`);
  }

  // 10) Event dunia mingguan (Tahap 6): bila minggu berganti, umumkan
  // event baru ke SEMUA warga (notifikasi SISTEM) — satu-satunya "bot"
  // yang diizinkan: pengumuman sistem, bukan warga palsu.
  const oldEvent = worldEventFor(world.day);
  const newEvent = worldEventFor(after.day);
  if (oldEvent.key !== newEvent.key) {
    await notifyAll('SISTEM', `${newEvent.icon} Event Dunia: ${newEvent.name}`,
      `${newEvent.desc} Berlaku sampai hari ${worldEventEndsDay(after.day)}.`);
  }

  return { ticked: true, day: after.day };
}

// Pemilu: buka yang sudah waktunya, tutup & selesaikan yang berakhir
// (v6.0.41 "Buka Pemilu Cepat", perintah pemilik 29 Nov 2026 19:00 WIB).
// Sengaja DI LUAR runDailyTick — sama seperti activateDeclaredWars di
// bawah: tick harian hanya jalan 1×/hari (guard last_tick_date), jadi
// pemilu yang petisinya baru terpenuhi bisa telat dibuka sampai 24 jam
// (kasus nyata 29 Nov 2026: petisi 2/1 terpenuhi 18:46 WIB, tick hari itu
// sudah jalan 07:00 WIB, pemilu tetap SCHEDULED sampai besok). Fungsi ini
// ringan + idempotent (UPDATE bersyarat + cek changes sebelum efek
// samping/notifikasi) sehingga aman dipanggil tiap request lewat
// maybeTick — pemilu dibuka sedekat mungkin dengan saat petisi terpenuhi.
// Aturan TIDAK berubah: parlemen HANYA dibuka bila petisi terpenuhi di
// SEMUA wilayah negara itu (v5.7.0, Tugas 6) DAN parlemen sudah buka
// (28 Nov 2026 20:00 WIB); pemilu presiden TIDAK kena gate petisi.
// Penutupan + penentuan pemenang + notifikasi sama persis seperti semula
// (hanya dibungkus klaim bersyarat supaya panggilan ganda tidak
// menduplikasi efek samping).
export async function processDueElections(now = Date.now()) {
  const parOpensAt = await getParliamentOpensAt();
  const due = await sql("SELECT * FROM elections WHERE status = 'scheduled' AND opens_at <= ?", [now]);
  for (const e of due) {
    if (e.type === 'parliament' && e.country_id) {
      if (now < parOpensAt) continue;
      if (!(await parliamentPetitionMet(e))) continue;
    }
    // Klaim dulu (UPDATE bersyarat): bila dua panggilan bersamaan
    // (maybeTick tiap request), hanya satu yang membuka + memberitahu.
    const upd = await run("UPDATE elections SET status = 'open' WHERE id = ? AND status = 'scheduled'", [e.id]);
    if (!upd.changes) continue;
    if (e.type === 'parliament' && e.country_id) {
      const cName = (await one('SELECT name FROM country WHERE id = ?', [e.country_id]))?.name || COUNTRY_NAME_PLACEHOLDER;
      await notifyCountry(e.country_id, 'POLITIK', 'Pemilu parlemen dibuka!',
        `Pemilu parlemen ${cName} resmi dibuka — daftarkan partaimu dan pilih! Pemungutan suara berlangsung 3 hari.`);
    }
  }
  const closing = await sql("SELECT * FROM elections WHERE status = 'open' AND closes_at <= ?", [now]);
  for (const e of closing) {
    // Pemilu tanpa negara (arsip era negara tunggal) ditutup tanpa efek.
    if (!e.country_id) { await run("UPDATE elections SET status = 'closed' WHERE id = ? AND status = 'open'", [e.id]); continue; }
    const country = await one('SELECT * FROM country WHERE id = ?', [e.country_id]);
    if (!country) { await run("UPDATE elections SET status = 'closed' WHERE id = ? AND status = 'open'", [e.id]); continue; }
    // Seri suara: pemenang = suara terbanyak, lalu citizen_id terkecil
    // (deterministik — perbaikan audit BUG-13).
    const top = await sql('SELECT * FROM election_candidates WHERE election_id = ? ORDER BY votes DESC, citizen_id ASC LIMIT 1', [e.id]);
    if (e.type === 'president') {
      if (top.length && top[0].votes > 0) {
        // Klaim dulu seperti pembukaan: hanya penutup pertama yang
        // mengangkat presiden + memberitahu pemenang.
        const upd = await run('UPDATE elections SET status = ?, winner_id = ? WHERE id = ? AND status = ?', ['closed', top[0].citizen_id, e.id, 'open']);
        if (!upd.changes) continue;
        await run('UPDATE country SET president_id = ? WHERE id = ?', [top[0].citizen_id, country.id]);
        await notify(top[0].citizen_id, 'POLITIK', `Kamu terpilih jadi ${systemDef(country.system).presidentTitle}!`, `Selamat! Kamu memenangkan pemilu ${systemDef(country.system).presidentTitle.toLowerCase()} ${country.name || COUNTRY_NAME_PLACEHOLDER}.`);
      } else {
        await run("UPDATE elections SET status = 'closed' WHERE id = ? AND status = 'open'", [e.id]);
      }
    } else {
      // Parlemen: kursi dibagi proporsional dari suara PARTAI langsung
      // (v5.7.0 — warga memilih partai, bukan kandidat), disimpan PER
      // NEGARA di party_seats. Suara lama (candidate_id, era sebelum
      // v5.7.0) tetap dihitung lewat partai kandidatnya supaya pemilu
      // yang sudah berjalan tidak kehilangan suara.
      const votes = await sql(
        `SELECT COALESCE(ev.party_id, ec.party_id) AS party_id, COUNT(*) AS votes
         FROM election_votes ev LEFT JOIN election_candidates ec
           ON ec.election_id = ev.election_id AND ec.citizen_id = ev.candidate_id
         WHERE ev.election_id = ? GROUP BY COALESCE(ev.party_id, ec.party_id)`, [e.id]);
      const total = votes.reduce((s, v) => s + Number(v.votes), 0);
      // Klaim dulu (seperti presiden): hanya penutup pertama yang
      // menulis ulang party_seats negara itu.
      const upd = await run("UPDATE elections SET status = 'closed' WHERE id = ? AND status = 'open'", [e.id]);
      if (!upd.changes) continue;
      await run('DELETE FROM party_seats WHERE country_id = ?', [country.id]);
      if (total > 0) {
        let assigned = 0;
        const seatsByParty = new Map();
        for (const v of votes) {
          if (!v.party_id) continue;
          const seats = Math.round((Number(v.votes) / total) * 60);
          seatsByParty.set(v.party_id, (seatsByParty.get(v.party_id) || 0) + seats);
          assigned += seats;
        }
        // Koreksi pembulatan ke 60 kursi pada partai terbesar.
        if (assigned !== 60 && seatsByParty.size) {
          const biggest = [...votes].sort((a, b) => Number(b.votes) - Number(a.votes)).find((v) => v.party_id);
          if (biggest) seatsByParty.set(biggest.party_id, Math.max(0, (seatsByParty.get(biggest.party_id) || 0) + (60 - assigned)));
        }
        for (const [partyId, seats] of seatsByParty) {
          await run('INSERT INTO party_seats (party_id, country_id, seats) VALUES (?,?,?) RETURNING party_id', [partyId, country.id, seats]);
        }
      }
    }
  }
}

// Mosi perang: tutup voting yang berakhir (v5.7.0).
// Sengaja DI LUAR runDailyTick — sama seperti processDueElections dan
// activateDeclaredWars: tick harian hanya jalan 1x/hari (guard
// last_tick_date), jadi mosi 5 jam yang berakhir siang hari bisa telat
// ditutup sampai ~19 jam (kasus nyata 6 Des 2026: mosi perang Vincent
// diusulkan ~08 WIB, berakhir ~13 WIB, tapi masih 'voting' 20:14 WIB
// karena tick hari itu sudah jalan pagi). Fungsi ini ringan + idempotent
// (hanya memilih status 'voting' + UPDATE status dulu sebelum efek
// samping/notifikasi) sehingga aman dipanggil tiap request lewat
// maybeTick — mosi ditutup sedekat mungkin dengan 5 jam setelah
// diusulkan. Aturan TIDAK berubah: lolos bila YA > 50% dari suara yang
// masuk (mayoritas 51%+, v7.0.20) — lalu perang antar-negara
// dideklarasikan (target divalidasi ulang: bila sudah tidak sah, mosi
// tetap 'passed' tapi perang tidak jadi — dicatat di notifikasi
// pengusul).
export async function processDueWarMotions(now = Date.now()) {
  const warMotions = await sql("SELECT * FROM war_motions WHERE status = 'voting' AND ends_at <= ?", [now]);
  for (const m of warMotions) {
    const passed = hasParliamentMajority(m.yes, m.no);
    if (passed) {
      await run("UPDATE war_motions SET status = 'passed' WHERE id = ?", [m.id]);
      const country = await one('SELECT * FROM country WHERE id = ?', [m.country_id]);
      const region = await one('SELECT * FROM regions WHERE id = ?', [m.region_id]);
      try {
        await declareCountryWar({ one, sql, run }, country, region);
        await notify(m.proposer_id, 'PERANG', 'Mosi perang lolos', `Parlemen menyetujui perang atas ${region?.name || 'wilayah target'} — perang antar-negara dimulai.`);
      } catch (e) {
        await notify(m.proposer_id, 'PERANG', 'Mosi perang lolos, perang batal', `Parlemen menyetujui perang atas ${region?.name || 'wilayah target'}, tetapi targetnya sudah tidak sah saat penutupan (${e.message}) — perang tidak dideklarasikan.`);
      }
    } else {
      await run("UPDATE war_motions SET status = 'failed' WHERE id = ?", [m.id]);
      await notify(m.proposer_id, 'PERANG', 'Mosi perang gagal', `Mosi perang tidak lolos voting parlemen (${m.yes} YA vs ${m.no} TIDAK — butuh YA lebih dari 50% dari suara yang masuk).`);
    }
  }
}

// Perang yang dideklarasikan langsung presiden (v6.0.0 "Buka Politik")
// aktif 24 jam setelah deklarasi (status 'declared' → 'active').
// Sengaja DI LUAR runDailyTick: tick harian hanya jalan 1×/hari, jadi
// perang bisa telat aktif sampai 24 jam. Fungsi ini ringan + idempotent
// (UPDATE bersyarat) sehingga aman dipanggil tiap request lewat
// maybeTick — perang aktif sedekat mungkin dengan 24 jam setelah
// deklarasi, dan pemberitahuan "perang dimulai" terkirim sekali.
export async function activateDeclaredWars() {
  const now = Date.now();
  const due = await sql("SELECT * FROM wars WHERE status = 'declared' AND created_at <= ?", [now - WAR_DECLARE_NOTICE_MS]);
  for (const w of due) {
    const upd = await run("UPDATE wars SET status = 'active' WHERE id = ? AND status = 'declared'", [w.id]);
    if (!upd.changes) continue;
    await notifyAll('PERANG', `Perang ${w.name} dimulai!`,
      `${w.attacker_label} vs ${w.defender_label} — masa pemberitahuan 24 jam berakhir, perang atas ${w.name} kini aktif. Bertempurlah di garis depan!`);
  }
}

let ticking = false;

// (v8.0.29, Lane 8 — maybeTick hemat query): gabungkan SEMUA cek "ada yang
// jatuh tempo?" menjadi SATU query (9 subquery skalar) sebelum menjalankan
// sub-tick apa pun. Sebelumnya maybeTick — yang dipanggil di SETIAP request
// /api/ (src/app.js) — menjalankan ~10 query berurutan walau tidak ada yang
// jatuh tempo (SELECT world, wars, elections ×2 + db_meta, chat_day_counts,
// transfers, deposits, bank_loans, player_banks), dan tiap query meminjam
// satu koneksi dari pool Postgres yang hanya max 3 — di bawah beban, antrean
// pool ini ikut memperlambat handler sungguhan (mis. login). Sekarang tiap
// request hanya 1 query; sub-tick hanya jalan bila flag-nya menyala.
// Perilaku TIDAK berubah: tiap flag adalah superset yang tepat dari kondisi
// di sub-fungsinya (sub-fungsi tetap memeriksa ulang + idempotent), jadi
// pekerjaan yang jatuh tempo tetap dipicu oleh request yang sama persis
// seperti sebelumnya — tes yang mengandalkan picu-maybeTick (tidur 500 ms
// lalu assert) tidak terpengaruh, karena SENGAJA tidak ada throttle waktu
// di sini (throttle waktu akan mematahkan pola picu-assert itu).
export async function dueFlags(now = Date.now()) {
  const today = todayStr();
  const todayWib = wibDateStr(now);
  const rows = await sql(
    `SELECT
       (SELECT last_tick_date FROM world WHERE id = 1) AS last_tick_date,
       (SELECT COUNT(*) FROM wars WHERE status = 'declared' AND created_at <= ?) AS wars_due,
       (SELECT COUNT(*) FROM elections WHERE status = 'scheduled' AND opens_at <= ?) AS elections_open_due,
       (SELECT COUNT(*) FROM elections WHERE status = 'open' AND closes_at <= ?) AS elections_close_due,
       (SELECT COUNT(*) FROM war_motions WHERE status = 'voting' AND ends_at <= ?) AS motions_due,
       (SELECT COUNT(*) FROM chat_day_counts WHERE day_start < ? AND count >= ? AND day_start NOT IN (SELECT day_start FROM chat_day_rewards)) AS chat_rewards_due,
       (SELECT COUNT(*) FROM transfers WHERE status = 'pending' AND deliver_at <= ?) AS transfers_due,
       (SELECT COUNT(*) FROM deposits WHERE status = 'active' AND mature_at <= ?) AS deposits_due,
       (SELECT COUNT(*) FROM bank_loans WHERE status = 'active' AND due_at <= ?) AS loans_overdue,
       (SELECT COUNT(*) FROM player_banks) AS player_banks`,
    [now - WAR_DECLARE_NOTICE_MS, now, now, now, todayWib, CHAT_LB_MIN_DAILY, now, now, now]);
  const f = rows[0] || {};
  // pg-mem membungkus hasil subquery skalar dalam array 1-elemen
  // (["2026-12-04"], [0]) — di SQLite/Postgres sungguhan nilainya polos.
  // Normalisasi supaya perbandingan tanggal + Number() benar di semua dialek.
  const val = (v) => (Array.isArray(v) ? v[0] : v);
  return {
    tickDue: val(f.last_tick_date) !== today,
    warsDue: Number(val(f.wars_due)) > 0,
    electionsDue: Number(val(f.elections_open_due)) > 0 || Number(val(f.elections_close_due)) > 0,
    motionsDue: Number(val(f.motions_due)) > 0,
    chatRewardsDue: Number(val(f.chat_rewards_due)) > 0,
    transfersDue: Number(val(f.transfers_due)) > 0,
    depositsDue: Number(val(f.deposits_due)) > 0,
    bankDue: Number(val(f.loans_overdue)) > 0 || Number(val(f.player_banks)) > 0,
  };
}

export async function maybeTick() {
  if (ticking) return;
  ticking = true;
  try {
    // (v8.0.29) Satu query gabungan dulu (dueFlags) — sub-tick hanya jalan
    // bila ada yang jatuh tempo (lihat dueFlags di atas).
    const f = await dueFlags();
    if (f.tickDue) await runDailyTick();
    if (f.warsDue) await activateDeclaredWars();
    if (f.electionsDue) await processDueElections();
    if (f.motionsDue) await processDueWarMotions();
    // Hadiah Leaderboard Chat harian (v7.0.14): juara 1/2/3 hari kemarin
    // (≥10 pesan terhitung) dapat 300/200/100 emas + notifikasi HADIAH.
    // SENGAJA di sini, bukan di runDailyTick: tick harian hanya jalan
    // 1×/hari-game — bila sudah jalan hari ini, hadiah kemarin tidak akan
    // pernah diberikan sampai rollover berikutnya. Grant ini ringan +
    // idempotent lewat chat_day_rewards (aman dipanggil tiap request),
    // jadi pemenang kemarin diganjar sedekat mungkin dengan 00:00 WIB.
    if (f.chatRewardsDue) await grantChatDayRewards();
    // Transfer bank tertunda (v7.0.32): cairkan yang sudah jatuh tempo.
    if (f.transfersDue) await processDueTransfers();
    // Deposito bank (v7.0.33): cairkan yang sudah jatuh tempo (pokok + bunga).
    if (f.depositsDue) await processDueDeposits();
    // Bank pemain (v7.0.25): tandai pinjaman telat + bunga tabungan harian.
    if (f.bankDue) await processBankDaily();
  } catch (e) { console.error('[tick] gagal:', e.message); }
  finally { ticking = false; }
}
