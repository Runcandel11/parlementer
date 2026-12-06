// API inti Parlementer: auth (email+password), dashboard, pekerjaan, perusahaan,
// pasar, valas, peta, inventaris, konvoi, misi, kronik, pencapaian, notifikasi, profil, toko.
import crypto from 'node:crypto';
import { hashPassword, verifyPassword } from './bcrypt-pool.js';
import { sql, one, run, tx, forUpdate, generateReferralCode, convoyBuildings, getParliamentOpensAt, getWorldDay, missionValue, setMissionValue, bumpMissionValue, missionClaimedKeys, insertMissionClaim, chronicleDoneKeys, chronicleClaimedChapters, insertChronicleClaim, markChronicleDone, isPg, recomputeRegionEducation } from './db.js';
import {
  signToken, cookieOptions, COOKIE_NAME, authRequired, citizenRequired,
  loadCitizen, isValidEmail, isValidUsername, todayStr, publicId,
  getUserIdFromReq, bootstrapCodeMatches, fmtRp, fmtLocalMoney, homeCurrencyFor, parseImageDataUrl,
  isHeicDataUrl, HEIC_ERROR_MESSAGE, RP_PER_USD, clientIp,
  requireCredit, creditScoreSettled,
} from './util.js';
import { createCaptcha, verifyCaptcha } from './captcha.js';
import { normalizeDevice, checkRegistrationSignals, recordLoginSignals, checkBlocklist, DUPLICATE_REJECT_MESSAGE, BLOCKLIST_REJECT_MESSAGE, IP_LIMIT_REJECT_MESSAGE } from './api-antiganda.js';
import { adminOnly, logAction, notifyCitizen } from './api-admin.js';
import { dbRateLimit } from './rate-limit.js';
import { verifyDummyPassword } from './login-timing.js';
import { isCommonPassword, COMMON_PASSWORD_ERROR } from './common-passwords.js';
import { getMyCountry, getIncomeTaxRate, getImportTaxRate, getAdminPayMult, getTravelTickets, hasTradePact, budgetActive, countrySummary, countryDisplayName, militaryPowerOf, militaryUnitsOf, applyIncomeTax, getMandatoryVote, goldFxMidRate, ensureKtp } from './api-civic.js';
import { requireNotJailed } from './api-law.js';
import { refundAndCloseListing } from './api-shares.js';
import { roomCountFor, wibDateStr, fixedMissionClaimKey } from './chat-missions.js';
import {
  VERSION, WA_TOPUP_URL, MINT_RATE, MIN_OFFER_QTY, TRADE_PACT_TAX_MULT, ideologyDef,
  xpForLevel, levelUpGoldFor, isDoubleXpHour, xpGainForShiftEnergy, xpMultForLevel, shiftSalary, fatigueMult, trainCost, trainCostDiscounted, trainCooldownMs, trainSpeedMult, regionTrainSpeedMult, formatCooldownMs, foodEnergy,
  energyCapFor, energyRegenPerMin, DAILY_MISSIONS, dailyMissionsFor, FIXED_DAILY_MISSIONS, DAILY_CLAIM, claimStreakGold, CHRONICLE, travelMinutesFor, MOVE_COOLDOWN_MS, REGION_COORDS,
  ACHIEVEMENTS, achievementProgress, COMPANY_TYPES, RESOURCE_PRODUCTS,
  PRODUCTION_INPUT, productionInputText, companyProduct, shiftBonusText, SHIFT_BONUS_DAILY_MULT, SHOP_PACKAGES, SHOP_PREMIUM, PREMIUM_PERKS, SHOP_BOOSTS, SHOP_GOLD_PACKS, SHOP_TOPUP_PRODUCTS, shopTopupProduct, SHOP_BOOST_MAX_LEVEL, boostXpResult, boostLevelResult, CONVOY_BUILDINGS, convoySlotsFor, nextConvoySlotLevel,
  FACTORY_PRODUCTS, COMPANY_MAX_LEVEL, companyLevelOf, companyProductionTierOf, companyUpgradeCost, companyFoundingCost, COMPANY_UPGRADE_GOLD, COMPANY_BUILD_MATERIALS, COMPANY_BUILD_MATERIAL_PER_LEVEL, companyBuildMaterials, tieredName, tieredRef, companyDailyOutput, productionInputsForLevel, productionInputsForProduct, substitutableValue, planTierSubstitution,
  ENERGY_DRINK_NAME, ENERGY_DRINK_PRICE_GOLD, ENERGY_DRINK_ENERGY, ENERGY_DRINK_COOLDOWN_MS,
  FUEL_BENSIN_NAME, FUEL_PERTAMAX_NAME, FUEL_AVTUR_NAME, fuelUnitsForMinutes, carTravelMinutes, regionIslandOf,
  GOLD_FX_FALLBACK_RATE_USD, vehicleTaxWeeklyUsd, vehicleTaxOverdue,
  breadLimitFor, AUTO_WORK_DURATION_MS, AUTO_WORK_MIN_ENERGY,
  SHIFT_MAX_PER_CALL,
  WASH_TRADE, creditInfo, CREDIT_MIN_FOR,
  MILITARY_UNITS, militaryPowerFor, unitDamageMult, unitUpkeepFor, unitCountFor, unitCapFor, tradeReputation, worldEventFor, worldEventEndsDay, worldEventNext, worldEventCycle,
  DAY_MS, FX_OFFER_TTL_MS, FX_MIN_LIQUID_GOLD, REBEL_COST, REBEL_COST_CAPITAL, REBEL_CAPITAL_NAME, WAR_DURATION_MS,
  ONLINE_WINDOW_MS, onlineStatus,
  regionCurrencyCode, rupiahToLocal, localToRupiah, usdToLocal, localToUsd,
  ADINPLAY_PROPERTY_ID, AD_REWARD_GOLD, AD_TOKEN_TTL_MS, AD_MIN_INTERVAL_MS,
  ADSENSE_BANNER_SLOT, BANNER_REWARD_GOLD, BANNER_VIEW_MS, MONETAG_BANNER_ZONE,
  PREMIUM_GOLD_PER_DAY, PREMIUM_MAX_TOTAL_DAYS, ADS_FREE_MIN_DAYS,
  PREMIUM_CLAIM_DAILY_CAP, PREMIUM_CLAIM_COOLDOWN_MS,
  SHARE_GOLD_PER_CLICK, SHARE_MAX_GOLD_PER_DAY, SHARE_MAX_CLICKS_PER_DAY, SHARE_CODE_CHARS,
  BA_MAX_CLICKS_PER_IP_HOUR, BA_MIN_CLICK_GAP_MS, BA_BOT_UA_PATTERNS, ambassadorClickRp,
} from './game.js';

// Diekspos untuk modul kerja otomatis (src/auto-work.js): performShift
// memakai helper lokal registerCore (addXp, notify, addItem, takeItem)
// sehingga tidak bisa diimpor langsung dari modul lain — registerCore
// mengisi field ini saat aplikasi dibuat (sebelum server menerima request).
export const shiftRunner = { performShift: null, autoDrink: null };

export function registerCore(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // ---------- helpers ----------
  async function addXp(citizen, amount) {
    // Boost XP level 1–9 (v7.0.13): semua XP digandakan selama level SAAT
    // pemberian < 10; level 10+ tidak berubah. Dievaluasi dari level
    // sebelum pemberian ini (citizen.level), bukan setelah naik — pemain
    // yang naik 9 -> 10 di tengah pemberian tetap dapat 2× untuk
    // pemberian itu. Menumpuk dengan jam ganda ×2 / Festival ×1,5 yang
    // sudah diterapkan pemanggil sebelum addXp dipanggil.
    const granted = amount * xpMultForLevel(citizen.level);
    let { level, xp } = citizen;
    xp += granted;
    const leveled = [];
    while (xp >= xpForLevel(level)) { xp -= xpForLevel(level); level += 1; leveled.push(level); }
    // Emas naik level (v5.7.3): 5 × level BARU per level yang dilewati
    // (Lv2 = 10, Lv3 = 15, ...). Grant atomik dalam UPDATE yang sama
    // dengan naik level — satu statement, tidak bisa setengah jalan.
    // Hanya level-up SETELAH batch ini live yang diganjar; level yang
    // sudah dicapai sebelumnya tidak mendapat apa-apa (tidak ada grant
    // dari migrasi/skema — db.js hanya mengoreksi XP lama, bukan naik level).
    const goldBonus = leveled.reduce((s, lv) => s + levelUpGoldFor(lv), 0);
    if (goldBonus > 0) await run('UPDATE citizens SET level = ?, xp = ?, gold = gold + ? WHERE id = ?', [level, xp, goldBonus, citizen.id]);
    else await run('UPDATE citizens SET level = ?, xp = ? WHERE id = ?', [level, xp, citizen.id]);
    await run('UPDATE citizens SET level = ?, xp = ? WHERE id = ?', [level, xp, citizen.id]);
    // Kronik 'level5' (v5.7.3): tandai selesai saat warga MENCAPAI level 5 —
    // >= 5, bukan == 5, karena satu addXp bisa melompati beberapa level
    // sekaligus (mis. XP 990 + 20 XP latihan = level 1 -> 5). Idempotent
    // (markChronicleDone UNIQUE-safe); hanya saat pertama kali melewati
    // ambang itu (level lama < 5) supaya tidak ada panggilan sia-sia di
    // setiap addXp warga level 5+. Sebelum v5.7.3 kunci ini yatim: tidak
    // ada satu pun situs penanda, jadi Babak III stuck 3/4 selamanya.
    if (citizen.level < 5 && level >= 5) await chronicleDone(citizen, 'level5');
    for (const lv of leveled) {
      await notify(citizen.id, 'SISTEM', 'Naik Level!', `Selamat! Kamu mencapai Level ${lv}. +${levelUpGoldFor(lv)} emas.`);
      if (lv === 5 && citizen.user_id) {
        const u = await one('SELECT referred_by FROM users WHERE id = ?', [citizen.user_id]);
        if (u?.referred_by) {
          await run('UPDATE citizens SET recruits = recruits + 1 WHERE user_id = ?', [u.referred_by]);
          await notifyByUser(u.referred_by, 'SOSIAL', 'Rekrutan naik level', 'Salah satu rekrutanmu mencapai Level 5.');
        }
      }
    }
    // Bonus referral cair saat pendaftar mencapai Level 3 (Tahap 2).
    if (level >= 3 && citizen.user_id) await processReferralPayout(citizen.user_id);
    return { level, xp, granted };
  }

  // Bonus referral (pemilik kode +200 emas + 2 hari premium; pendaftar
  // +100 emas + 1 hari premium) — dibayar SEKALI saat pendaftar mencapai
  // Level 3, dan maks 5 bonus terbayar per hari per pemilik kode (anti
  // farming multi-akun; verifikasi email penuh ditunda ke tahap berikut).
  // Baris referral_pending yang sudah 'paid'/'skipped' tidak diproses lagi.
  // Gagal bayar tidak menggagalkan request pemanggil (level sudah naik);
  // addXp berikutnya akan mencoba lagi karena baris masih 'pending'.
  const REFERRAL_DAILY_CAP = 5;
  async function processReferralPayout(newcomerUserId) {
    const today = todayStr();
    const now = Date.now();
    try {
      await tx(async (t) => {
        const pending = await t.one(
          forUpdate('SELECT * FROM referral_pending WHERE newcomer_id = ? AND status = ?'),
          [newcomerUserId, 'pending']);
        if (!pending) return;
        const paid = await t.one(
          'SELECT COUNT(*) AS n FROM referral_pending WHERE referrer_id = ? AND status = ? AND paid_day = ?',
          [pending.referrer_id, 'paid', today]);
        const refCitizen = await t.one('SELECT * FROM citizens WHERE user_id = ?', [pending.referrer_id]);
        const newCitizen = await t.one('SELECT * FROM citizens WHERE user_id = ?', [newcomerUserId]);
        const newUserRow = await t.one('SELECT username FROM users WHERE id = ?', [newcomerUserId]);
        const newName = newUserRow?.username || 'pendaftar baru';
        if (Number(paid.n) >= REFERRAL_DAILY_CAP) {
          await t.run("UPDATE referral_pending SET status = 'skipped' WHERE id = ?", [pending.id]);
          if (refCitizen) {
            await t.run('INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?) RETURNING id',
              [refCitizen.id, 'SOSIAL', 'Batas bonus referral harian',
                `Bonus referral untuk ${newName} tidak cair: kamu sudah menerima ${REFERRAL_DAILY_CAP} bonus referral hari ini.`,
                now]);
          }
          return;
        }
        // Bayar pemilik kode.
        const refUser = await t.one('SELECT premium_until FROM users WHERE id = ?', [pending.referrer_id]);
        const refUntil = Math.max(now, refUser?.premium_until || 0) + REFERRER_PREMIUM_MS;
        await t.run('UPDATE users SET premium_until = ? WHERE id = ?', [refUntil, pending.referrer_id]);
        if (refCitizen) {
          await t.run('UPDATE citizens SET gold = gold + ? WHERE id = ?', [REFERRER_GOLD, refCitizen.id]);
          // v7.0.1 (Dirjen Pajak): bonus referral kena pajak penghasilan (emas).
          await applyIncomeTax(t, refCitizen, { gold: REFERRER_GOLD }, 'Pajak bonus referral');
          await t.run('INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?) RETURNING id',
            [refCitizen.id, 'SOSIAL', 'Bonus referral!',
              `${newName} mencapai Level 3 memakai kode referralmu. Kamu mendapat +${REFERRER_GOLD} emas + 2 hari Premium.`,
              now]);
        }
        // Bayar pendaftar.
        const newUser = await t.one('SELECT premium_until FROM users WHERE id = ?', [newcomerUserId]);
        const newUntil = Math.max(now, newUser?.premium_until || 0) + NEWCOMER_PREMIUM_MS;
        await t.run('UPDATE users SET premium_until = ? WHERE id = ?', [newUntil, newcomerUserId]);
        if (newCitizen) {
          await t.run('UPDATE citizens SET gold = gold + ? WHERE id = ?', [NEWCOMER_GOLD, newCitizen.id]);
          // v7.0.1 (Dirjen Pajak): bonus referral kena pajak penghasilan (emas).
          await applyIncomeTax(t, newCitizen, { gold: NEWCOMER_GOLD }, 'Pajak bonus referral');
          await t.run('INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?) RETURNING id',
            [newCitizen.id, 'SOSIAL', 'Bonus referral!',
              `Kamu mencapai Level 3! Bonus referral cair: +${NEWCOMER_GOLD} emas + 1 hari Premium.`,
              now]);
        }
        await t.run('UPDATE referral_pending SET status = ?, paid_at = ?, paid_day = ? WHERE id = ?',
          ['paid', now, today, pending.id]);
      });
    } catch (e) {
      console.error('[referral] payout gagal:', e.message);
    }
  }

  async function notify(citizenId, category, title, content = '', t) {
    const db = t || { run };
    await db.run('INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?) RETURNING id',
      [citizenId, category, title, content, Date.now()]);
  }
  async function notifyByUser(userId, category, title, content = '') {
    const c = await one('SELECT id FROM citizens WHERE user_id = ?', [userId]);
    if (c) await notify(c.id, category, title, content);
  }

  async function addItem(citizenId, commodityId, tier, qty, t) {
    const db = t || { sql, one, run };
    const row = await db.one('SELECT * FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = ?',
      [citizenId, commodityId, tier]);
    if (row) await db.run('UPDATE inventory SET qty = qty + ? WHERE id = ?', [qty, row.id]);
    else await db.run('INSERT INTO inventory (citizen_id, commodity_id, tier, qty) VALUES (?,?,?,?) RETURNING id',
      [citizenId, commodityId, tier, qty]);
  }
  async function takeItem(citizenId, commodityId, tier, qty, t) {
    const db = t || { sql, one, run };
    const row = await db.one(forUpdate('SELECT * FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = ?'),
      [citizenId, commodityId, tier]);
    if (!row || row.qty < qty) return false;
    if (row.qty === qty) await db.run('DELETE FROM inventory WHERE id = ?', [row.id]);
    else await db.run('UPDATE inventory SET qty = qty - ? WHERE id = ?', [qty, row.id]);
    return true;
  }
  // ---------- MISI HARIAN + KRONIK (Tahap 7: tabel relasional) ----------
  // Progres misi dibaca dari mission_progress (hanya 'chat' yang disimpan —
  // 'energy'/'bread' dibaca dari kolom citizens energy_spent_today/
  // bread_today). chronicleDone mendelegasikan ke markChronicleDone
  // (db.js) yang mengunci baris warga di tx sendiri.
  async function chronicleDone(citizen, key) {
    await markChronicleDone(citizen.id, key);
  }

  // ---------- EKONOMI TAHAP 4: kas negara, batas harga, tanda pasar ----------
  const round2 = (n) => Math.round(n * 100) / 100;
  // Pajak pasar -> kas negara (BUG-8). Dipanggil DI DALAM tx yang sama
  // dengan transaksinya. amount dibulatkan ke 2 desimal; nol dilewati.
  // countryId = kas negara yang menerima (penjual untuk pajak lokal,
  // pembeli untuk pajak impor global). NULL = tidak ada negara yang
  // menerima (wilayah merdeka) — pajaknya tidak masuk kas mana pun.
  async function recordTreasury(t, currency, amount, note, countryId = null, kind = 'pajak_pasar') {
    const a = round2(amount);
    if (a <= 0) return;
    if (!countryId) return;
    const col = currency === 'gold' ? 'treasury' : 'treasury_usd';
    await t.run(`UPDATE country SET ${col} = ${col} + ? WHERE id = ?`, [a, countryId]);
    await t.run('INSERT INTO treasury_tx (kind, currency, amount, note, country_id, created_at) VALUES (?,?,?,?,?,?) RETURNING id',
      [kind, currency, a, note, countryId, Date.now()]);
  }
  // Pajak penjualan penjual (Tahap 6): bila wilayah penjual SAAT INI
  // dikuasai pemberontak (regions.controller='pemberontak'), pajak TIDAK
  // masuk kas negara — melainkan langsung ke panglima perang (controller_id)
  // dalam mata uang yang sama + notifikasi. Bila wilayah bebas/bernegara,
  // pajak masuk kas negara penjual seperti biasa (recordTreasury).
  // (v5.7.0) Wilayah DIJAJAH: pajak masuk kas negara PENJAJAH
  // (occupied_by), bukan kas negara asal.
  async function paySellerTax(t, currency, amount, note, seller, sellerCountry) {
    const a = round2(amount);
    if (a <= 0) return;
    const region = await t.one('SELECT controller, controller_id, occupied_by FROM regions WHERE id = ?', [seller.region_id]);
    if (region?.controller === 'pemberontak' && region.controller_id) {
      const col = currency === 'gold' ? 'gold' : 'usd';
      // v7.0.46: pajak (acuan USD) masuk ke panglima dalam unit lokalnya.
      let payAmount = a, payCode = 'Rupiah';
      if (currency !== 'gold') {
        const warlord = await t.one('SELECT home_region_id FROM citizens WHERE id = ?', [region.controller_id]);
        const warCur = await homeCurrencyFor(t, warlord);
        payAmount = usdToLocal(a, warCur.rate);
        payCode = warCur.code;
      }
      await t.run(`UPDATE citizens SET ${col} = ${col} + ? WHERE id = ?`, [payAmount, region.controller_id]);
      await notify(region.controller_id, 'EKONOMI', 'Pajak wilayah taklukan',
        `Pajak penjualan ${note} di wilayah yang kamu kuasai: +${currency === 'gold' ? a + ' emas' : fmtLocalMoney(payAmount, payCode)}.`, t);
      return;
    }
    if (region?.occupied_by) {
      await recordTreasury(t, currency, amount, note, region.occupied_by);
      return;
    }
    await recordTreasury(t, currency, amount, note, sellerCountry?.id || null);
  }

  // v7.0.46: potong/terima pasar lokal — harga acuan USD dikonversi ke
  // unit lokal masing-masing pihak di kurs domisilinya (pembeli membayar
  // di kursnya, penjual menerima di kursnya). Global (emas) tidak berubah.
  // Mengembalikan { pay, receive, buyerCode } — pay/receive dalam unit
  // lokal bila currency 'usd', emas bila 'gold'.
  async function marketLocalAmounts(t, currency, buyer, seller, total, sellerReceives) {
    if (currency !== 'usd') return { pay: total, receive: sellerReceives, buyerCode: 'Rupiah' };
    const buyerCur = await homeCurrencyFor(t, buyer);
    const sellerCur = await homeCurrencyFor(t, seller);
    return { pay: usdToLocal(total, buyerCur.rate), receive: usdToLocal(sellerReceives, sellerCur.rate), buyerCode: buyerCur.code };
  }

  // v7.0.46: harga lokal → USD acuan (2 desimal). Harga yang terlalu
  // kecil membulat ke 0 dan melanggar CHECK price > 0 di tabel penawaran
  // (dulu 500 "Terjadi kesalahan server"); tolak 400 dengan pesan yang
  // jelas. 0,01 USD = harga terkecil yang bisa disimpan.
  function localPriceToUsd(p, cur) {
    const pUsd = localToUsd(p, cur.rate);
    if (pUsd < 0.01) throw Object.assign(new Error(`Harga terlalu kecil — minimal ${fmtLocalMoney(usdToLocal(0.01, cur.rate), cur.code)} per unit di kurs saat ini.`), { status: 400 });
    return pUsd;
  }

  // (v7.0.21, perintah pemilik 30 Nov 2026: "gada median, ga bebas dong")
  // Band median HARGA PASAR DIHAPUS SELURUHNYA — dulu checkPriceBand di
  // sini menghitung median 14 hari market_tx per scope dan menolak harga
  // di luar 0,25×–4× median (PRICE_BAND, game.js). Dihapus karena kasus
  // DAMIANEL (#55): Tembaga Mentah 2 emas ditolak padahal panduan
  // menjanjikan harga ditentukan pemain. Kini harga pasar SEPENUHNYA BEBAS
  // (validasi tersisa: jumlah > 0, stok mencukupi, dsb.). Grafik harga
  // (/api/market/prices) TIDAK tersentuh — tetap menampilkan rata-rata
  // transaksi nyata. Wash trading tetap dicatat (checkWashTrade di bawah).
  async function flagMarket(db, kind, buyerId, sellerId, commodityId, detail) {
    await db.run('INSERT INTO market_flags (kind, buyer_id, seller_id, commodity_id, detail, created_at) VALUES (?,?,?,?,?,?) RETURNING id',
      [kind, buyerId, sellerId, commodityId, detail, Date.now()]);
  }
  // Wash trading: ≥3 transaksi antara pasangan pembeli↔penjual yang sama
  // dalam 24 jam (dua arah) → catat saja untuk ditinjau admin (bukan ban).
  async function checkWashTrade(t, buyerId, sellerId, commodityId) {
    const since = Date.now() - WASH_TRADE.hours * 3600000;
    const row = await t.one(
      `SELECT COUNT(*) AS n FROM market_tx WHERE created_at > ? AND
       ((buyer_id = ? AND seller_id = ?) OR (buyer_id = ? AND seller_id = ?))`,
      [since, buyerId, sellerId, sellerId, buyerId]);
    if (Number(row.n) >= WASH_TRADE.minTx) {
      await flagMarket(t, 'wash_trade', buyerId, sellerId, commodityId,
        `${row.n} transaksi antara pasangan yang sama dalam 24 jam terakhir.`);
    }
  }

  // ---------- AUTH (email + password) ----------
  // Bonus referral: pemilik kode +200 emas + 2 hari premium; pendaftar baru
  // +100 emas + 1 hari premium — dibayar saat pendaftar mencapai Level 3
  // (bukan saat daftar) dan maks 5 bonus terbayar/hari/pemilik kode.
  // Premium diperpanjang dari premium_until yang masih aktif, atau dari
  // sekarang bila tidak aktif. Bonus dicatat di referral_pending.
  const REFERRER_GOLD = 200;
  const REFERRER_PREMIUM_MS = 2 * DAY_MS;
  const NEWCOMER_GOLD = 100;
  const NEWCOMER_PREMIUM_MS = 1 * DAY_MS;
  const MAX_PASSWORD_BYTES = 72; // bcrypt memotong password di atas 72 byte

  // Registrasi dibatasi 20/IP/24 jam (anti multi-akun massal, DB-backed).
  // Tes e2e memakai tepat 20 pendaftaran dari 127.0.0.1 — pemain tambahan
  // di tes memakai IP berbeda lewat X-Forwarded-For (lihat [23b]/[28]/[5b]).
  const registerRateLimit = dbRateLimit({
    keyFn: (req) => 'register:' + (req.ip || 'unknown'),
    max: 20,
    windowMs: DAY_MS,
    message: 'Terlalu banyak pendaftaran dari alamat ini. Coba lagi besok.',
  });

  // CAPTCHA gambar registrasi (bot defense bagian 2): tantangan baru —
  // gambar PNG + token sekali pakai (jawaban hanya disimpan ter-hash di
  // server, kedaluwarsa 5 menit). Klien menampilkan gambarnya lalu
  // mengirim token + jawaban bersama data daftar. Tanpa kunci eksternal.
  app.get('/api/auth/captcha', r(async (req, res) => {
    res.json(createCaptcha());
  }));

  app.post('/api/auth/register', registerRateLimit, r(async (req, res) => {
    const { email, password, username, ref, admin_code } = req.body || {};
    // Honeypot (bot defense bagian 2): input tersembunyi "website" — bila
    // terisi, ini bot; tolak diam-diam dengan pesan generik (tanpa bocor
    // alasan). Manusia tidak pernah melihat/mengisi field ini.
    if (typeof (req.body || {}).website === 'string' && (req.body.website || '').trim() !== '') {
      return res.status(400).json({ error: 'Pendaftaran gagal. Coba lagi.' });
    }
    // CAPTCHA gambar (bot defense bagian 2): wajib di registrasi, kecuali
    // di tes (CAPTCHA_OFF=1, lihat test/test-env.js). Dicek SEBELUM cek
    // email/nama unik supaya bot tidak bisa memakai register untuk
    // enumerasi email/nama. Token sekali pakai — verifyCaptcha menghapusnya
    // apa pun hasilnya, jadi satu tantangan tidak bisa dipakai dua kali.
    if (process.env.CAPTCHA_OFF !== '1') {
      const { captchaToken, captchaAnswer } = req.body || {};
      if (!captchaToken || !captchaAnswer) {
        return res.status(400).json({ error: 'Kode CAPTCHA wajib diisi. Ketik kode pada gambar.' });
      }
      if (!verifyCaptcha(captchaToken, captchaAnswer)) {
        return res.status(400).json({ error: 'Kode CAPTCHA salah atau sudah kedaluwarsa. Minta gambar baru.' });
      }
    }
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Format email tidak valid.' });
    if (!password || password.length < 6) return res.status(400).json({ error: 'Password minimal 6 karakter.' });
    if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) return res.status(400).json({ error: 'Password maksimal 72 karakter.' });
    // Kata sandi umum ditolak server (v8.0.58, Lane 14 — daftar yang sama
    // dengan meter klien, src/common-passwords.js): meter tidak pernah
    // memblokir submit, tapi API langsung tidak boleh lolos dengan
    // 'password123'. Dicek sebelum cek unik supaya tidak membocorkan
    // keberadaan email/nama.
    if (isCommonPassword(password)) return res.status(400).json({ error: COMMON_PASSWORD_ERROR });
    if (!isValidUsername(username)) return res.status(400).json({ error: 'Nama warga 3–24 karakter, huruf/angka/underscore saja.' });
    const emailTaken = await one('SELECT id FROM users WHERE email = ?', [email.toLowerCase()]);
    if (emailTaken) {
      // Samakan waktu respons (v8.0.71, Lane 14 — pelengkap anti-enumerasi
      // login v8.0.42): tanpa ini jalur email sudah dipakai dijawab dalam
      // ~1 ms (hanya lookup DB) sementara pendaftaran baru membayar satu
      // hash bcrypt (~100 ms) — selisih itu cukup menebak email mana yang
      // sudah terdaftar hanya dari waktu, walau CAPTCHA sudah menghalangi
      // probe massal. Satu verifikasi bcrypt dummy menutup selisihnya
      // (pola yang sama seperti login-timing.js); hasil dibuang, pesan
      // tetap spesifik demi kenyamanan pendaftar manusia.
      await verifyDummyPassword(password);
      return res.status(400).json({ error: 'Email ini sudah terdaftar. Silakan masuk.' });
    }
    const nameTaken = await one('SELECT id FROM users WHERE username = ?', [username]);
    if (nameTaken) {
      // Sama seperti di atas: nama sudah dipakai juga membayar bcrypt
      // dummy supaya tidak bisa dibedakan dari pendaftaran baru lewat waktu.
      await verifyDummyPassword(password);
      return res.status(400).json({ error: 'Nama warga ini sudah dipakai orang lain.' });
    }
    // Admin HANYA lewat kode bootstrap (env var ADMIN_BOOTSTRAP_CODE).
    // Pemberian admin berbasis email DICABUT 27 Nov 2026 (Khalid sudah
    // menjadi admin; akunnya dilindungi migrasi initDb). Email apa pun —
    // termasuk email admin — yang mendaftar tanpa kode bootstrap yang benar
    // menjadi warga biasa.
    let isAdmin = 0;
    if (admin_code) {
      if (!bootstrapCodeMatches(admin_code)) {
        return res.status(400).json({ error: 'Kode bootstrap admin salah.' });
      }
      isAdmin = 1;
    }
    // Deteksi akun ganda (v7.0.75, 1 orang 1 akun): registrasi BARU dari
    // IP/device yang sudah terikat akun AKTIF lain ditolak — kecuali
    // registrasi admin via kode bootstrap yang valid (jalan darurat).
    // Bot defense bagian 2: blocklist admin juga ditolak di sini (IP /
    // perangkat / email / domain email); IP/perangkat yang di-allowlist
    // tetap dibatasi 5 akun AKTIF (via 'ip-limit' / 'device-limit').
    const regDevice = normalizeDevice(req.body || {});
    if (!isAdmin) {
      const dup = await checkRegistrationSignals(clientIp(req), regDevice.deviceId);
      if (dup.blocked) return res.status(403).json({ error: (dup.via === 'ip-limit' || dup.via === 'device-limit') ? IP_LIMIT_REJECT_MESSAGE : DUPLICATE_REJECT_MESSAGE });
      const bl = await checkBlocklist(clientIp(req), regDevice.deviceId, email);
      if (bl.blocked) return res.status(403).json({ error: BLOCKLIST_REJECT_MESSAGE });
    }
    // Referral berbasis KODE unik 8 karakter (bukan nama). Kode tidak valid
    // = diabaikan, registrasi tetap jalan normal tanpa bonus.
    let referredBy = null;
    const refCode = (ref || '').trim().toUpperCase();
    if (refCode) {
      const refUser = await one('SELECT id FROM users WHERE referral_code = ?', [refCode]);
      if (refUser) referredBy = refUser.id;
    }
    const hash = await hashPassword(password);
    const now = Date.now();
    const result = await tx(async (t) => {
      const myCode = await generateReferralCode(t);
      const user = await t.run(
        'INSERT INTO users (email, username, pass_hash, referred_by, referral_code, premium_until, is_admin, created_at) VALUES (?,?,?,?,?,?,?,?) RETURNING id',
        [email.toLowerCase(), username, hash, referredBy, myCode, 0, isAdmin, now]);
      // Wilayah awal ACAK dan merata dari semua region yang ada (Tahap 5,
      // perbaikan bug 2026-11-27: sebelumnya hardcode region 1 = Kepulauan
      // Riau, sehingga SEMUA pemain baru lahir di sana). Query mengambil
      // region yang ada saat ini — bila region bertambah/berkurang, peluang
      // tetap merata tanpa hardcode jumlah. region_id dan home_region_id
      // diisi region acak yang sama. Fallback 1 hanya bila tabel regions
      // kosong (tidak pernah terjadi: seed selalu membuat 17 region).
      const startRegion = await t.one('SELECT id, name, exchange_rate FROM regions ORDER BY RANDOM() LIMIT 1');
      const startRegionId = startRegion ? startRegion.id : 1;
      // v7.0.46: paket awal 500 USD acuan → dikonversi ke unit lokal di
      // kurs wilayah awal (Rp9.150.000 ÷ kurs); tanpa wilayah/kurs 0 →
      // fallback kurs 1 (unit lokal = Rupiah).
      const startLocal = usdToLocal(500, Number(startRegion?.exchange_rate) || 1);
      const citizen = await t.run(
        `INSERT INTO citizens (user_id, level, xp, energy, energy_updated_at, gold, usd, region_id, home_region_id, home_changed_at, credit_score, credit_updated_at, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
        [user.id, 1, 0, 100, now, 50, startLocal, startRegionId, startRegionId, 0, 100, now, now]);
      // Pendidikan kota (v6.0.14): warga baru mengubah rata-rata Pendidikan
      // wilayah awalnya (semua warga baru ber-attr_edu 0) — hitung ulang.
      await recomputeRegionEducation(t, startRegionId);
      // Paket awal: 3 Makanan T1, 3 Senjata T1, 3 Tiket T1.
      for (const name of ['Makanan', 'Senjata', 'Tiket']) {
        const com = await t.one('SELECT id FROM commodities WHERE name = ?', [name]);
        await addItem(citizen.id, com.id, 1, 3, t);
      }
      await t.run('INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?) RETURNING id',
        [citizen.id, 'SISTEM', 'Selamat datang di Parlementer!',
          `Kamu lahir di ${startRegion?.name || 'Kepulauan Riau'}. Dunia ini masih terpecah — belum ada negara. Dirikan negaramu sendiri atau gabung lewat unifikasi. Ambil pasokan harianmu dan cari pekerjaan dari ADMIN untuk modal awal.`, now]);
      if (referredBy) {
        // Bonus TIDAK langsung cair — dicatat sebagai pending; cair saat
        // pendaftar mencapai Level 3 (lihat processReferralPayout).
        await t.run('INSERT INTO referral_pending (referrer_id, newcomer_id, status, created_at) VALUES (?,?,?,?) RETURNING id',
          [referredBy, user.id, 'pending', now]);
      }
      return { userId: user.id, myCode };
    });
    // Deteksi akun ganda (v7.0.75): catat IP + device akun baru — ikatan ini
    // yang dipakai menolak registrasi ganda berikutnya. DICATAT DI LUAR tx
    // (hotfix v7.0.77): upsert pencatatan di dalam tx pernah meracuni
    // transaksi Postgres (42702, pola bug v7.0.73) sehingga COMMIT diam-diam
    // menjadi rollback + baris user hilang padahal respons 200. Bookkeeping
    // tidak boleh membatalkan pembuatan user; ikatan tetap tercatat sebelum
    // respons dikirim, jadi proteksi anti-ganda tidak berubah.
    try { await recordLoginSignals({ run, one, sql }, result.userId, clientIp(req), regDevice.deviceId, regDevice.deviceFp); } catch (e) { console.error('[anti-ganda] catat registrasi gagal:', e.message); }
    res.cookie(COOKIE_NAME, signToken(result.userId, 0), cookieOptions());
    res.json({ ok: true, user: { id: result.userId, publicId: publicId(result.userId), email: email.toLowerCase(), username, referralCode: result.myCode } });
  }));


  app.post('/api/auth/login', r(async (req, res) => {
    const { email, password } = req.body || {};
    if (!isValidEmail(email) || !password) return res.status(400).json({ error: 'Email dan password wajib diisi.' });
    const user = await one('SELECT * FROM users WHERE email = ?', [email.toLowerCase()]);
    // Anti-enumerasi akun (v8.0.21, Lane 14 — OWASP Authentication Cheat
    // Sheet): email tak terdaftar dan password salah mengembalikan pesan
    // yang SAMA, supaya penyerang tidak bisa menebak email mana yang punya
    // akun dari pesan error. Status 400 tetap (bukan 401) agar tidak ada
    // sinyal baru yang bocor lewat kode status. v8.0.23: samakan juga
    // WAKTU respons — tanpa verifyDummyPassword, jalur ini dijawab dalam
    // ~1 ms sementara password salah butuh ~100 ms (bcrypt cost 10);
    // selisih itu saja sudah cukup menebak keberadaan akun.
    if (!user) {
      await verifyDummyPassword(password);
      return res.status(400).json({ error: 'Email atau kata sandi salah.' });
    }
    // Password dicek DULU (sebelum status banned) agar status ban tidak bisa
    // ditebak tanpa password. Akun banned TETAP diberi sesi login — tapi
    // hanya untuk membuka layar banned + sistem banding; semua API game
    // diblokir middleware penjaga banned (lihat src/app.js). Tanpa sesi ini,
    // pemain yang ke-ban tidak akan pernah bisa mengajukan banding.
    const ok = await verifyPassword(password, user.pass_hash);
    if (!ok) return res.status(400).json({ error: 'Email atau kata sandi salah.' });
    // Bot defense bagian 2: login dari IP/perangkat yang masuk blocklist
    // admin ditolak (akun lama yang IP-nya kemudian diblokir tidak bisa
    // masuk lagi). Kegagalan cek tidak boleh merusak login (fail-open,
    // pola yang sama seperti pencatatan anti-ganda di bawah).
    try {
      const loginDevice = normalizeDevice(req.body || {});
      const bl = await checkBlocklist(clientIp(req), loginDevice.deviceId, null);
      if (bl.blocked) return res.status(403).json({ error: BLOCKLIST_REJECT_MESSAGE });
    } catch (e) { console.error('[blocklist] cek login gagal:', e.message); }
    res.cookie(COOKIE_NAME, signToken(user.id, user.token_version || 0), cookieOptions());
    const citizen = await loadCitizen(user.id);
    // Deteksi akun ganda (v7.0.75): catat IP + device; bila IP/device ini
    // terikat akun aktif lain, buat flag untuk ditinjau admin — login
    // TETAP berhasil (akun lama tidak pernah auto-blokir). Kegagalan
    // pencatatan tidak boleh merusak login.
    try {
      const loginDevice = normalizeDevice(req.body || {});
      await recordLoginSignals({ run, one, sql }, user.id, clientIp(req), loginDevice.deviceId, loginDevice.deviceFp);
    } catch (e) { console.error('[anti-ganda] catat login gagal:', e.message); }
    res.json({
      ok: true,
      banned: !!user.is_banned,
      banned_reason: user.banned_reason || '',
      user: { id: user.id, publicId: publicId(user.id), email: user.email, username: user.username },
      citizen,
    });
  }));

  app.post('/api/auth/logout', r(async (req, res) => {
    // Cabut sesi di semua perangkat: naikkan token_version agar token lama
    // (termasuk yang masih tersimpan di perangkat lain) ditolak authRequired.
    const uid = getUserIdFromReq(req);
    if (uid) {
      try { await run('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [uid]); } catch { /* abaikan */ }
    }
    res.clearCookie(COOKIE_NAME, { path: '/' });
    res.json({ ok: true });
  }));

  app.get('/api/auth/me', authRequired, r(async (req, res) => {
    const citizen = await loadCitizen(req.userId);
    if (!citizen) return res.status(404).json({ error: 'Warga tidak ditemukan.' });
    res.json({
      version: VERSION,
      user: {
        id: citizen.user_id, publicId: publicId(citizen.user_id), email: citizen.email, username: citizen.username,
        avatar: citizen.avatar || null,
        is_admin: !!citizen.is_admin, is_banned: !!citizen.is_banned, banned_reason: citizen.banned_reason || '',
        is_cs_agent: !!citizen.is_cs_agent,
        is_moderator: !!citizen.is_moderator, is_brand_ambassador: !!citizen.is_brand_ambassador,
        // Lupa Password (v5.5.0): client memaksa akun ini ke halaman
        // #/reset-password sampai password baru diatur.
        pw_reset_required: !!citizen.pw_reset_required,
      },
      citizen,
    });
  }));

  // ---------- JUMLAH PEMAIN ONLINE ----------
  // Tanpa websocket: warga dianggap online bila memanggil /api/me dalam
  // 5 menit terakhir (dashboard mem-poll /api/me tiap 30 detik, jadi
  // jendela 5 menit memberi toleransi beberapa poll yang terlewat).
  // Heartbeat ditulis paling cepat 1×/menit/pemain (murah di Postgres).
  // Akun banned tidak dihitung — heartbeat dilewati + filter is_banned.
  // Ambang ONLINE_WINDOW_MS (src/game.js) dipakai juga profil/daftar
  // warga lewat onlineStatus() — satu definisi untuk seluruh game.
  const ONLINE_HEARTBEAT_MS = 60 * 1000;
  async function countOnline() {
    const row = await one(
      `SELECT COUNT(*) AS n FROM citizens c JOIN users u ON u.id = c.user_id
       WHERE c.last_seen_at > ? AND u.is_banned = 0`,
      [Date.now() - ONLINE_WINDOW_MS]);
    return Number(row?.n || 0);
  }

  // ---------- PEMAIN AKTIF HARI INI (v7.0.29) ----------
  // Warga berbeda (bukan banned) yang aktif sejak 00:00 WIB hari ini —
  // heartbeat last_seen_at ditulis tiap /api/me (throttle 60 detik, lihat
  // di atas), jadi "aktif" = memanggil /api/me hari ini. Hari kalender
  // WIB: 00:00 WIB = 17:00 UTC hari sebelumnya. Angka ASLI, tanpa boost —
  // pasangan jujur dari indikator online yang tampilannya di-boost 5× di
  // klien (perintah pemilik 30 Nov 2026). Tanpa kolom/skema baru.
  async function countActiveToday() {
    const now = Date.now();
    const wibNow = now + 7 * 3600 * 1000;
    const startTodayWib = Math.floor(wibNow / 86400000) * 86400000 - 7 * 3600 * 1000;
    const row = await one(
      `SELECT COUNT(*) AS n FROM citizens c JOIN users u ON u.id = c.user_id
       WHERE c.last_seen_at >= ? AND u.is_banned = 0`,
      [startTodayWib]);
    return Number(row?.n || 0);
  }

  // ---------- DASHBOARD / WARGA ----------
  // Mata uang daerah (v7.0.25 tampilan, v7.0.46 PEGANGAN): saldo tersimpan
  // dalam UNIT LOKAL mata uang daerah wilayah domisili (kolom citizens.usd
  // dipakai ulang — lihat db.js). { regionId, regionName, code, rate,
  // cityIndex, balanceLocal, balanceRp }: balanceLocal = saldo lokal
  // (apa adanya), balanceRp = nilai Rupiah acuan (lokal × kurs).
  // Kode kosong (baris lama sebelum migrasi) dihitung ulang dari nama
  // wilayah sebagai pengaman.
  function regionCurrencyView(r, usd) {
    const code = r.currency_code || regionCurrencyCode(r.name);
    const rate = Number(r.exchange_rate) || 1;
    return { regionId: r.id, regionName: r.name, code, rate, cityIndex: Number(r.city_index) || 100, balanceLocal: Number(usd || 0), balanceRp: localToRupiah(Number(usd || 0), rate) };
  }

  app.get('/api/me', authRequired, citizenRequired, r(async (req, res) => {
    const c = req.citizen;
    // Heartbeat online: sentuh last_seen_at bila sudah >60 detik sejak
    // sentuhan terakhir. Gagal heartbeat tidak boleh menggagalkan
    // pembacaan dashboard (pola yang sama seperti regen energi).
    if (!c.is_banned && Date.now() - (c.last_seen_at || 0) > ONLINE_HEARTBEAT_MS) {
      try { await run('UPDATE citizens SET last_seen_at = ? WHERE id = ?', [Date.now(), c.id]); }
      catch (e) { console.error('[online] heartbeat gagal:', e.message); }
    }
    const region = await one("SELECT r.*, CASE WHEN r.country_id IS NULL THEN NULL ELSE COALESCE(c.name, 'Belum Dinamai') END AS country_name FROM regions r LEFT JOIN country c ON c.id = r.country_id WHERE r.id = ?", [c.region_id]);
    const country = await getMyCountry({ one }, c);
    // Wilayah asal / kewarganegaraan (27 Nov 2026): bisa berbeda dari
    // region (lokasi saat ini) bila warga sedang berkunjung ke wilayah lain.
    const homeRegion = c.home_region_id ? await one("SELECT r.*, CASE WHEN r.country_id IS NULL THEN NULL ELSE COALESCE(c.name, 'Belum Dinamai') END AS country_name FROM regions r LEFT JOIN country c ON c.id = r.country_id WHERE r.id = ?", [c.home_region_id]) : null;
    // Status perjalanan yang sedang berjalan: null bila tidak bepergian.
    // arrivesAt/remainingMs dipakai hitung mundur di UI. Bila jam tiba
    // sudah lewat, settleTravel di loadCitizen sudah menyelesaikan
    // kedatangan — penjaga > Date.now() di sini hanya pengaman.
    // v5.7.3 — dashboard butuh rute + progres: fromRegionName = wilayah
    // saat ini (region_id BELUM berubah selama travel — baru pindah saat
    // tiba) dan totalMs = durasi penuh perjalanan, dihitung ulang dari
    // rumus yang sama seperti saat travel dimulai (travelMinutesFor +
    // +5 mnt bila event dunia hari ini Badai Besar — POST /api/regions/
    // travel memakai rumus yang sama). Progres = 1 − remaining/total.
    // Catatan: bila hari dunia berganti di tengah perjalanan (sangat
    // jarang — travel hanya hitungan menit), totalMs bisa bergeser 5 mnt
    // dan progres sedikit meleset; tampilan saja, bukan aturan main.
    // Sama untuk perjalanan mobil Pertamax (v7.0.26): totalMs dihitung
    // dari rumus Bensin, jadi progres Pertamax mulai dari ~25% (bukan
    // 0%) — jam tiba (arrivesAt/remainingMs) tetap benar; hanya bilah
    // progres yang meleset. Disengaja: menyimpan jenis bahan bakar
    // perjalanan butuh kolom baru (migrasi skema) hanya demi tampilan.
    const worldRow = await one('SELECT * FROM world WHERE id = 1');
    const travel = c.travel_to_region_id && c.travel_arrives_at > Date.now()
      ? await (async () => {
        const toRegionName = (await one('SELECT name FROM regions WHERE id = ?', [c.travel_to_region_id]))?.name || '';
        const stormExtra = worldEventFor(worldRow?.day || 1).key === 'badai' ? 5 : 0;
        const totalMs = Math.max(1, (travelMinutesFor(region?.name, toRegionName) + stormExtra) * 60000);
        const remainingMs = Math.max(0, c.travel_arrives_at - Date.now());
        return { toRegionId: c.travel_to_region_id, toRegionName, fromRegionName: region?.name || '', arrivesAt: c.travel_arrives_at, remainingMs, totalMs, progress: Math.min(1, Math.max(0, 1 - remainingMs / totalMs)) };
      })()
      : null;
    const parliamentOpensAt = await getParliamentOpensAt();
    const party = c.party_id ? await one('SELECT id, name, tag FROM parties WHERE id = ?', [c.party_id]) : null;
    const job = c.job_id ? await one('SELECT j.*, co.name AS company_name FROM jobs j LEFT JOIN companies co ON co.id = j.company_id WHERE j.id = ?', [c.job_id]) : null;
    const unread = await one('SELECT COUNT(*) AS n FROM notifications WHERE citizen_id = ? AND is_read = 0', [c.id]);
    // Lencana 🔔 ikut menghitung pengumuman yang belum dibaca (dulu hanya
    // notifikasi) — kalau tidak, pengumuman baru tidak menyalakan lencana.
    // Pengumuman terbit SEBELUM akun dibuat dianggap sudah dibaca (v7.0.39):
    // warga baru tidak lagi kena spam seluruh pengumuman lama.
    const joinedAt = Number(c.created_at) || 0;
    const unreadAnn = await one('SELECT COUNT(*) AS n FROM announcements a WHERE a.created_at > ? AND NOT EXISTS (SELECT 1 FROM announcement_reads r WHERE r.announcement_id = a.id AND r.citizen_id = ?)', [joinedAt, c.id]);
    const unreadDm = await one('SELECT COUNT(*) AS n FROM dms WHERE to_id = ? AND is_read = 0', [c.id]);
    const world = worldRow;
    const population = await one('SELECT COUNT(*) AS n FROM citizens');
    const activeWars = await sql("SELECT w.*, r.name AS region_name FROM wars w JOIN regions r ON r.id = w.region_id WHERE w.status = 'active' ORDER BY w.created_at DESC");
    // UU yang sedang divoting HANYA dari negaraku (redesain dunia).
    // Tanpa negara: tidak ada UU yang bisa divoting.
    const votingLaws = country
      ? await sql("SELECT l.*, u.username AS proposer FROM laws l JOIN citizens c ON c.id = l.proposer_id JOIN users u ON u.id = c.user_id WHERE l.country_id = ? AND l.status = 'voting' AND l.ends_at > ? ORDER BY l.ends_at ASC", [country.id, Date.now()])
      : [];
    // Mosi perang + mosi nama yang sedang divoting, HANYA dari negaraku.
    // v5.7.15 (Lane 5, inovasi dari eRepublik — di sana kongres mengusulkan
    // + memvoting UU, deklarasi perang (Natural Enemy), dsb.): sebelumnya
    // dashboard HANYA menampilkan UU, padahal mosi perang (penentu perang!)
    // dan mosi nama (penentu nama negara) sama pentingnya — pemain yang
    // tidak membuka halaman Parlemen tidak pernah tahu ada voting berjalan.
    // Bentuk: { kind: 'war'|'name', id, yes, no, endsAt, target, region, proposer }.
    // target = nama negara target (perang) atau nama yang diusulkan (nama).
    const votingMotions = country
      ? await sql(
        `SELECT 'war' AS kind, m.id, m.yes, m.no, m.ends_at, COALESCE(c2.name, 'Belum Dinamai') AS target, r.name AS region, u.username AS proposer
         FROM war_motions m JOIN citizens cc ON cc.id = m.proposer_id JOIN users u ON u.id = cc.user_id
         JOIN regions r ON r.id = m.region_id LEFT JOIN country c2 ON c2.id = m.target_country_id
         WHERE m.country_id = ? AND m.status = 'voting' AND m.ends_at > ?
         UNION ALL
         SELECT 'name' AS kind, m.id, m.yes, m.no, m.ends_at, m.name AS target, NULL AS region, u.username AS proposer
         FROM name_motions m JOIN citizens cc ON cc.id = m.proposer_id JOIN users u ON u.id = cc.user_id
         WHERE m.country_id = ? AND m.status = 'voting' AND m.ends_at > ?
         ORDER BY ends_at ASC`,
        [country.id, Date.now(), country.id, Date.now()])
      : [];
    const isPremium = c.premium_until > Date.now();
    // Bebas iklan (v6.0.10): Premium sisa LEBIH DARI 7 hari (tegas) — tag
    // Monetag tidak dimuat klien + /api/ads/* ditolak server. premiumDaysLeft
    // = sisa hari penuh (bulat ke bawah), 0 bila tidak premium.
    const premiumDaysLeft = isPremium ? Math.max(0, Math.floor((c.premium_until - Date.now()) / DAY_MS)) : 0;
    const adsFree = (c.premium_until - Date.now()) > ADS_FREE_MIN_DAYS * DAY_MS;
    // Klaim hadiah iklan Premium tanpa menonton (v6.0.21): status per
    // jenis (sisa hari ini + kapan bisa klaim lagi) — hanya dihitung
    // untuk pemain bebas iklan, supaya klien tidak menebak.
    const premiumClaim = adsFree ? await premiumClaimStatus(c.id, Date.now()) : null;
    // Batas energi & biaya latihan yang berlaku SAAT INI (Tahap 4):
    // 100 + 5×(level−1), +20 Premium, +10 Rumah Sakit Lapangan
    // (energyCapFor — satu rumus, dipakai juga eat + tick + regen).
    // Sekolah Keliling memotong biaya latihan 10%. Dashboard memakai angka
    // ini supaya yang ditampilkan sama dengan yang dibebankan server.
    const buildings = await convoyBuildings(c.id);
    const energyCap = energyCapFor(c.level, isPremium, buildings.has('health'));
    // Laju regen per menit yang berlaku SAAT INI (v6.0.32): 2,0 tanpa RS,
    // 2,2 dengan Rumah Sakit Lapangan aktif — dipakai popover energi klien.
    const regenPerMin = energyRegenPerMin(buildings.has('health'));
    // Anggaran latihan (Tahap 5): bila anggaran 'train' sedang berlaku,
    // biaya latihan 10% lebih murah lagi (setelah diskon Sekolah Keliling).
    const budgetTrain = budgetActive(country) === 'train';
    // Event dunia minggu ini (Tahap 6): Wabah Melanda menaikkan biaya
    // latihan +2 emas — ditampilkan di sini supaya sama dengan yang
    // dibebankan POST /api/train. v5.7.5 ("Event Dunia Hidup"): sertakan
    // hari berakhirnya event + event minggu berikutnya, supaya dashboard
    // bisa menampilkan bilah progres minggu + hitung mundur + pratinjau
    // (server yang mempublikasikan momen berakhir, klien tinggal hitung).
    const worldDay = world?.day || 1;
    // v8.0.36 ("Kalender Event Dunia"): sertakan juga siklus 6 minggu
    // (worldEventCycle) supaya dashboard bisa menampilkan jadwal lengkap.
    const worldEvent = { ...worldEventFor(worldDay), endsDay: worldEventEndsDay(worldDay), next: worldEventNext(worldDay), cycle: worldEventCycle(worldDay) };
    const trainCosts = {};
    for (const [key, col] of [['strength', 'attr_str'], ['strategy', 'attr_edu'], ['charisma', 'attr_eco']]) {
      const base = trainCost(c[col]);
      let cost = buildings.has('education') ? trainCostDiscounted(base) : base;
      if (budgetTrain) cost = Math.max(1, Math.round(cost * 0.9));
      if (worldEvent.key === 'wabah') cost += 2;
      trainCosts[key] = cost;
    }
    // Jeda latihan per atribut (2 menit × level) dibagi PENGALI KECEPATAN
    // (v6.0.14, tanpa cap — koreksi pemilik 28 Nov 2026: "kasih jangan
    // mentok"): pengali = 1 + 0,05×level Pendidikan + 0,02×Pendidikan kota
    // lokasi saat ini (Tahap 7 dulu −5%/level maks −50% — rumus lama dibuang).
    // Level yang dipakai = level saat ini — sama dengan level baru setelah
    // latih terakhir, karena atribut hanya naik lewat latihan.
    // regionEdu + regionSpeedMult + totalSpeedMult dikembalikan supaya
    // dashboard bisa menampilkan bonus wilayah yang berlaku.
    const regionEdu = Number(region?.education || 0);
    const regionSpeedMult = Math.round(regionTrainSpeedMult(regionEdu) * 100) / 100;
    const totalSpeedMult = Math.round(trainSpeedMult(c.attr_edu, regionEdu) * 100) / 100;
    const trainCooldowns = {};
    for (const [key, col, trainCol] of [['strength', 'attr_str', 'train_str_at'], ['strategy', 'attr_edu', 'train_edu_at'], ['charisma', 'attr_eco', 'train_eco_at']]) {
      const cdMs = trainCooldownMs(c[col], c.attr_edu, regionEdu);
      const remainingMs = Math.max(0, (c[trainCol] || 0) + cdMs - Date.now());
      trainCooldowns[key] = { remainingMs, cooldownMs: cdMs, availableAt: remainingMs > 0 ? (c[trainCol] || 0) + cdMs : null, regionEdu, regionSpeedMult, totalSpeedMult };
    }
    const refUses = await one('SELECT COUNT(*) AS n FROM users WHERE referred_by = ?', [c.user_id]);
    const refPaid = await one("SELECT COUNT(*) AS n FROM referral_pending WHERE referrer_id = ? AND status = 'paid'", [c.user_id]);
    const referral = {
      code: c.referral_code,
      uses: Number(refUses.n),
      // goldEarned = bonus yang SUDAH CAIR (Level 3), bukan total pendaftar.
      goldEarned: Number(refPaid.n) * 200,
    };
    // Militer (Tahap 6): unit + kekuatan + pengali kerusakan + perawatan
    // harian — dipakai dashboard + halaman perang.
    const myUnits = await militaryUnitsOf(c.id);
    const myPower = militaryPowerFor(myUnits);
    const military = {
      units: myUnits, power: myPower,
      mult: Math.round(unitDamageMult(myPower) * 100) / 100,
      upkeep: unitUpkeepFor(myUnits), count: unitCountFor(myUnits),
      // BUG (laporan pemain, v5.4.0): kartu MILITER dashboard menampilkan
      // "0/undefined unit" — /api/me tidak pernah mengirim `cap`, padahal
      // dashboard memakai ME.military.cap. Satu sumber kebenaran dengan
      // /api/military: unitCapFor(level) = 50 + 10×level.
      cap: unitCapFor(c.level),
      defs: MILITARY_UNITS,
    };
    // Minuman Energi (v6.0.32, mode brutal): jumlah kaleng di inventaris
    // (semua tier) — dipakai panel kerja otomatis untuk stok Brutal.
    const drinkQtyRow = await one('SELECT COALESCE(SUM(qty), 0) AS n FROM inventory WHERE citizen_id = ? AND commodity_id = (SELECT id FROM commodities WHERE name = ?)', [c.id, ENERGY_DRINK_NAME]);
    const energyDrinkQty = Number(drinkQtyRow?.n || 0);
    // Penegakan Hukum (v7.0.1): kendaraan + stok bahan bakar + status
    // penjara — dipakai halaman Penegakan Hukum + tombol travel.
    const fuelRows = await sql(`SELECT co.name AS name, COALESCE(SUM(i.qty), 0) AS n FROM inventory i JOIN commodities co ON co.id = i.commodity_id WHERE i.citizen_id = ? AND co.name IN (?, ?, ?) GROUP BY co.name`, [c.id, FUEL_BENSIN_NAME, FUEL_PERTAMAX_NAME, FUEL_AVTUR_NAME]);
    const fuelMap = Object.fromEntries(fuelRows.map((r) => [r.name, Number(r.n || 0)]));
    const vehicles = { car: !!c.has_car, plane: !!c.has_plane, bensin: fuelMap[FUEL_BENSIN_NAME] || 0, pertamax: fuelMap[FUEL_PERTAMAX_NAME] || 0, avtur: fuelMap[FUEL_AVTUR_NAME] || 0, carTaxUntil: Number(c.car_tax_until || 0), planeTaxUntil: Number(c.plane_tax_until || 0) };
    const jailedUntil = Number(c.jailed_until || 0) > Date.now() ? Number(c.jailed_until) : null;
    res.json({
      version: VERSION,
      user: {
        id: c.user_id, publicId: publicId(c.user_id), email: c.email, username: c.username,
        avatar: c.avatar || null,
        is_admin: !!c.is_admin, is_banned: !!c.is_banned, banned_reason: c.banned_reason || '',
        is_cs_agent: !!c.is_cs_agent,
        is_moderator: !!c.is_moderator, is_brand_ambassador: !!c.is_brand_ambassador,
        // Lupa Password (v5.5.0): client memaksa akun ini ke halaman
        // #/reset-password sampai password baru diatur.
        pw_reset_required: !!c.pw_reset_required,
      },
      citizen: { ...c, isPremium, energyCap, regenPerMin, trainCosts, trainCooldowns, breadLimit: breadLimitFor(isPremium), energyDrinkQty },
      // Penegakan Hukum (v7.0.1): kendaraan + bahan bakar + status penjara.
      vehicles, jailedUntil,      // Kredit skor (v3.0.0): skor + tier + batasan yang berlaku — dipakai
      // dashboard untuk panel skor (satu sumber angka dari game.js).
      credit: creditInfo(c.credit_score),
      military,
      // Event dunia minggu ini (Tahap 6) + reputasi dagang (Tahap 6).
      worldEvent,
      tradeReputation: tradeReputation(c.trades_completed || 0),
      referral,
      region, homeRegion: homeRegion ? { id: homeRegion.id, name: homeRegion.name, type: homeRegion.type, country_id: homeRegion.country_id, country_name: homeRegion.country_name } : null,
      // Mata uang daerah (v7.0.25 tampilan, v7.0.46 pegangan): saldo
      // tersimpan dalam unit lokal (lihat regionCurrencyView) — balanceLocal
      // = saldo lokal, balanceRp = nilai Rupiah acuan (lokal × kurs).
      regionCurrency: homeRegion ? regionCurrencyView(homeRegion, c.usd) : null,
      currentRegionCurrency: region ? regionCurrencyView(region, c.usd) : null,
      travel, country: countrySummary(country),
      // Parlemen: status buka + tanggal buka (untuk countdown di HUD).
      parliamentOpen: Date.now() >= parliamentOpensAt,
      parliamentOpensAt,
      // Chat dulu sebelum main (v8.0.11): akun terdaftar bila sudah
      // mengirim 1 pesan global (chat_verified_at > 0). Admin selalu
      // dianggap terdaftar (akun staf, bukan pemain baru) — selaras
      // dengan pengecualian admin di penjaga chat pertama (src/app.js).
      chatVerified: Number(c.chat_verified_at || 0) > 0 || !!c.is_admin,
      // Chat-gate kunci menu (v8.0.13): klien mengunci menu + mengalihkan
      // rute bila gate AKTIF. Field ini mengikuti CHAT_GATE_OFF (hanya tes
      // — lihat test/test-env.js): di suite lain gate-off, klien tidak boleh
      // mengunci (suite lama mendaftar lalu langsung beraksi); di produksi
      // variabel itu tidak pernah disetel, jadi gate selalu aktif di live.
      chatGateEnforced: process.env.CHAT_GATE_OFF !== '1',
      // Foto profil wajib (v8.0.33, anti-bot): akun punya foto bila
      // users.avatar terisi. Admin selalu dianggap punya foto (selaras
      // dengan pengecualian admin di penjaga foto profil, src/app.js).
      // Field photoGateEnforced mengikuti PHOTO_GATE_OFF (hanya tes —
      // lihat test/test-env.js): di suite lain gate-off, klien tidak
      // boleh mengunci (suite lama mendaftar lalu langsung beraksi).
      hasPhoto: !!c.avatar || !!c.is_admin,
      photoGateEnforced: process.env.PHOTO_GATE_OFF !== '1',
      // Pemilu wajib (v7.0.31): pemilu OPEN negara pemain yang belum ia
      // pilih dan bisa ia pilih — null bila tidak ada kewajiban. Klien
      // memakai ini untuk route guard (arahkan ke #/elections).
      mustVote: await getMandatoryVote(c),
      // Bebas iklan (v6.0.10): klien memakai ini untuk tidak memuat tag
      // Monetag + menampilkan state bebas-iklan di #/ads.
      adsFree,
      premiumDaysLeft,
      // Klaim hadiah iklan Premium tanpa menonton (v6.0.21): null bila
      // bukan pemain bebas iklan.
      premiumClaim,
      party, job,
      unread: Number(unread.n) + Number(unreadAnn.n), unreadDm: Number(unreadDm.n),
      world, population: Number(population.n), onlineCount: await countOnline(), activeToday: await countActiveToday(),
      activeWars, votingLaws, votingMotions,
      xpNext: xpForLevel(c.level),
      // Iklan berhadiah (v4.4.0): klien perlu tahu apakah AdinPlay aktif +
      // hadiah per iklan — Property ID bukan rahasia (tampil di sumber
      // halaman di semua integrasi AdinPlay), jadi aman dikirim ke klien.
      // Banner AdSense (v5.3.0): slot ID juga bukan rahasia (tampil di
      // sumber halaman di semua integrasi AdSense).
      ads: {
        enabled: ADINPLAY_PROPERTY_ID !== '', propertyId: ADINPLAY_PROPERTY_ID, rewardGold: AD_REWARD_GOLD,
        banner: { enabled: ADSENSE_BANNER_SLOT !== '' || MONETAG_BANNER_ZONE !== '', slot: ADSENSE_BANNER_SLOT, provider: ADSENSE_BANNER_SLOT !== '' ? 'adsense' : 'monetag', monetagZone: MONETAG_BANNER_ZONE, rewardGold: BANNER_REWARD_GOLD, viewMs: BANNER_VIEW_MS },
      },
      // Kerja otomatis 24 jam (v4.5.0): status untuk toggle di halaman
      // Pekerjaan — aktif/mati, akhir masa aktif, jumlah shift otomatis,
      // sedang dijeda (kelelahan) atau tidak, jam shift terakhir.
      // v6.0.32 (mode brutal): + mode ('normal'|'brutal') + drinks
      // (kaleng yang diminum runner sejauh aktivasi ini).
      autoWork: {
        active: (c.auto_work_until || 0) > Date.now(),
        until: c.auto_work_until || 0,
        shifts: c.auto_work_shifts || 0,
        paused: !!(c.auto_work_paused),
        lastAt: c.auto_work_last_at || 0,
        mode: c.auto_work_mode || 'normal',
        drinks: c.auto_work_drinks || 0,
      },
    });
  }));

  app.post('/api/claim', authRequired, citizenRequired, r(async (req, res) => {
    const today = todayStr();
    // Streak klaim harian (v6.0.0, Squad D): klaim kemarin (UTC) → streak
    // +1; bolong sehari → reset ke 1. Hadiah emas naik hari 1–7
    // (claimStreakGold: 5→11 emas), mentok hari ke-7. Bonus anggaran/
    // ideologi (+2) tetap di atasnya seperti sebelumnya.
    const yesterday = todayStr(new Date(Date.now() - 86400000));
    // Atomik: kunci baris warga + UPDATE bersyarat (last_claim_date <> hari
    // ini) + cek changes — dua request paralel, hanya satu yang berhasil.
    // Anggaran pasokan (Tahap 5): bila anggaran 'claim' sedang berlaku,
    // klaim harian memberi +2 emas tambahan. Ideologi Sosialisme: +2 emas
    // juga — TIDAK menumpuk dengan anggaran (maksimal +2 total).
    const locked = await tx(async (t) => {
      const row = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      if (row.last_claim_date === today) throw Object.assign(new Error('Pasokan hari ini sudah diambil. Kembali besok.'), { status: 400 });
      const country = await getMyCountry(t, row);
      const budgetBonus = budgetActive(country) === 'claim' ? 2 : 0;
      const ideologyBonus = ideologyDef(country?.ideology).claimBonus;
      const bonus = Math.max(budgetBonus, ideologyBonus);
      const streak = row.last_claim_date === yesterday ? (row.claim_streak || 0) + 1 : 1;
      const streakGold = claimStreakGold(streak);
      // v7.0.46: pasokan 50 USD acuan dikreditkan sebagai unit lokal di
      // kurs domisili (usdToLocal) — pajaknya dipotong applyIncomeTax
      // dalam lokal juga; reward.usd di respons tetap acuan USD.
      const claimCur = await homeCurrencyFor(t, row);
      const claimLocal = usdToLocal(DAILY_CLAIM.usd, claimCur.rate);
      const upd = await t.run('UPDATE citizens SET gold = gold + ?, usd = usd + ?, last_claim_date = ?, claim_streak = ? WHERE id = ? AND last_claim_date <> ?', [streakGold + bonus, claimLocal, today, streak, req.citizen.id, today]);
      if (!upd.changes) throw Object.assign(new Error('Pasokan hari ini sudah diambil. Kembali besok.'), { status: 400 });
      // v7.0.27 (bug peti): tandai tugas Kronik 'claim' DI DALAM transaksi
      // yang sama dengan pemberian pasokan. Dulu chronicleDone dipanggil
      // SETELAH tx commit (bersama addXp); bila addXp melempar, hadiah
      // sudah cair + last_claim_date sudah tercatat tapi tugas TIDAK
      // tertandai — dan klaim ulang hari itu ditolak server, jadi quest
      // macet seharian dengan peti abu-abu yang tidak bisa ditekan
      // (laporan prabodohsubantolol, 30 Nov 2026). UNIQUE(citizen,ckey)
      // membuat INSERT ini aman diulang (ON CONFLICT DO NOTHING).
      await t.run('INSERT INTO chronicle_done (citizen_id, ckey, done_at) VALUES (?,?,?) ON CONFLICT DO NOTHING', [req.citizen.id, 'claim', Date.now()]);
      // v7.0.1 (Dirjen Pajak): hadiah pasokan kena pajak penghasilan
      // (emas + Rupiah) — dipotong dari hadiahnya sendiri, masuk kas negara.
      const tax = await applyIncomeTax(t, row, { usd: DAILY_CLAIM.usd, gold: streakGold + bonus }, 'Pajak pasokan harian');
      return { row, bonus, streak, streakGold, tax };
    });
    const xpRes = await addXp(locked.row, DAILY_CLAIM.xp);
    // v7.0.27: penanda tugas 'claim' sudah ditulis DI DALAM transaksi di
    // atas (bukan lagi chronicleDone pasca-commit) — lihat komentar di sana.
    res.json({ ok: true, reward: { gold: locked.streakGold + locked.bonus - locked.tax.goldTax, usd: DAILY_CLAIM.usd - locked.tax.usdTax, xp: xpRes.granted }, tax: locked.tax, budgetBonus: locked.bonus > 0, claimStreak: locked.streak, streakDay: Math.min(7, locked.streak) });
  }));

  // ---------- IKLAN BERHADIAH (AdinPlay, v4.4.0) ----------
  // Bebas iklan (v6.0.10): pemain Premium sisa > 7 hari TIDAK mendapat
  // token maupun hadiah iklan apa pun — server menolak di keempat endpoint
  // di bawah (video + banner). Klien juga menyembunyikan penawaran iklan
  // (#/ads tampil state bebas-iklan) + tidak memuat tag Monetag; penolakan
  // server ini yang mengikat (klien bisa dipalsukan dari console).
  // req.citizen.premium_until tersedia via loadCitizen (join users).
  function adsFreeFor(c) { return (c?.premium_until || 0) - Date.now() > ADS_FREE_MIN_DAYS * DAY_MS; }
  function rejectAdsFree(res) {
    return res.status(403).json({ error: 'Kamu bebas iklan — Premiummu masih lebih dari 7 hari, jadi tidak ada hadiah iklan untukmu.' });
  }

  // ---------- KLAIM HADIAH IKLAN PREMIUM TANPA MENONTON (v6.0.21) ----------
  // Pemain bebas iklan (Premium sisa > 7 hari) tidak bisa menonton iklan,
  // tapi boleh mengklaim hadiah iklan TANPA menonton — video +30 emas DAN
  // banner +15 emas (perintah pemilik 29 Nov 2026, "dua-duanya").
  // Batas per jenis (independen): maks 5 klaim/hari kalender UTC + jeda
  // minimum 1 jam sejak klaim sejenis terakhir. Jejak audit memakai tabel
  // ad_rewards yang sama dengan kind 'premium-video' / 'premium-banner'
  // (tanpa migrasi skema — kind TEXT tanpa CHECK). Status per jenis:
  // { usedToday, remaining, nextAvailableAt } — nextAvailableAt = null
  // bila bisa klaim sekarang.
  const PREMIUM_CLAIM_KINDS = {
    video: { rewardKind: 'premium-video', gold: AD_REWARD_GOLD },
    banner: { rewardKind: 'premium-banner', gold: BANNER_REWARD_GOLD },
  };
  async function premiumClaimStatus(citizenId, now) {
    const dayStart = Date.parse(todayStr(new Date(now)) + 'T00:00:00.000Z');
    const out = {};
    for (const [kind, def] of Object.entries(PREMIUM_CLAIM_KINDS)) {
      const rows = await sql('SELECT granted_at FROM ad_rewards WHERE citizen_id = ? AND kind = ? AND granted_at >= ? ORDER BY granted_at DESC', [citizenId, def.rewardKind, dayStart]);
      const last = rows.length ? Number(rows[0].granted_at) : 0;
      const nextAvailableAt = last && now - last < PREMIUM_CLAIM_COOLDOWN_MS ? last + PREMIUM_CLAIM_COOLDOWN_MS : null;
      out[kind] = { usedToday: rows.length, remaining: Math.max(0, PREMIUM_CLAIM_DAILY_CAP - rows.length), nextAvailableAt };
    }
    return out;
  }
  // Alur: klien minta token tontonan (POST /api/ads/start) → video AdinPlay
  // diputar → bila selesai (callback AIP_REWARDEDGRANTED), klien panggil
  // POST /api/ads/reward dengan token itu. Hadiah TIDAK PERNAH diberikan
  // tanpa token server yang valid — callback klien mentah-mentah tidak
  // dipercaya (bisa dipalsukan dari console). Token: acak 256-bit, berlaku
  // 5 menit, satu kali pakai. Jeda minimum 30 detik antar grant per pemain
  // (anti-skrip). TANPA batas harian (perintah pemilik 28 Nov 2026).
  // Bila AdinPlay belum aktif (property ID kosong), /start menolak 503 —
  // klien menampilkan "segera hadir" dan tidak ada hadiah apa pun.
  app.post('/api/ads/start', authRequired, citizenRequired, r(async (req, res) => {
    if (adsFreeFor(req.citizen)) return rejectAdsFree(res);
    if (!ADINPLAY_PROPERTY_ID) return res.status(503).json({ error: 'Iklan berhadiah belum aktif. Tunggu aktivasi dari admin.' });
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = Date.now() + AD_TOKEN_TTL_MS;
    await run('INSERT INTO ad_tokens (token, citizen_id, expires_at, used_at) VALUES (?,?,?,NULL)', [token, req.citizen.id, expiresAt]);
    res.json({ ok: true, token, expiresAt });
  }));

  app.post('/api/ads/reward', authRequired, citizenRequired, r(async (req, res) => {
    if (adsFreeFor(req.citizen)) return rejectAdsFree(res);
    const { token } = req.body || {};
    if (!token || typeof token !== 'string') return res.status(400).json({ error: 'Token tontonan tidak valid.' });
    const now = Date.now();
    const result = await tx(async (t) => {
      const row = await t.one(forUpdate('SELECT * FROM ad_tokens WHERE token = ?'), [token]);
      if (!row || Number(row.citizen_id) !== req.citizen.id) throw Object.assign(new Error('Token tontonan tidak valid.'), { status: 400 });
      // (v5.3.0) Token banner tidak boleh ditukar hadiah video (+30) —
      // token banner lebih mudah didapat (cukup lihat 10 detik).
      if (row.kind !== 'video') throw Object.assign(new Error('Token ini bukan token video.'), { status: 400 });
      if (row.used_at) throw Object.assign(new Error('Token sudah dipakai.'), { status: 400 });
      if (Number(row.expires_at) <= now) throw Object.assign(new Error('Token sudah kedaluwarsa. Tonton iklan lagi.'), { status: 400 });
      // Jeda minimum antar grant (anti-skrip): 30 detik sejak grant terakhir.
      const last = await t.one('SELECT granted_at FROM ad_rewards WHERE citizen_id = ? ORDER BY granted_at DESC LIMIT 1', [req.citizen.id]);
      if (last && now - Number(last.granted_at) < AD_MIN_INTERVAL_MS) throw Object.assign(new Error('Terlalu cepat. Tunggu sebentar sebelum menonton lagi.'), { status: 400 });
      // Tandai token terpakai + beri emas + catat audit — atomik: UPDATE
      // bersyarat (used_at IS NULL) + cek changes membuat dua request
      // paralel dengan token yang sama hanya satu yang berhasil.
      const upd = await t.run('UPDATE ad_tokens SET used_at = ? WHERE token = ? AND used_at IS NULL', [now, token]);
      if (!upd.changes) throw Object.assign(new Error('Token sudah dipakai.'), { status: 400 });
      await t.run('UPDATE citizens SET gold = gold + ? WHERE id = ?', [AD_REWARD_GOLD, req.citizen.id]);
      await t.run("INSERT INTO ad_rewards (citizen_id, gold, granted_at, kind) VALUES (?,?,?,'video')", [req.citizen.id, AD_REWARD_GOLD, now]);
      return { gold: AD_REWARD_GOLD };
    });
    res.json({ ok: true, reward: { gold: result.gold } });
  }));

  // ---------- BANNER IKLAN BERHADIAH (v5.3.0 AdSense; v6.0.7 Monetag) ----------
  // Alur (meniru token flow video): klien merender banner;
  // BILA banner terisi/terlihat, klien minta token
  // (POST /api/ads/banner/start) → banner harus terlihat minimal
  // BANNER_VIEW_MS (10 detik) → klien panggil POST /api/ads/banner/reward
  // dengan token itu. Hadiah HANYA untuk MELIHAT banner — klik iklan
  // TIDAK PERNAH dilacak atau diberi hadiah.
  // (v6.0.7) Provider banner: AdSense bila ADSENSE_BANNER_SLOT terisi,
  // kalau tidak Monetag In-Page Push bila MONETAG_BANNER_ZONE terisi
  // (tag zona sudah site-wide di <head>). Deteksi "banner terlihat" milik
  // masing-masing provider di klien (AdSense: data-ad-status="filled";
  // Monetag: elemen iklan In-Page Push terdeteksi di DOM) — server hanya
  // menegakkan token + 10 detik + jeda 30 detik antar grant.
  // (29 Nov 2026, perintah pemilik) Batas harian banner DIHAPUS — hadiah
  // +15 emas per tampilan TANPA batas (sama seperti video). Bila tidak
  // ada provider banner yang aktif, /start menolak 503 — klien
  // menampilkan placeholder jujur.
  // Token banner TIDAK bisa ditukar hadiah video (cek kind di kedua arah).
  app.post('/api/ads/banner/start', authRequired, citizenRequired, r(async (req, res) => {
    if (adsFreeFor(req.citizen)) return rejectAdsFree(res);
    if (!ADSENSE_BANNER_SLOT && !MONETAG_BANNER_ZONE) return res.status(503).json({ error: 'Banner iklan belum aktif. Belum ada slot AdSense maupun zona Monetag yang dikonfigurasi.' });
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = Date.now() + AD_TOKEN_TTL_MS;
    await run("INSERT INTO ad_tokens (token, citizen_id, expires_at, used_at, kind) VALUES (?,?,?,NULL,'banner')", [token, req.citizen.id, expiresAt]);
    res.json({ ok: true, token, expiresAt, viewMs: BANNER_VIEW_MS });
  }));

  app.post('/api/ads/banner/reward', authRequired, citizenRequired, r(async (req, res) => {
    if (adsFreeFor(req.citizen)) return rejectAdsFree(res);
    const { token } = req.body || {};
    if (!token || typeof token !== 'string') return res.status(400).json({ error: 'Token banner tidak valid.' });
    const now = Date.now();
    const result = await tx(async (t) => {
      const row = await t.one(forUpdate('SELECT * FROM ad_tokens WHERE token = ?'), [token]);
      if (!row || Number(row.citizen_id) !== req.citizen.id) throw Object.assign(new Error('Token banner tidak valid.'), { status: 400 });
      if (row.kind !== 'banner') throw Object.assign(new Error('Token ini bukan token banner.'), { status: 400 });
      if (row.used_at) throw Object.assign(new Error('Token sudah dipakai.'), { status: 400 });
      if (Number(row.expires_at) <= now) throw Object.assign(new Error('Token sudah kedaluwarsa. Lihat banner lagi.'), { status: 400 });
      // Banner harus terlihat minimal BANNER_VIEW_MS sejak token diterbitkan.
      // Waktu terbit = expires_at − TTL (tidak ada kolom created_at).
      const issuedAt = Number(row.expires_at) - AD_TOKEN_TTL_MS;
      if (now - issuedAt < BANNER_VIEW_MS) throw Object.assign(new Error('Banner belum cukup lama terlihat. Tunggu sebentar lagi.'), { status: 400 });
      // Jeda minimum antar grant (semua jenis iklan): 30 detik sejak grant
      // terakhir — sama seperti video. (Batas harian banner dihapus
      // 29 Nov 2026 atas perintah pemilik: tanpa batas, seperti video.)
      const last = await t.one('SELECT granted_at FROM ad_rewards WHERE citizen_id = ? ORDER BY granted_at DESC LIMIT 1', [req.citizen.id]);
      if (last && now - Number(last.granted_at) < AD_MIN_INTERVAL_MS) throw Object.assign(new Error('Terlalu cepat. Tunggu sebentar sebelum klaim lagi.'), { status: 400 });
      // Tandai token terpakai + beri emas + catat audit — atomik (pola yang
      // sama dengan reward video: UPDATE bersyarat + cek changes).
      const upd = await t.run('UPDATE ad_tokens SET used_at = ? WHERE token = ? AND used_at IS NULL', [now, token]);
      if (!upd.changes) throw Object.assign(new Error('Token sudah dipakai.'), { status: 400 });
      await t.run('UPDATE citizens SET gold = gold + ? WHERE id = ?', [BANNER_REWARD_GOLD, req.citizen.id]);
      await t.run("INSERT INTO ad_rewards (citizen_id, gold, granted_at, kind) VALUES (?,?,?,'banner')", [req.citizen.id, BANNER_REWARD_GOLD, now]);
      return { gold: BANNER_REWARD_GOLD };
    });
    res.json({ ok: true, reward: { gold: result.gold } });
  }));

  // Klaim hadiah iklan Premium TANPA menonton (v6.0.21) — HANYA untuk
  // pemain bebas iklan (Premium sisa > 7 hari). Tanpa token tontonan:
  // hadiah diberikan langsung, dibatasi 5×/hari + jeda 1 jam per jenis
  // (video/banner independen). Grant atomik: kunci baris warga supaya
  // dua klaim paralel dari pemain yang sama tidak sama-sama lolos batas
  // (pola yang sama dengan klaim harian). Keempat endpoint /api/ads/*
  // yang lama TETAP menolak pemain adsFree — klaim premium hanya lewat
  // endpoint ini.
  app.post('/api/ads/premium-claim', authRequired, citizenRequired, r(async (req, res) => {
    if (!adsFreeFor(req.citizen)) return res.status(403).json({ error: 'Klaim tanpa menonton hanya untuk pemain Premium bebas iklan (sisa Premium lebih dari 7 hari).' });
    const { kind } = req.body || {};
    const def = PREMIUM_CLAIM_KINDS[kind];
    if (!def) return res.status(400).json({ error: "Jenis klaim tidak valid (pilih 'video' atau 'banner')." });
    const now = Date.now();
    const result = await tx(async (t) => {
      await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      const dayStart = Date.parse(todayStr(new Date(now)) + 'T00:00:00.000Z');
      const rows = await t.sql('SELECT granted_at FROM ad_rewards WHERE citizen_id = ? AND kind = ? AND granted_at >= ? ORDER BY granted_at DESC', [req.citizen.id, def.rewardKind, dayStart]);
      if (rows.length >= PREMIUM_CLAIM_DAILY_CAP) throw Object.assign(new Error('Batas klaim harian tercapai (5×/hari untuk hadiah ini). Kembali besok.'), { status: 429, retryAfter: Math.max(1, Math.ceil((dayStart + DAY_MS - now) / 1000)) });
      const last = rows.length ? Number(rows[0].granted_at) : 0;
      if (last && now - last < PREMIUM_CLAIM_COOLDOWN_MS) {
        const waitMin = Math.ceil((last + PREMIUM_CLAIM_COOLDOWN_MS - now) / 60000);
        throw Object.assign(new Error(`Masih jeda klaim — bisa klaim lagi dalam ${waitMin} menit.`), { status: 429, retryAfter: Math.max(1, Math.ceil((last + PREMIUM_CLAIM_COOLDOWN_MS - now) / 1000)) });
      }
      await t.run('UPDATE citizens SET gold = gold + ? WHERE id = ?', [def.gold, req.citizen.id]);
      await t.run('INSERT INTO ad_rewards (citizen_id, gold, granted_at, kind) VALUES (?,?,?,?)', [req.citizen.id, def.gold, now, def.rewardKind]);
      return { gold: def.gold };
    });
    const status = await premiumClaimStatus(req.citizen.id, Date.now());
    res.json({ ok: true, reward: { gold: result.gold }, kind, premiumClaim: status });
  }));

  // ---------- LINK SHARE HARIAN (v4.6.0, perintah pemilik 28 Nov 2026) ----------
  // Tiap warga punya link pribadi stabil /s/<kode> (kode acak 10 karakter,
  // dibuat malas saat pertama kali membuka halaman Bagikan Link). Link
  // untuk PUBLIK: siapa pun bisa klik TANPA login/tanpa akun — kliknya
  // tetap terhitung untuk pemilik link. Yang butuh akun hanya pemilik
  // (untuk menerima emas + melihat statistik).
  // Anti-fraud: 1 IP = 1 klik terhitung per hari per link (UNIQUE
  // (owner_id, ip, day) di share_clicks); +10 emas per klik terhitung,
  // maks 200 emas/hari (= 20 klik unik/hari) per pemilik. Hari memakai
  // todayStr() (UTC) — sama seperti klaim harian. Emas diberikan atomik
  // HANYA bila klik terhitung (IP baru hari itu + kuota belum habis);
  // klik duplikat-IP / di luar kuota tetap TERCATAT (gold_given 0) untuk
  // audit, tapi tidak menambah emas. Klik dari pemilik link sendiri
  // TIDAK dihitung bila terdeteksi (sesi login = pemilik) — klik tanpa
  // login dari IP yang sama dengan IP pemilik tidak bisa dibedakan dari
  // klik orang lain di belakang NAT yang sama, jadi batasannya jujur:
  // tanpa login, satu IP hanya bisa memberi +10/hari ke satu link, dan
  // kuota 200/hari tetap butuh 20 IP berbeda. TIDAK ADA kaitannya dengan
  // sistem referral (hadiah referral cair saat pendaftar Level 3 — jalur
  // terpisah, tidak disentuh).
  async function ensureShareCode(citizenId) {
    const row = await one('SELECT share_code FROM citizens WHERE id = ?', [citizenId]);
    if (row?.share_code) return row.share_code;
    for (let attempt = 0; attempt < 5; attempt++) {
      const bytes = crypto.randomBytes(10);
      let code = '';
      for (const b of bytes) code += SHARE_CODE_CHARS[b % SHARE_CODE_CHARS.length];
      const upd = await run('UPDATE citizens SET share_code = ? WHERE id = ? AND share_code IS NULL', [code, citizenId]);
      if (upd.changes) return code;
      const again = await one('SELECT share_code FROM citizens WHERE id = ?', [citizenId]);
      if (again?.share_code) return again.share_code;
    }
    throw Object.assign(new Error('Gagal membuat kode share. Coba lagi.'), { status: 500 });
  }
  // Statistik share SATU warga (satu sumber kebenaran — dipakai GET
  // /api/share DAN GET /api/admin/share): klik terhitung = baris
  // share_clicks dengan gold_given > 0; emas = klik × 10. Klik dengan
  // gold_given 0 (kuota habis) TERCATAT tapi tidak terhitung.
  async function shareStatsFor(ownerId, day) {
    // DUA query terpisah, bukan `(? IS NULL OR day = ?)` — parameter NULL
    // yang hanya dipakai di `IS NULL` membuat Postgres gagal menentukan
    // tipenya (42P18 "could not determine data type of parameter $2"):
    // di live 28 Nov 2026 GET /api/share 500 persis di sini, padahal
    // SQLite (tes e2e) tidak peduli tipe parameter sehingga tes lolos.
    // Pelajaran: JANGAN pernah menulis `? IS NULL` dengan parameter yang
    // bisa NULL di Postgres — pisah query-nya seperti di bawah.
    const rows = day == null
      ? await sql(
          `SELECT COUNT(*) AS n, COALESCE(SUM(gold_given), 0) AS gold FROM share_clicks
           WHERE owner_id = ? AND gold_given > 0`,
          [ownerId])
      : await sql(
          `SELECT COUNT(*) AS n, COALESCE(SUM(gold_given), 0) AS gold FROM share_clicks
           WHERE owner_id = ? AND gold_given > 0 AND day = ?`,
          [ownerId, day]);
    const total = rows[0] || { n: 0, gold: 0 };
    return { clicks: Number(total.n), gold: Number(total.gold) };
  }

  // Statistik share untuk pemilik link: kode + link + hari ini + total.
  app.get('/api/share', authRequired, citizenRequired, r(async (req, res) => {
    const code = await ensureShareCode(req.citizen.id);
    const day = todayStr();
    const today = await shareStatsFor(req.citizen.id, day);
    const total = await shareStatsFor(req.citizen.id, null);
    // Brand Ambassador (v6.0.28): saldo rupiah + klik ambassador (valid/
    // tidak valid) + riwayat penarikan — hanya bila pemain adalah ambassador.
    let ambassador = null;
    if (req.citizen.is_brand_ambassador) {
      const clicks = await one('SELECT COUNT(*) AS n, COALESCE(SUM(valid), 0) AS v FROM ambassador_clicks WHERE citizen_id = ?', [req.citizen.id]);
      const wds = await sql('SELECT * FROM ambassador_withdrawals WHERE citizen_id = ? ORDER BY created_at DESC, id DESC LIMIT 5', [req.citizen.id]);
      ambassador = {
        rp: Number(req.citizen.ambassador_rp || 0),
        clicksValid: Number(clicks?.v || 0),
        clicksInvalid: Number(clicks?.n || 0) - Number(clicks?.v || 0),
        perClickRp: ambassadorClickRp(req.citizen),
        withdrawals: wds,
      };
    }
    res.json({
      ok: true,
      code,
      today: { clicks: today.clicks, gold: today.gold, remaining: Math.max(0, SHARE_MAX_GOLD_PER_DAY - today.gold), cap: SHARE_MAX_GOLD_PER_DAY },
      total: { clicks: total.clicks, gold: total.gold },
      perClick: SHARE_GOLD_PER_CLICK,
      maxClicksPerDay: SHARE_MAX_CLICKS_PER_DAY,
      ambassador,
    });
  }));

  // Klik link share — PUBLIK, tanpa login. Mencatat klik lalu redirect
  // ke landing (/). Kode salah → 404 tanpa emas. Klik pemilik sendiri
  // (terdeteksi lewat sesi login) → redirect tanpa mencatat. Duplikat IP
  // di hari yang sama → redirect tanpa emas tambahan. Kuota 200/hari
  // habis → klik tetap tercatat (gold 0), tanpa emas.
  app.get('/s/:code', r(async (req, res) => {
    const code = String(req.params.code || '').trim();
    const owner = code ? await one('SELECT c.id, c.user_id, c.chat_verified_at, u.is_admin FROM citizens c JOIN users u ON u.id = c.user_id WHERE c.share_code = ?', [code]) : null;
    if (!owner) return res.status(404).send('Link tidak ditemukan.');
    // Klik sendiri: sesi login milik pemilik link → jangan hitung.
    const uid = getUserIdFromReq(req);
    if (uid && Number(uid) === Number(owner.user_id)) return res.redirect('/');
    const ip = (req.ip || 'unknown').slice(0, 45);
    const day = todayStr();
    await tx(async (t) => {
      const ownerRow = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [owner.id]);
      const counted = await t.one(
        'SELECT COUNT(*) AS n FROM share_clicks WHERE owner_id = ? AND day = ? AND gold_given > 0',
        [owner.id, day]);
      // Chat-gate (v8.0.13): pemilik link yang belum chat 1× tidak mendapat
      // emas dari klik share — hadiah gameplay dilarang sebelum aktivasi.
      // Jalur GET /s/:code ini publik di luar /api/, jadi lolos penjaga
      // gate di src/app.js; dijaga di sini. Ikuti CHAT_GATE_OFF (hanya tes).
      const shareGateLocked = process.env.CHAT_GATE_OFF !== '1' && Number(owner.chat_verified_at || 0) === 0 && !owner.is_admin;
      const gold = shareGateLocked ? 0 : (Number(counted.n) < SHARE_MAX_CLICKS_PER_DAY ? SHARE_GOLD_PER_CLICK : 0);
      const insertSql = isPg
        ? 'INSERT INTO share_clicks (owner_id, ip, day, gold_given, created_at) VALUES (?,?,?,?,?) ON CONFLICT (owner_id, ip, day) DO NOTHING'
        : 'INSERT OR IGNORE INTO share_clicks (owner_id, ip, day, gold_given, created_at) VALUES (?,?,?,?,?)';
      const ins = await t.run(insertSql, [owner.id, ip, day, gold, Date.now()]);
      if (ins.changes && gold > 0) {
        await t.run('UPDATE citizens SET gold = gold + ? WHERE id = ?', [gold, owner.id]);
        // v7.0.1 (Dirjen Pajak): komisi share kena pajak penghasilan (emas).
        await applyIncomeTax(t, ownerRow, { gold }, 'Pajak komisi share');
      }
      // Brand Ambassador (v6.0.28): bila pemilik link adalah ambassador
      // aktif, catat kunjungan ini ke ambassador_clicks (valid ATAU tidak —
      // anti-bot) dan tambah saldo rupiah hanya bila valid. Sistem share
      // emas di atas + referral TIDAK berubah.
      // Urutan cek (alasan pertama yang kena yang dicatat): bot-ua →
      // rate-limit (≥10 klik/IP/jam kalender) → terlalu-cepat (< 5 detik
      // sejak klik sebelumnya dari IP yang sama) → duplikat-hari-ini
      // (sudah ada 1 klik VALID dari IP ini hari ini).
      const amb = await t.one('SELECT c.ambassador_click_rp, u.is_brand_ambassador FROM citizens c JOIN users u ON u.id = c.user_id WHERE c.id = ?', [owner.id]);
      if (amb?.is_brand_ambassador) {
        const ua = String(req.headers['user-agent'] || '');
        const ipHash = crypto.createHash('sha256').update(ip).digest('hex');
        const now = Date.now();
        let invalidReason = null;
        if (!ua.trim() || BA_BOT_UA_PATTERNS.some((p) => ua.toLowerCase().includes(p))) invalidReason = 'bot-ua';
        if (!invalidReason) {
          const hourStart = Math.floor(now / 3600000) * 3600000;
          const hourRow = await t.one('SELECT COUNT(*) AS n FROM ambassador_clicks WHERE citizen_id = ? AND ip_hash = ? AND created_at >= ?', [owner.id, ipHash, hourStart]);
          if (Number(hourRow?.n || 0) >= BA_MAX_CLICKS_PER_IP_HOUR) invalidReason = 'rate-limit';
        }
        if (!invalidReason) {
          const lastRow = await t.one('SELECT MAX(created_at) AS last_at FROM ambassador_clicks WHERE citizen_id = ? AND ip_hash = ?', [owner.id, ipHash]);
          if (lastRow?.last_at && now - Number(lastRow.last_at) < BA_MIN_CLICK_GAP_MS) invalidReason = 'terlalu-cepat';
        }
        if (!invalidReason) {
          const dupRow = await t.one('SELECT COUNT(*) AS n FROM ambassador_clicks WHERE citizen_id = ? AND ip_hash = ? AND day = ? AND valid = 1', [owner.id, ipHash, day]);
          if (Number(dupRow?.n || 0) >= 1) invalidReason = 'duplikat-hari-ini';
        }
        // Chat-gate (v8.0.13): pemilik link yang belum chat 1× tidak
        // mendapat Rp ambassador dari klik (sama seperti emas di atas).
        let valid = invalidReason ? 0 : 1;
        if (valid && shareGateLocked) { valid = 0; invalidReason = 'belum-chat'; }
        await t.run('INSERT INTO ambassador_clicks (citizen_id, ip_hash, day, valid, reason, created_at) VALUES (?,?,?,?,?,?)', [owner.id, ipHash, day, valid, invalidReason, now]);
        if (valid) await t.run('UPDATE citizens SET ambassador_rp = ambassador_rp + ? WHERE id = ?', [ambassadorClickRp(amb), owner.id]);
      }
    });
    return res.redirect('/');
  }));

  app.post('/api/train', authRequired, citizenRequired, r(async (req, res) => {
    const { attr } = req.body || {};
    if (!['str', 'edu', 'eco'].includes(attr)) return res.status(400).json({ error: 'Atribut tidak dikenal.' });
    const col = attr === 'str' ? 'attr_str' : attr === 'edu' ? 'attr_edu' : 'attr_eco';
    const trainCol = attr === 'str' ? 'train_str_at' : attr === 'edu' ? 'train_edu_at' : 'train_eco_at';
    const attrLabel = attr === 'str' ? 'Kekuatan' : attr === 'edu' ? 'Pendidikan' : 'Ekonomi';
    // Atomik: kunci baris warga + UPDATE bersyarat (gold >= biaya) + cek
    // changes — biaya tidak pernah terpotong dua kali dari saldo yang sama.
    const now = Date.now();
    const done = await tx(async (t) => {
      const row = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      // Jeda latihan (2 menit × level atribut saat ini = level baru
      // setelah latih terakhir): atribut ini tidak bisa dilatih lagi
      // sampai jedanya habis. Atribut lain tidak ikut terkunci. Kunci
      // baris (FOR UPDATE) membuat dua request paralel berurutan — yang
      // kedua membaca train_*_at yang baru ditulis yang pertama, lalu
      // ditolak 400.
      // Bonus wilayah (v6.0.14): pengali kecepatan latihan ikut Pendidikan
      // kota LOKASI saat ini (region_id) — +0,02 per poin kota, tanpa cap.
      const regRow = await t.one('SELECT education FROM regions WHERE id = ?', [row.region_id]);
      const regionEdu = Number(regRow?.education || 0);
      const cdMs = trainCooldownMs(row[col], row.attr_edu, regionEdu);
      const remainingMs = (row[trainCol] || 0) + cdMs - now;
      if (remainingMs > 0) throw Object.assign(new Error(`Latihan ${attrLabel} masih jeda. Coba lagi dalam ${formatCooldownMs(remainingMs)}.`), { status: 400 });
      // Bonus konvoi (Tahap 3, BUG-7): Sekolah Keliling aktif -> latihan
      // 10% lebih murah (minimal 1 emas). Biaya yang ditampilkan di
      // dashboard memakai angka yang sama (lihat /api/me: trainCosts).
      // Anggaran latihan (Tahap 5): anggaran 'train' yang berlaku memotong
      // 10% lagi (setelah diskon konvoi), minimal 1 emas.
      const buildings = await convoyBuildings(req.citizen.id, t);
      const baseCost = trainCost(row[col]);
      let cost = buildings.has('education') ? trainCostDiscounted(baseCost) : baseCost;
      const country = await getMyCountry(t, row);
      if (budgetActive(country) === 'train') cost = Math.max(1, Math.round(cost * 0.9));
      // Event dunia (Tahap 6): Wabah Melanda -> biaya latihan +2 emas.
      const wday = await getWorldDay(t);
      if (worldEventFor(wday).key === 'wabah') cost += 2;
      const upd = await t.run(`UPDATE citizens SET gold = gold - ?, ${col} = ${col} + 1, ${trainCol} = ? WHERE id = ? AND gold >= ?`, [cost, now, req.citizen.id, cost]);
      if (!upd.changes) throw Object.assign(new Error(`Butuh ${cost} emas untuk latihan ini.`), { status: 400 });
      return { row, cost, regionEdu };
    });
    await addXp(done.row, 20);
    await chronicleDone(done.row, 'train');
    // Misi harian v6.0.0 (Squad D): latihan berhasil +1 progres 'train'.
    await bumpMissionValue(null, req.citizen.id, 'train');
    const newLevel = done.row[col] + 1;
    // Jeda setelah latihan memakai Pendidikan SETELAH latihan ini (bila
    // yang dilatih adalah Pendidikan, level barunya yang berlaku).
    const eduAfter = attr === 'edu' ? done.row.attr_edu + 1 : done.row.attr_edu;
    const cooldownMs = trainCooldownMs(newLevel, eduAfter, done.regionEdu);
    res.json({ ok: true, cost: done.cost, level: newLevel, cooldownMs, availableAt: now + cooldownMs, regionEdu: done.regionEdu, regionSpeedMult: Math.round(regionTrainSpeedMult(done.regionEdu) * 100) / 100, totalSpeedMult: Math.round(trainSpeedMult(eduAfter, done.regionEdu) * 100) / 100 });
    // Pendidikan kota: bila yang dilatih adalah Pendidikan, rata-rata
    // Pendidikan wilayah ASAL (home) berubah — hitung ulang wilayah itu.
    // Kegagalan hitung ulang tidak boleh menggagalkan latihan yang sudah
    // berhasil (nilai diperbaiki tick harian berikutnya).
    if (attr === 'edu') {
      try { await recomputeRegionEducation({ one, run }, done.row.home_region_id); }
      catch (e) { console.error('[pendidikan-kota] hitung ulang setelah latih gagal:', e.message); }
    }
  }));

  app.post('/api/eat', authRequired, citizenRequired, r(async (req, res) => {
    const { tier } = req.body || {};
    const t = Math.max(1, Math.min(5, Number(tier) || 1));
    const food = await one('SELECT id FROM commodities WHERE name = ?', ['Makanan']);
    // (v4.5.0, perbaikan bug roti Premium): premium_until HANYA ada di
    // tabel users — baris `locked` (SELECT * FROM citizens) TIDAK
    // pernah punya kolom itu, jadi cap lama selalu tanpa bonus +20.
    // Status Premium diambil dari req.citizen (loadCitizen JOIN users).
    const isPremium = (req.citizen.premium_until || 0) > Date.now();
    const limit = breadLimitFor(isPremium);
    const result = await tx(async (tx) => {
      const locked = await tx.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      if (locked.bread_today >= limit) throw Object.assign(new Error(`Jatah roti harian (${limit}) sudah habis.`), { status: 400 });
      const ok = await takeItem(locked.id, food.id, t, 1, tx);
      if (!ok) throw Object.assign(new Error(`Tidak ada Makanan T${t} di inventaris.`), { status: 400 });
      const gain = foodEnergy(t);
      // Batas energi (Tahap 4): energyCapFor — 100 + 5×(level−1), +20
      // Premium, +10 RS Lapangan. Selaras dengan /api/me dan tick harian.
      const buildings = await convoyBuildings(locked.id, tx);
      const cap = energyCapFor(locked.level, isPremium, buildings.has('health'));
      const energy = Math.min(cap, locked.energy + gain);
      const upd = await tx.run('UPDATE citizens SET energy = ?, bread_today = bread_today + 1 WHERE id = ? AND bread_today < ?', [energy, locked.id, limit]);
      if (!upd.changes) throw Object.assign(new Error(`Jatah roti harian (${limit}) sudah habis.`), { status: 400 });
      // `gained` = SELISIH energi nyata (bukan nominal): bila energi
      // sudah di cap, roti tetap terpotong tapi gained = 0 — toast tidak
      // boleh lagi berbohong "Energi +10".
      return { energy, gained: energy - locked.energy, locked };
    });
    // (Tahap 7) Tulis misi 'bread' ke JSON dihapus — tulis itu mati: progres
    // roti dibaca dari bread_today (sudah +1 di UPDATE di atas). Kolom
    // JSON-nya sudah dihapus.
    await chronicleDone(result.locked, 'eat');
    res.json({ ok: true, energy: result.energy, gained: result.gained });
  }));

  // ---------- MINUMAN ENERGI (tiket #17 LIO, v3.1.0) ----------
  // Kaleng Minuman Energi: beli di Inventaris 0,10 emas/kaleng, sekali
  // minum +1 energi (dibatasi cap energi pemain). Beli: emas dipotong
  // atomik (UPDATE bersyarat + cek changes); minum: kaleng diambil dari
  // inventaris + energi naik, tidak melebihi cap.
  app.post('/api/shop/energy-drink', authRequired, citizenRequired, r(async (req, res) => {
    const rawQty = Number((req.body || {}).qty);
    if (!Number.isInteger(rawQty) || rawQty < 1) return res.status(400).json({ error: 'Jumlah minimal 1 kaleng.' });
    const qty = rawQty;
    const cost = Math.round(ENERGY_DRINK_PRICE_GOLD * qty * 100) / 100;
    const drink = await one('SELECT id FROM commodities WHERE name = ?', [ENERGY_DRINK_NAME]);
    if (!drink) return res.status(500).json({ error: 'Minuman Energi belum tersedia.' });
    const bought = await tx(async (t) => {
      const upd = await t.run('UPDATE citizens SET gold = gold - ? WHERE id = ? AND gold >= ?', [cost, req.citizen.id, cost]);
      if (!upd.changes) throw Object.assign(new Error(`Butuh ${cost} emas untuk ${qty} kaleng Minuman Energi.`), { status: 400 });
      await addItem(req.citizen.id, drink.id, 1, qty, t);
      return qty;
    });
    res.json({ ok: true, qty: bought, cost, priceEach: ENERGY_DRINK_PRICE_GOLD });
  }));

  // MINUM SEKALIGUS (v4.6.0, saran LIO): bila qty TIDAK dikirim, minum
  // sampai energi penuh (atau sampai kaleng habis) dalam satu tekan —
  // bukan satu kaleng per tekan. qty eksplisit (1–100) tetap didukung
  // untuk kompatibilitas lama. Kaleng yang tidak terminum tetap di
  // inventaris (tidak ada yang hilang); energi penuh → 400 tanpa kaleng
  // terpotong.
  // v6.0.32 (mode brutal): minum memakai tier TERENDAH dulu (T1 → T5) —
  // tier TIDAK mengubah efek minuman (+1 energi per kaleng apa pun
  // tiernya), jadi kaleng produksi pabrik tingkat tinggi sama bergunanya
  // dengan kaleng beli (T1).
  app.post('/api/inventory/drink', authRequired, citizenRequired, r(async (req, res) => {
    const rawQty = (req.body || {}).qty;
    const qtyGiven = rawQty !== undefined && rawQty !== null;
    if (qtyGiven && (!Number.isInteger(Number(rawQty)) || Number(rawQty) < 1 || Number(rawQty) > 100)) return res.status(400).json({ error: 'Jumlah 1–100 kaleng.' });
    const qty = qtyGiven ? Number(rawQty) : Infinity;
    const drink = await one('SELECT id FROM commodities WHERE name = ?', [ENERGY_DRINK_NAME]);
    if (!drink) return res.status(500).json({ error: 'Minuman Energi belum tersedia.' });
    const result = await tx(async (t) => {
      const locked = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      const buildings = await convoyBuildings(locked.id, t);
      // (v4.5.0, perbaikan bug roti Premium — sama seperti /api/eat):
      // premium_until hanya ada di users; status Premium dari req.citizen.
      const cap = energyCapFor(locked.level, (req.citizen.premium_until || 0) > Date.now(), buildings.has('health'));
      const room = cap - locked.energy;
      if (room <= 0) throw Object.assign(new Error('Energi sudah penuh.'), { status: 400 });
      // Jeda minum 2 menit (perintah pemilik 3 Des 20:32 WIB): cek di dalam
      // tx terkunci yang sama supaya tidak balapan dengan request lain.
      const now = Date.now();
      const remainMs = ENERGY_DRINK_COOLDOWN_MS - (now - (locked.last_drink_at || 0));
      if (remainMs > 0) throw Object.assign(new Error(`Minuman Energi masih cooldown — tunggu ${Math.ceil(remainMs / 1000)} detik lagi.`), { status: 400 });
      const stocks = await t.sql('SELECT * FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND qty > 0 ORDER BY tier ASC', [locked.id, drink.id]);
      const have = stocks.reduce((s, r) => s + (r.qty || 0), 0);
      if (have <= 0) throw Object.assign(new Error('Tidak ada Minuman Energi di inventaris. Beli dulu di bawah.'), { status: 400 });
      const drinkQty = Math.min(qty, have, room);
      let left = drinkQty;
      for (const s of stocks) {
        if (left <= 0) break;
        const take = Math.min(left, s.qty);
        const ok = await takeItem(locked.id, drink.id, s.tier, take, t);
        if (!ok) throw Object.assign(new Error('Tidak ada Minuman Energi di inventaris.'), { status: 400 });
        left -= take;
      }
      const energy = locked.energy + drinkQty * ENERGY_DRINK_ENERGY;
      await t.run('UPDATE citizens SET energy = ?, last_drink_at = ? WHERE id = ?', [energy, now, locked.id]);
      return { energy, gained: drinkQty * ENERGY_DRINK_ENERGY, drank: drinkQty, remaining: have - drinkQty, cap, cooldownMs: ENERGY_DRINK_COOLDOWN_MS };
    });
    res.json({ ok: true, ...result });
  }));

  // ---------- MISI HARIAN ----------
  // v6.0.0 (Squad D): tiap hari dunia tampil 4 dari pool 9 misi
  // (dailyMissionsFor — rotasi deterministik per hari dunia). Progres
  // 'energy'/'bread' dibaca dari kolom citizens; 'chat' + 6 misi baru
  // (shift/trade/train/travel/read/vote) dari mission_progress — diisi
  // event handler masing-masing (bumpMissionValue) dan direset tick harian.
  async function missionProgressFor(t, c, key) {
    if (key === 'energy') return c.energy_spent_today || 0;
    if (key === 'bread') return c.bread_today || 0;
    return missionValue(t, c.id, key);
  }
  app.get('/api/missions', authRequired, citizenRequired, r(async (req, res) => {
    const c = req.citizen;
    const worldDay = await getWorldDay();
    const todays = dailyMissionsFor(worldDay);
    const claimed = await missionClaimedKeys(null, c.id);
    const rotating = await Promise.all(todays.map(async (d) => ({
      ...d,
      progress: await missionProgressFor(null, c, d.key),
      claimed: claimed.includes(d.key),
    })));
    // Misi harian wajib chat (v7.0.8): tampil SETIAP hari di luar rotasi.
    // Progres dari chat_room_counts hari WIB ini; klaim day-scoped.
    const day = wibDateStr();
    const fixed = await Promise.all(FIXED_DAILY_MISSIONS.map(async (d) => {
      const room = d.key === 'chat_global' ? 'global' : 'indonesia';
      return {
        ...d,
        progress: await roomCountFor(null, c.user_id, room, day),
        claimed: claimed.includes(fixedMissionClaimKey(d.key, day)),
      };
    }));
    res.json({ worldDay, missions: [...rotating, ...fixed] });
  }));

  app.post('/api/missions/claim', authRequired, citizenRequired, r(async (req, res) => {
    const { key } = req.body || {};
    const fixed = FIXED_DAILY_MISSIONS.find((x) => x.key === key);
    const d = fixed || DAILY_MISSIONS.find((x) => x.key === key);
    if (!d) return res.status(400).json({ error: 'Misi tidak dikenal.' });
    if (!fixed) {
      const todays = dailyMissionsFor(await getWorldDay());
      if (!todays.some((x) => x.key === key)) return res.status(400).json({ error: 'Misi ini bukan misi hari ini.' });
    }
    // Atomik: kunci baris warga, baca progres segar, klaim sekali saja.
    const claimTax = await tx(async (t) => {
      const c = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      const progress = fixed
        ? await roomCountFor(t, c.user_id, fixed.key === 'chat_global' ? 'global' : 'indonesia')
        : await missionProgressFor(t, c, key);
      if (progress < d.target) throw Object.assign(new Error('Misi belum selesai.'), { status: 400 });
      // Kunci klaim misi tetap day-scoped (hari WIB) supaya hapusan
      // mission_claims oleh tick tidak memungkinkan klaim ganda.
      const claimKey = fixed ? fixedMissionClaimKey(key) : key;
      const claimed = await missionClaimedKeys(t, c.id);
      if (claimed.includes(claimKey)) throw Object.assign(new Error('Hadiah misi ini sudah diklaim.'), { status: 400 });
      await insertMissionClaim(t, c.id, claimKey);
      await t.run('UPDATE citizens SET gold = gold + ? WHERE id = ?', [d.reward, c.id]);
      // v7.0.1 (Dirjen Pajak): hadiah misi kena pajak penghasilan (emas).
      return applyIncomeTax(t, c, { gold: d.reward }, 'Pajak hadiah misi harian');
    });
    res.json({ ok: true, reward: d.reward - claimTax.goldTax, tax: claimTax.goldTax });
  }));

  // ---------- KRONIK ----------
  app.get('/api/chronicle', authRequired, citizenRequired, r(async (req, res) => {
    const c = req.citizen;
    const done = await chronicleDoneKeys(null, c.id);
    const claimed = await chronicleClaimedChapters(null, c.id);
    res.json({
      chapters: CHRONICLE.map((ch) => ({
        ...ch,
        done: ch.tasks.filter((t) => done.includes(t.key)).length,
        total: ch.tasks.length,
        claimed: claimed.includes(ch.chapter),
        tasks: ch.tasks.map((t) => ({ ...t, done: done.includes(t.key) })),
      })),
    });
  }));

  app.post('/api/chronicle/claim', authRequired, citizenRequired, r(async (req, res) => {
    const { chapter } = req.body || {};
    const ch = CHRONICLE.find((x) => x.chapter === Number(chapter));
    if (!ch) return res.status(400).json({ error: 'Babak tidak dikenal.' });
    // Atomik: kunci baris warga, baca done/claimed segar, klaim sekali saja.
    const chronicleTax = await tx(async (t) => {
      const c = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      const done = await chronicleDoneKeys(t, c.id);
      const claimed = await chronicleClaimedChapters(t, c.id);
      if (!ch.tasks.every((t2) => done.includes(t2.key))) throw Object.assign(new Error('Masih ada tugas yang belum selesai di babak ini.'), { status: 400 });
      if (claimed.includes(ch.chapter)) throw Object.assign(new Error('Hadiah babak ini sudah diklaim.'), { status: 400 });
      await insertChronicleClaim(t, c.id, ch.chapter);
      await t.run('UPDATE citizens SET gold = gold + ? WHERE id = ?', [ch.reward, c.id]);
      // v7.0.1 (Dirjen Pajak): hadiah Kronik kena pajak penghasilan (emas).
      return applyIncomeTax(t, c, { gold: ch.reward }, 'Pajak hadiah Kronik');
    });
    res.json({ ok: true, reward: ch.reward - chronicleTax.goldTax, tax: chronicleTax.goldTax });
  }));

  // Kunjungan halaman (v2.5.0 'map', v5.7.3 'market', v7.0.17 'country',
  // 'explore' 3 Des 2026): menandai tugas kronik selesai. Hanya kunci yang
  // dikenal yang diterima; idempotent (chronicleDone sudah memeriksa
  // duplikat). 'market' yatim sebelum v5.7.3 — tidak ada penanda, jadi
  // Babak I stuck 7/8 untuk semua pemain. 'country' yatim sampai v7.0.17
  // (BUG #12, laporan KENZZ): satu-satunya penanda ada di POST
  // /api/countries — MENDIRIKAN negara (Level 10 + 100 emas), bukan
  // mengunjungi halaman negara — jadi tugas "Kunjungi halaman negara"
  // mustahil selesai untuk warga biasa. TIDAK ada backfill (pola 'market'
  // v5.7.3): pemain tinggal buka #/country sekali. 'explore' menggantikan
  // tugas Kronik Babak 2 'travel' (harus bepergian ke wilayah lain) —
  // saran Khangkoeng 3 Des 20:38 WIB: tutorial jangan mengharuskan pindah
  // ke luar daerah, cukup memberitahu (lihat peta) saja.
  app.post('/api/chronicle/visit', authRequired, citizenRequired, r(async (req, res) => {
    const { key } = req.body || {};
    if (key !== 'map' && key !== 'market' && key !== 'country' && key !== 'explore') return res.status(400).json({ error: 'Kunjungan tidak dikenal.' });
    await chronicleDone(req.citizen, key);
    res.json({ ok: true });
  }));

  // ---------- TUTORIAL AWAL (overlay, v5.2.0) ----------
  // Tandai tutorial awal selesai ATAU dilewati — keduanya menutup overlay
  // secara permanen. Tersimpan di SERVER (citizens.tutorial_done) supaya
  // pemain baru yang login di perangkat lain tetap tidak melihatnya lagi.
  // Idempotent: sudah 1 tetap 1; tanpa hadiah, tanpa efek lain.
  app.post('/api/tutorial/done', authRequired, citizenRequired, r(async (req, res) => {
    await run('UPDATE citizens SET tutorial_done = 1 WHERE id = ?', [req.citizen.id]);
    res.json({ ok: true });
  }));

  // ---------- PETA: koordinat ibu kota + kunjungan kronik ----------
  // /api/regions menyertakan coords (REGION_COORDS) supaya peta besar di
  // klien bisa menaruh penanda KAMU + label di posisi geografis nyata.
  // POST /api/chronicle/visit menandai tugas kronik 'map' (Jelajahi peta)
  // saat pemain membuka peta besar — sebelumnya tugas ini tidak pernah
  // ditandai selesai oleh endpoint mana pun.

  // ---------- INVENTARIS ----------
  app.get('/api/inventory', authRequired, citizenRequired, r(async (req, res) => {
    const rows = await sql(
      `SELECT i.*, c.name, c.category, c.ref_usd, c.ref_gold FROM inventory i
       JOIN commodities c ON c.id = i.commodity_id WHERE i.citizen_id = ? AND i.qty > 0 ORDER BY c.name, i.tier`,
      [req.citizen.id]);
    // v6.0.24: harga acuan per TINGKAT (ref × tingkat) — nilai inventaris
    // dan daftar barang ikut tingkatnya.
    const tieredRows = rows.map((x) => {
      const tier = Number(x.tier) || 1;
      return {
        ...x,
        ref_usd: tieredRef(Number(x.ref_usd || 0), tier),
        ref_gold: tieredRef(Number(x.ref_gold || 0), tier),
      };
    });
    const value = tieredRows.reduce((s, x) => s + x.qty * x.ref_usd, 0);
    res.json({ items: tieredRows, totalQty: tieredRows.reduce((s, x) => s + x.qty, 0), marketValue: value });
  }));

  // ---------- PENCAPAIAN ----------
  // v6.0.0 (Squad D): 3 medali butuh agregat, bukan kolom warga — dihitung
  // di sini (media_mogul = total views artikel; party_founder = pernah
  // memimpin partai; diplomat = jumlah voting pemilu/UU/anggaran).
  async function achievementProgressFor(c, key) {
    if (key === 'media_mogul') {
      const row = await one('SELECT COALESCE(SUM(views),0) AS n FROM articles WHERE author_id = ?', [c.id]);
      return Number(row?.n || 0);
    }
    if (key === 'party_founder') {
      const row = await one('SELECT 1 AS x FROM parties WHERE leader_id = ? LIMIT 1', [c.id]);
      return row ? 1 : 0;
    }
    if (key === 'diplomat') {
      const row = await one('SELECT (SELECT COUNT(*) FROM election_votes WHERE citizen_id = ?) + (SELECT COUNT(*) FROM law_votes WHERE citizen_id = ?) + (SELECT COUNT(*) FROM budget_votes WHERE citizen_id = ?) AS n', [c.id, c.id, c.id]);
      return Number(row?.n || 0);
    }
    return achievementProgress(c, key);
  }
  app.get('/api/achievements', authRequired, citizenRequired, r(async (req, res) => {
    const c = req.citizen;
    const claimed = await sql('SELECT akey FROM achievements WHERE citizen_id = ? AND claimed = 1', [c.id]);
    const claimedSet = new Set(claimed.map((x) => x.akey));
    const list = await Promise.all(ACHIEVEMENTS.map(async (a) => {
      const progress = await achievementProgressFor(c, a.key);
      return { ...a, progress, claimed: claimedSet.has(a.key), ready: progress >= a.target && !claimedSet.has(a.key) };
    }));
    res.json({
      achievements: list,
      totalGold: ACHIEVEMENTS.reduce((s, a) => s + a.reward, 0),
    });
  }));

  app.post('/api/achievements/claim', authRequired, citizenRequired, r(async (req, res) => {
    const { key } = req.body || {};
    const a = ACHIEVEMENTS.find((x) => x.key === key);
    if (!a) return res.status(400).json({ error: 'Pencapaian tidak dikenal.' });
    // Atomik (BUG-3): kunci baris warga + INSERT ... ON CONFLICT DO NOTHING
    // — dua klaim paralel hanya satu yang mengembalikan baris (changes=1).
    await tx(async (t) => {
      const c = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      if ((await achievementProgressFor(c, key)) < a.target) throw Object.assign(new Error('Pencapaian belum tercapai.'), { status: 400 });
      const ins = await t.run('INSERT INTO achievements (citizen_id, akey, claimed) VALUES (?,?,1) ON CONFLICT (citizen_id, akey) DO NOTHING RETURNING citizen_id', [c.id, key]);
      if (!ins.changes) throw Object.assign(new Error('Hadiah sudah diklaim.'), { status: 400 });
      await t.run('UPDATE citizens SET gold = gold + ? WHERE id = ?', [a.reward, c.id]);
    });
    res.json({ ok: true, reward: a.reward });
  }));

  // ---------- SELAMA KAMU PERGI + SENSUS DUNIA (v6.0.0, Squad D) ----------
  // GET /api/away?since=<epoch ms>: agregasi read-only sejak kunjungan
  // terakhir klien (localStorage `parlementer_last_visit`, dikirim klien;
  // tanpa `since` = 24 jam terakhir). Tanpa migrasi — membaca notifikasi,
  // DM, penjualan pasar, perang, dan pemilu yang sudah tercatat.
  // GET /api/census: ranking dari data yang ada (terkaya, terkuat, paling
  // aktif koran, paling banyak begadang, paling rajin kerja, paling banyak
  // dagang) — kompetisi tanpa combat, hampir tanpa biaya.
  app.get('/api/away', authRequired, citizenRequired, r(async (req, res) => {
    const c = req.citizen;
    const since = Math.max(0, Number(req.query.since) || (Date.now() - 86400000));
    const notifs = await sql('SELECT id, category, title, content, created_at FROM notifications WHERE citizen_id = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 20', [c.id, since]);
    const unread = await one('SELECT COUNT(*) AS n FROM notifications WHERE citizen_id = ? AND is_read = 0', [c.id]);
    const dms = await sql('SELECT d.id, d.content, d.created_at, u.username AS from_name FROM dms d JOIN citizens dc ON dc.id = d.from_id JOIN users u ON u.id = dc.user_id WHERE d.to_id = ? AND d.created_at >= ? ORDER BY d.created_at DESC LIMIT 10', [c.id, since]);
    const sales = await one('SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total FROM market_tx WHERE seller_id = ? AND created_at >= ?', [c.id, since]);
    const myCountry = await getMyCountry({ one }, c);
    const wars = myCountry ? await sql("SELECT id, status, created_at FROM wars WHERE (attacker_country_id = ? OR defender_country_id = ?) AND created_at >= ? ORDER BY created_at DESC LIMIT 5", [myCountry.id, myCountry.id, since]) : [];
    const elections = await sql('SELECT id, status, created_at FROM elections WHERE created_at >= ? ORDER BY created_at DESC LIMIT 5', [since]);
    const mentions = await sql("SELECT cm.id, cm.content, cm.created_at, u.username AS from_name FROM chat_messages cm JOIN citizens cc ON cc.id = cm.citizen_id JOIN users u ON u.id = cc.user_id WHERE cm.content LIKE ? AND cm.created_at >= ? AND cm.citizen_id <> ? ORDER BY cm.created_at DESC LIMIT 10", [`%${c.username || ''}%`, since, c.id]);
    res.json({
      since,
      unreadNotifications: Number(unread?.n || 0),
      notifications: notifs,
      dms,
      sales: { count: Number(sales?.n || 0), total: Number(sales?.total || 0) },
      wars, elections, mentions,
    });
  }));

  // ---------- SENSUS DUNIA (peringkat publik) ----------
  // v6.0.27: akun ADMIN (users.is_admin = 1) DIKECUALIKAN dari semua daftar
  // peringkat — filter di server (SQL), bukan disembunyikan di client.
  // v7.0.7: akun CUSTOMER SERVICE (users.is_cs_agent = 1) juga
  // dikecualikan — pola filter yang sama persis seperti admin.
  app.get('/api/census', authRequired, citizenRequired, r(async (req, res) => {
    const top = async (q, params = [], limit = 5) => sql(q, [...params, limit]);
    // v8.0.8: harga emas DINAMIS mengikuti VALAS — kurs tengah FX
    // (goldFxMidRate: (jual terbaik + beli terbaik) / 2, USD/emas, pola
    // yang sama seperti pajak kendaraan v7.0.38) × RP_PER_USD; bila belum
    // ada penawaran di salah satu sisi (mid null) → fallback
    // GOLD_FX_FALLBACK_RATE_USD (10 USD = Rp183.000/emas, sama seperti
    // MINT_RATE). Ranking TERKAYA = emas × harga dinamis + lokal × kurs.
    const goldMidUsd = await goldFxMidRate(null);
    const goldPriceRp = (goldMidUsd ?? GOLD_FX_FALLBACK_RATE_USD) * RP_PER_USD;
    const richest = await top(`SELECT u.username, c.title, c.gold, c.usd, c.level, r.currency_code, r.exchange_rate, r.name AS region_name FROM citizens c JOIN users u ON u.id = c.user_id LEFT JOIN regions r ON r.id = c.home_region_id WHERE u.is_banned = 0 AND u.is_admin = 0 AND u.is_cs_agent = 0 ORDER BY c.gold * ? + c.usd * COALESCE(r.exchange_rate, 1) DESC LIMIT ?`, [goldPriceRp]);
    const strongest = await top(`SELECT u.username, c.title, c.attr_str, c.level, c.total_damage FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.is_banned = 0 AND u.is_admin = 0 AND u.is_cs_agent = 0 ORDER BY c.attr_str DESC, c.total_damage DESC LIMIT ?`);
    const press = await top(`SELECT u.username, c.title, COALESCE(SUM(a.views),0) AS views, COUNT(a.id) AS articles FROM citizens c JOIN users u ON u.id = c.user_id LEFT JOIN articles a ON a.author_id = c.id WHERE u.is_banned = 0 AND u.is_admin = 0 AND u.is_cs_agent = 0 GROUP BY c.id, u.username, c.title HAVING COUNT(a.id) > 0 ORDER BY views DESC LIMIT ?`);
    // "Paling banyak begadang": pesan chat jam 00:00–04:59 (waktu server).
    // Jam dihitung per dialek: SQLite strftime vs Postgres EXTRACT.
    const nightHour = isPg
      ? `EXTRACT(HOUR FROM to_timestamp(cm.created_at / 1000)) < 5`
      : `CAST(strftime('%H', datetime(cm.created_at / 1000, 'unixepoch')) AS INTEGER) < 5`;
    const nightOwls = await top(`SELECT u.username, c.title, COUNT(*) AS n FROM chat_messages cm JOIN citizens c ON c.id = cm.citizen_id JOIN users u ON u.id = c.user_id WHERE u.is_banned = 0 AND u.is_admin = 0 AND u.is_cs_agent = 0 AND ${nightHour} GROUP BY u.username, c.title ORDER BY n DESC LIMIT ?`);
    const workers = await top(`SELECT u.username, c.title, c.shifts FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.is_banned = 0 AND u.is_admin = 0 AND u.is_cs_agent = 0 ORDER BY c.shifts DESC LIMIT ?`);
    const traders = await top(`SELECT u.username, c.title, c.trades_completed FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.is_banned = 0 AND u.is_admin = 0 AND u.is_cs_agent = 0 ORDER BY c.trades_completed DESC LIMIT ?`);
    // v7.0.42: TERKAYA tampil dalam mata uang daerah masing-masing pemain —
    // kode + kurs wilayah asal (home_region_id, sumber kurs yang sama seperti
    // /api/currencies: regions.exchange_rate). Tanpa wilayah → null, client
    // fallback tampil Rupiah seperti sebelumnya.
    // v7.0.46: c.usd kini UNIT LOKAL pemain itu sendiri (bukan USD) — client
    // menampilkannya langsung (fmtMoney); ranking dihitung dari nilai
    // Rupiah kekayaan: emas × harga dinamis VALAS (v8.0.8, fallback
    // Rp183.000 bila belum ada penawaran) + lokal × kurs.
    const richestLocal = richest.map((x) => ({
      ...x,
      curCode: x.region_name ? (x.currency_code || regionCurrencyCode(x.region_name)) : null,
      curRate: x.region_name ? (Number(x.exchange_rate) || 1) : null,
    }));
    res.json({ richest: richestLocal, strongest, press, nightOwls, workers, traders, goldPriceRp, goldPriceSource: goldMidUsd == null ? 'fallback' : 'valas' });
  }));

  // ---------- AKTIVITAS SAYA (Tahap 3, §7) ----------
  // Riwayat transaksi pasar + aktivitas/pemberitahuan warga. FX tidak punya
  // tautan warga di fx_history (hanya harga), jadi riwayat FX tidak tampil.
  app.get('/api/activity', authRequired, citizenRequired, r(async (req, res) => {
    const transactions = await sql(
      `SELECT t.*, c.name AS commodity_name,
        CASE WHEN t.buyer_id = ? THEN 'beli' ELSE 'jual' END AS direction
       FROM market_tx t JOIN commodities c ON c.id = t.commodity_id
       WHERE t.buyer_id = ? OR t.seller_id = ?
       ORDER BY t.created_at DESC LIMIT 50`,
      [req.citizen.id, req.citizen.id, req.citizen.id]);
    const events = await sql(
      'SELECT * FROM notifications WHERE citizen_id = ? ORDER BY created_at DESC LIMIT 50',
      [req.citizen.id]);
    res.json({ transactions, events });
  }));

  // ---------- NOTIFIKASI ----------
  app.get('/api/notifications', authRequired, citizenRequired, r(async (req, res) => {
    const rows = await sql('SELECT * FROM notifications WHERE citizen_id = ? ORDER BY created_at DESC LIMIT 50', [req.citizen.id]);
    res.json({ notifications: rows });
  }));
  app.post('/api/notifications/read', authRequired, citizenRequired, r(async (req, res) => {
    await run('UPDATE notifications SET is_read = 1 WHERE citizen_id = ?', [req.citizen.id]);
    res.json({ ok: true });
  }));

  // ---------- PENGUMUMAN UPDATE ("Apa yang Baru", Tahap 4) ----------
  // Nomor update stabil = urutan created_at menaik (Update #1 = yang
  // pertama diterbitkan). Diambil dari tabel announcements, bukan hardcode.
  function numberAnnouncements(rows) {
    const asc = [...rows].sort((a, b) => a.created_at - b.created_at || a.id - b.id);
    const num = new Map(asc.map((a, i) => [a.id, i + 1]));
    return rows.map((a) => ({ ...a, num: num.get(a.id) }));
  }
  app.get('/api/announcements', authRequired, citizenRequired, r(async (req, res) => {
    const rows = await sql('SELECT * FROM announcements ORDER BY created_at DESC, id DESC');
    const reads = await sql('SELECT announcement_id FROM announcement_reads WHERE citizen_id = ?', [req.citizen.id]);
    const readSet = new Set(reads.map((x) => x.announcement_id));
    // Pengumuman terbit SEBELUM akun dibuat dianggap sudah dibaca (v7.0.39) —
    // riwayat tetap tampil semua, hanya statusnya "Dibaca".
    const joinedAt = Number(req.citizen.created_at) || 0;
    const list = numberAnnouncements(rows).map((a) => ({ ...a, read: readSet.has(a.id) || a.created_at <= joinedAt }));
    res.json({ announcements: list, unreadCount: list.filter((a) => !a.read).length });
  }));

  // ---------- KABAR PUBLIK (v8.0.21, inovasi backend Lane 1 — dihidupkan
  // kembali dari v6.0.2 yang hilang saat reset 15 lane 5 Des 2026) ----------
  // GET /api/public/announcements — umpan pengumuman update game
  // ("Apa yang Baru") yang bisa dibaca TANPA login. Pola dispatch
  // publik + world happenings dari API NationStates (keyless public
  // API, tanpa akun/kunci) dan query baca-saja API Politics & War
  // (nations, wars, trade prices — komunitas membangun tracker/bot di
  // atasnya): komunitas bisa menampilkan kabar terbaru di Discord,
  // landing page, atau bot tanpa akun pemain. Hanya-baca, tanpa data
  // pemain (tanpa created_by / status baca), tanpa secret, tanpa efek
  // samping. Nomor Update #N stabil sama seperti /api/announcements
  // (diurutkan created_at menaik di seluruh tabel, baru dipotong limit
  // — bukan dinomori ulang per halaman). ?limit= dibatasi 1..50
  // (default 10; nilai tak valid → 10). Dikecualikan dari penjaga
  // banned di src/app.js seperti /api/world + /api/health supaya
  // selalu menjawab.
  app.get('/api/public/announcements', r(async (req, res) => {
    let limit = parseInt(req.query.limit, 10);
    if (!Number.isFinite(limit) || limit < 1) limit = 10;
    if (limit > 50) limit = 50;
    const rows = await sql('SELECT id, title, body, created_at FROM announcements ORDER BY created_at DESC, id DESC');
    const total = rows.length;
    const list = numberAnnouncements(rows).slice(0, limit).map((a) => ({ id: a.id, num: a.num, title: a.title, body: a.body, created_at: a.created_at }));
    res.json({ announcements: list, total });
  }));
  // Daftar yang Akan Dibenarkan (v6.0.20): item yang akan ditambahkan /
  // sedang dibenarkan — hanya baca, tanpa data pemain lain. Urut: status
  // (dikerjakan dulu, antrean, selesai), lalu nomor antrean menaik.
  app.get('/api/fix-queue', authRequired, citizenRequired, r(async (req, res) => {
    const rows = await sql(`SELECT id, queue_no, kind, title, detail, status, version, created_at, updated_at FROM fix_queue ORDER BY CASE status WHEN 'dikerjakan' THEN 0 WHEN 'antrean' THEN 1 ELSE 2 END, queue_no ASC, id ASC`);
    res.json({ items: rows });
  }));

  // ---------- TRANSPARANSI DONASI (v6.0.34) ----------
  // Pendapatan website dari iklan — angka diatur MANUAL oleh admin (bukan
  // dari provider iklan); 30% dari total didonasikan (kebijakan pemilik,
  // TETAP — bukan setelan admin). Publik tanpa login; jangan bocorkan
  // data lain. Nilai awal 0 (jujur: belum diisi admin).
  app.get('/api/ad-revenue', r(async (req, res) => {
    const totalRow = await one("SELECT value FROM db_meta WHERE key = 'ad_revenue_total_rp'");
    const atRow = await one("SELECT value FROM db_meta WHERE key = 'ad_revenue_updated_at'");
    const total = Math.max(0, Math.floor(Number(totalRow?.value || 0)) || 0);
    res.json({ total_rp: total, donated_rp: Math.floor(total * 30 / 100), updated_at: atRow ? (Number(atRow.value) || null) : null });
  }));
  // Leaderboard Donasi & Top Up — diisi MANUAL oleh admin; publik tanpa
  // login; urut jumlah DESC lalu tanggal ASC; 20 teratas per jenis.
  app.get('/api/leaderboards', r(async (req, res) => {
    const rows = await sql(`SELECT id, kind, name, amount_rp, note, created_at, updated_at FROM leaderboards ORDER BY kind ASC, amount_rp DESC, created_at ASC, id ASC`);
    const pick = (kind) => rows.filter((x) => x.kind === kind).slice(0, 20).map((x) => ({
      id: Number(x.id), name: x.name, amount_rp: Number(x.amount_rp), note: x.note || null, created_at: Number(x.created_at),
    }));
    res.json({ donasi: pick('donasi'), topup: pick('topup') });
  }));
  app.post('/api/announcements/read', authRequired, citizenRequired, r(async (req, res) => {
    const { id, all } = req.body || {};
    const now = Date.now();
    if (all) {
      const rows = await sql('SELECT id FROM announcements');
      for (const a of rows) {
        await run('INSERT INTO announcement_reads (announcement_id, citizen_id, read_at) VALUES (?,?,?) ON CONFLICT (announcement_id, citizen_id) DO NOTHING',
          [a.id, req.citizen.id, now]);
      }
    } else if (id) {
      const a = await one('SELECT id FROM announcements WHERE id = ?', [Number(id)]);
      if (!a) return res.status(404).json({ error: 'Pengumuman tidak ditemukan.' });
      await run('INSERT INTO announcement_reads (announcement_id, citizen_id, read_at) VALUES (?,?,?) ON CONFLICT (announcement_id, citizen_id) DO NOTHING',
        [a.id, req.citizen.id, now]);
    } else {
      return res.status(400).json({ error: 'id atau all wajib diisi.' });
    }
    res.json({ ok: true });
  }));

  // ---------- PROFIL ----------
  // Pencarian nama: cocok persis dulu; bila tidak ada, fallback tak peka
  // huruf besar/kecil. Nama tampil selalu huruf besar (CSS
  // .profile-hero-name uppercase), jadi pemain yang membuka
  // #/profile/NAMA-KAPITAL harus tetap menemukan warga yang namanya
  // tersimpan campuran huruf — sebelumnya `=` peka huruf bisa 404.
  // ---------- KTP (v7.0.22) ----------
  // Kartu identitas digital warga sendiri. Tanpa kewarganegaraan →
  // { hasKtp: false, ktp: null } (bukan error — pemain baru memang belum
  // punya KTP). Membaca sekaligus menerbitkan/memperbarui KTP (malas).
  app.get('/api/ktp', authRequired, citizenRequired, r(async (req, res) => {
    const ktp = await ensureKtp(req.citizen);
    res.json({ hasKtp: !!ktp, ktp });
  }));

  app.get('/api/profile/:username', authRequired, r(async (req, res) => {
    // Kolom eksplisit (bukan `c.*`): `id` ada di users DAN citizens —
    // `SELECT *` membuat `u.id` ambigu (driver menyimpan kolom terakhir).
    const q = `SELECT c.id AS citizen_id, u.id AS user_id, u.username, u.avatar, u.premium_until, u.referral_code, u.is_banned,
      c.level, c.xp, c.bio, c.shifts, c.total_salary, c.total_goods_usd, c.total_damage, c.attacks, c.frontline_attacks,
      c.attr_str, c.attr_edu, c.attr_eco, c.created_at, c.last_seen_at, c.party_id, c.home_region_id, c.credit_score, c.credit_updated_at, c.trades_completed, c.title
      FROM users u JOIN citizens c ON c.user_id = u.id WHERE `;
    let u = await one(q + 'u.username = ?', [req.params.username]);
    if (!u) u = await one(q + 'LOWER(u.username) = LOWER(?)', [req.params.username]);
    if (!u) return res.status(404).json({ error: 'Warga tidak ditemukan.' });
    // Profil menunjukkan wilayah ASAL (kewarganegaraan, home_region_id) —
    // bukan lokasi kunjungan saat ini.
    const region = await one("SELECT r.name, CASE WHEN r.country_id IS NULL THEN NULL ELSE COALESCE(c.name, 'Belum Dinamai') END AS country_name FROM regions r LEFT JOIN country c ON c.id = r.country_id WHERE r.id = ?", [u.home_region_id]);
    const party = u.party_id ? await one('SELECT name, tag FROM parties WHERE id = ?', [u.party_id]) : null;
    const companies = await sql('SELECT id, name, type FROM companies WHERE owner_id = ?', [u.citizen_id]);
    const articles = await sql('SELECT id, title, created_at FROM articles WHERE author_id = ? ORDER BY created_at DESC LIMIT 5', [u.citizen_id]);
    // Statistik referral hanya untuk pemilik profil sendiri.
    let referral = null;
    let referralCode = null;
    if (req.userId === u.user_id) {
      const uses = await one('SELECT COUNT(*) AS n FROM users WHERE referred_by = ?', [u.user_id]);
      const paid = await one("SELECT COUNT(*) AS n FROM referral_pending WHERE referrer_id = ? AND status = 'paid'", [u.user_id]);
      referral = { code: u.referral_code, uses: Number(uses.n), goldEarned: Number(paid.n) * 200 };
      referralCode = u.referral_code;
    }
    // KTP (v7.0.22) — dibaca di luar res.json supaya gagal KTP tidak
    // menggagalkan halaman profil.
    let ktpView = null;
    try { ktpView = await ensureKtp({ id: u.citizen_id, user_id: u.user_id, username: u.username, level: u.level, home_region_id: u.home_region_id }); }
    catch (e) { console.error('[ktp] baca KTP profil gagal:', e.message); }
    // Profil publik = ALLOWLIST eksplisit (jangan spread `...u`: baris
    // citizens membawa gold/usd/energi/kelelahan/misi/kronik yang TIDAK
    // boleh bocor ke pemain lain — audit §4.12 memperingatkan pola spread
    // baris user ke respons). last_seen_at = "terakhir main" (kolom sudah
    // ada sejak v7, heartbeat /api/me memperbaruinya).
    res.json({ profile: {
      citizen_id: u.citizen_id, user_id: u.user_id, username: u.username, avatar: u.avatar,
      publicId: publicId(u.user_id), level: u.level, xp: u.xp, bio: u.bio,
      shifts: u.shifts, total_salary: u.total_salary, total_goods_usd: u.total_goods_usd,
      total_damage: u.total_damage, attacks: u.attacks, frontline_attacks: u.frontline_attacks,
      attr_str: u.attr_str, attr_edu: u.attr_edu, attr_eco: u.attr_eco,
      created_at: u.created_at, last_seen_at: u.last_seen_at,
      // Status online per warga (v4.3.0, saran LIO): flag + label siap
      // tampil ("Online" / "Terakhir online 2 jam lalu" /
      // "Belum pernah terlihat online"), dihitung dari last_seen_at yang
      // sama dengan heartbeat /api/me — tanpa sistem paralel.
      ...onlineStatus(u.last_seen_at),
      // Skor kredit bersifat PUBLIK (v3.0.0): semua pemain bisa melihat
      // skor pemain lain — tidak seperti emas/USD/energi yang disembunyikan.
      // Profil TIDAK lewat loadCitizen, jadi pemulihan dihitung di sini
      // tanpa menulis DB (hanya pemilik yang menulis lewat loadCitizen).
      credit_score: creditScoreSettled(u.credit_score, u.credit_updated_at, u.is_banned),
      credit: creditInfo(creditScoreSettled(u.credit_score, u.credit_updated_at, u.is_banned)),
      // Reputasi dagang (Tahap 6) + kekuatan militer (Tahap 6): PUBLIK,
      // seperti skor kredit — bukan data sensitif (bukan emas/USD/energi).
      trades_completed: u.trades_completed || 0,
      trade_reputation: tradeReputation(u.trades_completed || 0).label,
      military_power: await militaryPowerOf(u.citizen_id),
      region_name: region?.name, country_name: region?.country_name || null,
      // KTP (v7.0.22): kartu identitas warga yang dilihat — diterbitkan
      // malas saat profil dibuka (warga bernegara yang belum punya baris
      // KTP langsung diterbitkan); tanpa negara → null.
      ktp: ktpView,
      party, companies, articles, referral, referral_code: referralCode,
      isPremium: u.premium_until > Date.now(),
      // Gelar pemain / name tag (v6.0.26): teks kosmetik dari admin,
      // NULL = tanpa gelar — tampil sebagai badge di samping nama.
      title: u.title ?? null,
    } });
  }));
  app.post('/api/profile/bio', authRequired, citizenRequired, r(async (req, res) => {
    const { bio } = req.body || {};
    if ((bio || '').length > 1000) return res.status(400).json({ error: 'Biografi maksimal 1000 karakter.' });
    await run('UPDATE citizens SET bio = ? WHERE id = ?', [bio || '', req.citizen.id]);
    res.json({ ok: true });
  }));
  app.post('/api/profile/rename', authRequired, citizenRequired, r(async (req, res) => {
    const { name } = req.body || {};
    if (!isValidUsername(name)) return res.status(400).json({ error: 'Nama 3–24 karakter, huruf/angka/underscore saja.' });
    await tx(async (t) => {
      const locked = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      if (locked.gold < 50) throw Object.assign(new Error('Ganti nama butuh 50 emas.'), { status: 400 });
      const taken = await t.one('SELECT id FROM users WHERE username = ? AND id != ?', [name, locked.user_id]);
      if (taken) throw Object.assign(new Error('Nama ini sudah dipakai.'), { status: 400 });
      await t.run('UPDATE users SET username = ? WHERE id = ?', [name, locked.user_id]);
      const upd = await t.run('UPDATE citizens SET gold = gold - 50 WHERE id = ? AND gold >= 50', [locked.id]);
      if (!upd.changes) throw Object.assign(new Error('Ganti nama butuh 50 emas.'), { status: 400 });
    });
    res.json({ ok: true });
  }));

  // ---------- FOTO PROFIL ----------
  // Simpan sebagai data URL di kolom users.avatar — tanpa layanan baru
  // (Vercel serverless tidak punya filesystem permanen). Browser sudah
  // me-resize/crop gambar jadi persegi 256×256 sebelum mengirim.
  // Batas: data URL gambar (JPEG/PNG/WebP) yang valid, ≤ 500 KB
  // (dinaikkan dari 100 KB, permintaan ADMIN/Khalid 2026-11-27 — pemain
  // sudah dijanjikan "naik ke 500 KB"). Hanya untuk akun sendiri — tidak
  // ada parameter target, selalu req.userId.
  // Tahap 3 (§6.3): browser juga mengirim avatar_sm — versi 48×48 (≤ 25 KB)
  // yang dipakai di daftar chat/DM supaya satu polling chat tidak lagi
  // mengunduh ~683 KB × 100 pesan. avatar_sm NULL untuk foto lama (belum
  // diunggah ulang) — chat memakai fallback inisial di sana.
  const AVATAR_MAX_BYTES = 500 * 1024;
  const AVATAR_SM_MAX_BYTES = 25 * 1024;
  // Foto perusahaan (v2.4.0): batas yang sama seperti foto profil (500 KB)
  // + thumbnail 50 KB, pola yang sama seperti sampul artikel.
  const COMPANY_PHOTO_MAX_BYTES = 500 * 1024;
  const COMPANY_PHOTO_SM_MAX_BYTES = 50 * 1024;
  // Parser gambar bersama ada di util.js (dipakai juga gambar artikel).
  const parseAvatarDataUrl = (dataUrl, maxBytes = AVATAR_MAX_BYTES) => parseImageDataUrl(dataUrl, maxBytes);
  app.post('/api/profile/avatar', authRequired, r(async (req, res) => {
    // (v4.6.0, penyelidikan bug foto LIO): file HEIC dari galeri HP gagal
    // di-decode browser — kenali di sini supaya pesannya spesifik HEIC
    // (dengan jalan keluar), bukan tuduhan format generik.
    if (isHeicDataUrl(req.body?.avatar)) {
      return res.status(400).json({ error: HEIC_ERROR_MESSAGE });
    }
    const parsed = parseAvatarDataUrl(req.body?.avatar);
    if (!parsed) {
      return res.status(400).json({ error: 'Foto harus gambar JPEG/PNG/WebP yang valid dan ukurannya maksimal 500 KB.' });
    }
    // avatar_sm opsional: bila dikirim harus valid dan ≤ 25 KB. Foto lama
    // yang tidak mengirimkannya tetap tersimpan (avatar_sm NULL).
    let parsedSm = null;
    if (req.body?.avatar_sm) {
      parsedSm = parseAvatarDataUrl(req.body.avatar_sm, AVATAR_SM_MAX_BYTES);
      if (!parsedSm) {
        return res.status(400).json({ error: 'Foto kecil (thumbnail) harus gambar JPEG/PNG/WebP yang valid dan ukurannya maksimal 25 KB.' });
      }
    }
    if (parsedSm) {
      await run('UPDATE users SET avatar = ?, avatar_sm = ? WHERE id = ?', [parsed.dataUrl, parsedSm.dataUrl, req.userId]);
    } else {
      await run('UPDATE users SET avatar = ? WHERE id = ?', [parsed.dataUrl, req.userId]);
    }
    res.json({ ok: true, bytes: parsed.bytes });
  }));
  app.post('/api/profile/avatar/delete', authRequired, r(async (req, res) => {
    await run('UPDATE users SET avatar = NULL, avatar_sm = NULL WHERE id = ?', [req.userId]);
    res.json({ ok: true });
  }));

  // ---------- PEKERJAAN ----------
  app.get('/api/jobs', authRequired, citizenRequired, r(async (req, res) => {
    const { type, region, sort } = req.query;
    let where = '1=1';
    const params = [];
    if (type === 'fixed' || type === 'share') { where += ' AND j.salary_type = ?'; params.push(type); }
    if (region) { where += ' AND j.region_id = ?'; params.push(Number(region)); }
    const order = sort === 'salary' ? 'j.salary DESC' : sort === 'level' ? 'j.level_min ASC' : 'j.created_at DESC';
    const rows = await sql(
      `SELECT j.*, co.name AS company_name, r.name AS region_name,
        (SELECT COUNT(*) FROM citizens WHERE job_id = j.id) AS workers
       FROM jobs j LEFT JOIN companies co ON co.id = j.company_id
       JOIN regions r ON r.id = j.region_id WHERE ${where} ORDER BY ${order}`,
      params);
    const stats = await one('SELECT COUNT(*) AS open, SUM(CASE WHEN is_admin = 0 THEN seats - seats_taken ELSE 0 END) AS seats, MAX(salary) AS best FROM jobs WHERE seats_taken < seats');
    // Upah ADMIN yang berlaku (Tahap 5): UU upah ADMIN mengubah jumlah
    // bahan mentah per shift (pengali admin_pay_mult + ideologi Sosialisme
    // ×1.1). Frontend menampilkan effectiveQty agar yang terlihat sama
    // dengan yang diterima. Event dunia (Tahap 6): Panen Raya menaikkan
    // upah bahan ADMIN +20% — ikut dihitung di sini supaya tampilan dan
    // shift (POST /api/jobs/shift) memakai angka yang sama.
    const myCountry = await getMyCountry({ one }, req.citizen);
    const adminPayMult = getAdminPayMult({ one }, myCountry);
    const wday = await getWorldDay();
    const worldEvent = worldEventFor(wday);
    const eventMult = worldEvent.key === 'panen' ? 1.2 : 1;
    const jobs = rows.map((j) => j.salary_type === 'goods'
      ? { ...j, effectiveQty: Math.max(1, Math.floor((j.pay_qty || 0) * adminPayMult * eventMult)) }
      : j);
    res.json({ jobs, stats, adminPayMult, worldEvent });
  }));

  app.post('/api/jobs/apply', authRequired, citizenRequired, requireNotJailed, r(async (req, res) => {
    const { job_id } = req.body || {};
    const wasAutoWork = (req.citizen.auto_work_until || 0) > Date.now();
    const oldJobId = req.citizen.job_id;
    // Atomik: kunci baris lowongan + baris warga, baca ulang syarat di dalam
    // tx, naikkan kursi hanya bila masih ada (WHERE seats_taken < seats).
    await tx(async (t) => {
      const job = await t.one(forUpdate('SELECT * FROM jobs WHERE id = ?'), [job_id]);
      if (!job) throw Object.assign(new Error('Lowongan tidak ditemukan.'), { status: 404 });
      const c = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      if (c.level < job.level_min) throw Object.assign(new Error(`Butuh Level ${job.level_min} untuk melamar.`), { status: 400 });
      if (c.region_id !== job.region_id) throw Object.assign(new Error('Kamu harus berada di wilayah perusahaan itu untuk melamar.'), { status: 400 });
      if (c.job_id === job.id) throw Object.assign(new Error('Kamu sudah bekerja di lowongan ini.'), { status: 400 });
      // Lowongan ADMIN tanpa batas pekerja: lewati cek + hitung kursi
      // (jumlah pekerja dibaca dari citizens.job_id di GET /api/jobs).
      if (!job.is_admin && job.seats_taken >= job.seats) throw Object.assign(new Error('Kursi lowongan ini sudah penuh.'), { status: 400 });
      if (c.job_id) await t.run('UPDATE jobs SET seats_taken = seats_taken - 1 WHERE id = ? AND seats_taken > 0', [c.job_id]);
      // Pindah pekerjaan mematikan kerja otomatis (v4.5.0): shift
      // otomatis terikat pekerjaan saat aktivasi; nyalakan lagi manual
      // di pekerjaan baru bila mau.
      if (c.job_id && c.job_id !== job.id) await t.run('UPDATE citizens SET auto_work_until = 0, auto_work_started_at = 0, auto_work_paused = 0 WHERE id = ?', [c.id]);
      await t.run('UPDATE citizens SET job_id = ? WHERE id = ?', [job.id, c.id]);
      if (!job.is_admin) {
        const inc = await t.run('UPDATE jobs SET seats_taken = seats_taken + 1 WHERE id = ? AND seats_taken < seats', [job.id]);
        if (!inc.changes) throw Object.assign(new Error('Kursi lowongan ini sudah penuh.'), { status: 400 });
      }
    });
    if (wasAutoWork && oldJobId && oldJobId !== Number(job_id)) await notify(req.citizen.id, 'SISTEM', 'Kerja otomatis dimatikan', 'Kamu pindah pekerjaan — kerja otomatis berhenti. Nyalakan lagi dari panel PEKERJAANMU bila mau.');
    await chronicleDone(req.citizen, 'job');
    res.json({ ok: true });
  }));

  app.post('/api/jobs/quit', authRequired, citizenRequired, r(async (req, res) => {
    const c = req.citizen;
    if (!c.job_id) return res.status(400).json({ error: 'Kamu sedang tidak bekerja.' });
    const wasAutoWork = (c.auto_work_until || 0) > Date.now();
    await tx(async (t) => {
      await t.run('UPDATE jobs SET seats_taken = seats_taken - 1 WHERE id = ? AND seats_taken > 0', [c.job_id]);
      // Keluar pekerjaan mematikan kerja otomatis (v4.5.0).
      await t.run('UPDATE citizens SET job_id = NULL, auto_work_until = 0, auto_work_started_at = 0, auto_work_paused = 0 WHERE id = ?', [c.id]);
    });
    if (wasAutoWork) await notify(c.id, 'SISTEM', 'Kerja otomatis dimatikan', 'Kamu berhenti bekerja — kerja otomatis berhenti.');
    res.json({ ok: true });
  }));

  // ---------- SHIFT (inti, dipakai endpoint manual + kerja otomatis) ----------
  // Seluruh logika satu giliran kerja — gaji (tetap/bagi hasil/bahan
  // ADMIN), XP proporsional, bonus perusahaan, kelelahan — dipusatkan di
  // sini supaya shift manual (POST /api/jobs/shift) dan shift otomatis
  // (modul auto-work.js) memakai rumus yang SAMA PERSIS. Hasil yang
  // dikembalikan sama persis dengan yang dulu dikirim endpoint.
  async function performShift(userId) {
    // PENTING: parameternya USER id — loadCitizen(userId) memakai
    // `WHERE c.user_id = ?`. BUG LIO + Kenzz 28 Nov 2026 (hotfix v4.5.2):
    // dulu parameter ini bernama citizenId dan dipanggil dengan
    // req.citizen.id / c.id — selama citizens.id == users.id (kasus umum)
    // tidak terlihat, tapi begitu id keduanya bergeser (pendaftaran gagal
    // di tengah jalan, baris dihapus, dsb.) shift memuat WARGA YANG SALAH:
    // warga lain yang user_id-nya kebetulan sama dengan citizen id
    // pemanggil. Bila warga salah itu tidak bekerja → error "Kamu belum
    // punya pekerjaan" padahal pemanggil SUDAH bekerja (panel PEKERJAANMU
    // membaca lewat /api/me yang benar — buktinya screenshot Kenzz: panel
    // menampilkan KERJA - PT BESI JABAR Rp900.000.039/shift, tapi tombol
    // KERJAKAN SATU GILIRAN melempar error itu). Kerja otomatis kena
    // dampak yang sama (shift warga salah, energi + gaji warga salah).
    // Jangan pernah kirim citizen id ke sini.
    const c = await loadCitizen(userId);
    if (!c) throw Object.assign(new Error('Warga tidak ditemukan.'), { status: 404 });
    if (!c.job_id) throw Object.assign(new Error('Kamu belum punya pekerjaan. Lamar dulu di Kantor Ketenagakerjaan.'), { status: 400 });
    const job = await one('SELECT * FROM jobs WHERE id = ?', [c.job_id]);
    if (!job) throw Object.assign(new Error('Lowongan pekerjaanmu sudah tidak ada.'), { status: 400 });
    // Tarif pajak + pengali upah ADMIN yang berlaku (Tahap 5 — dari UU yang
    // disahkan, bukan hardcode). Gaji tetap dipotong tarif UU; lowongan
    // ADMIN dibayar bahan mentah × pengali UU (tanpa pajak). Tarif/pengali
    // mengikuti NEGARA pekerja (tanpa negara = pajak 0%, pengali ×1).
    const myCountry = await getMyCountry({ one }, c);
    // Event dunia minggu ini (Tahap 6): Panen Raya -> upah bahan ADMIN
    // +20%; Festival Rakyat -> XP shift +50%. Dibaca sekali di awal
    // handler supaya ketiga cabang gaji memakai event yang sama.
    // (Tahap 7) Hari dunia dibaca SEBELUM tarif pajak — Pasar Bergairah
    // (−1 poin) berlaku untuk pajak gaji juga, bukan hanya pajak pasar.
    // Sebelumnya taxRate dihitung tanpa `day`, jadi gaji tidak ikut diskon.
    const wday = (await getWorldDay());
    const taxRate = getIncomeTaxRate({ one }, myCountry, wday);
    const adminPayMult = getAdminPayMult({ one }, myCountry);
    const worldEvent = worldEventFor(wday);
    // SHIFT FLEKSIBEL (permintaan pemain LIO, 27 Nov 2026): giliran memakai
    // energi yang ADA sampai 100 — 50 energi pun bisa kerja. Hadiah
    // PROPORSIONAL dengan energi yang dipakai (fraksi = energi/100):
    // 50 energi → ~50% hadiah, 1 energi → ~1% (bukan penuh — itu exploit).
    // Pengurang energi atomik (dipakai ketiga jenis gaji): kunci baris warga,
    // potong energi yang dipakai hanya bila masih cukup (cek changes). Dua
    // shift paralel: yang kedua gagal dengan 400, energi tidak pernah negatif.
    async function spendEnergy(t) {
      const locked = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [c.id]);
      const energy = locked?.energy ?? 0;
      if (energy <= 0) throw Object.assign(new Error('Energi habis (0). Makan roti dulu.'), { status: 400 });
      const used = Math.min(energy, 100);
      const upd = await t.run('UPDATE citizens SET energy = energy - ?, energy_spent_today = energy_spent_today + ?, fatigue = fatigue + ?, shifts = shifts + 1 WHERE id = ? AND energy >= ?', [used, used, used, c.id, used]);
      if (!upd.changes) throw Object.assign(new Error(`Energi tidak cukup (${energy}). Makan roti dulu.`), { status: 400 });
      // (Tahap 7) Tulis misi 'energy' ke JSON dihapus — tulis itu mati:
      // progres energi dibaca dari energy_spent_today (sudah +used di
      // UPDATE di atas). Kolom JSON-nya sudah dihapus.
      return { used, fraction: used / 100, full: used === 100, fatigue: locked.fatigue, eco: locked.attr_eco };
    }
    // XP PROPORSIONAL (tiket #22 LIO, v3.1.0): tiap shift memberi XP
    // sebanding energi yang dipakai — 50 energi -> 10 XP, 1 energi ->
    // minimal 1 XP (tetap nambah, bukan 0). Jam ganda 16:00–20:00 WIB
    // (tiket #21): XP shift ×2. Tugas Kronik "Kerjakan satu shift penuh
    // (100 energi)"
    // TETAP hanya untuk shift PENUH (100 energi) — kalau shift 1 energi
    // ikut menyelesaikannya, itu exploit hadiah Kronik.
    async function rewardShift(spent) {
      let xpGained = xpGainForShiftEnergy(spent.used);
      // Event dunia (Tahap 6): Festival Rakyat -> XP shift +50% (menumpuk
      // dengan jam ganda ×2 bila bersamaan).
      const festivalXp = worldEvent.key === 'festival';
      if (festivalXp) xpGained = Math.round(xpGained * 1.5);
      // Boost level 1–9 (v7.0.13): addXp menggandakan bila level saat ini
      // < 10; pakai jumlah yang BENAR-BENAR diberikan untuk respons.
      const lowLevelXp = c.level < 10;
      const xpRes = await addXp(c, xpGained);
      xpGained = xpRes.granted;
      if (spent.full) await chronicleDone(c, 'shift');
      // Misi harian v6.0.0 (Squad D): tiap giliran kerja yang berhasil
      // (penuh atau sebagian) +1 progres misi 'shift'.
      await bumpMissionValue(null, c.id, 'shift');
      return { xpGained, doubleXp: isDoubleXpHour(), festivalXp, lowLevelXp };
    }
    // Akhiran catatan XP: jam ganda dan/atau festival (keduanya bisa aktif
    // bersamaan — jam ganda 16:00–20:00 WIB di minggu festival).
    const xpNoteSuffix = (xp) => `${xp.doubleXp ? ' 🌙 Jam ganda: XP ×2!' : ''}${xp.festivalXp ? ' 🎉 Festival Rakyat: XP ×1,5!' : ''}${xp.lowLevelXp ? ' ⚡ Level 1–9: XP ×2!' : ''}`;
    const shiftPrefix = (spent) => spent.full ? '' : `Shift ${spent.used} energi (${Math.round(spent.fraction * 100)}%): `;
    const bonusNote = (bonus) => {
      if (!bonus) return '';
      if (bonus.qty > 0) return ` Bonus perusahaan: +${bonus.qty}× ${bonus.product} untuk pemilik ${bonus.company}.`;
      if (bonus.shortage) return ` Bonus perusahaan tertunda (pemilik kehabisan ${bonus.need || 'bahan baku'}).`;
      return '';
    };
    // Bonus shift karyawan (v2.4.0): tiap shift di perusahaan milik warga
    // menambah produk perusahaan ke inventaris PEMILIK — 2,5× produksi
    // harian per shift penuh (v6.0.42: 1 energi = 0,5 barang), terakumulasi
    // dalam persepuluh unit (kolom companies.bonus_credit) supaya produk
    // bernilai pecahan (Drone 7,5/shift, Tambang T3 17,5/shift) tetap adil.
    // Atomik dengan shift: dipanggil di dalam tx yang sama.
    // Factory tingkat 1 butuh 2× Besi Mentah per unit (seperti produksi
    // harian); resep naik × tingkat perusahaan (v6.0.24). Bila
    // bahan kurang, bonus tertahan sebagai kredit + pemilik diberi tahu
    // sekali per 24 jam. Mengembalikan { company, product, qty } bila ada
    // unit yang masuk, { ..., qty: 0, shortage: true } bila tertahan bahan,
    // atau null bila tidak ada bonus (bukan perusahaan / belum genap 1 unit).
    // Konsumsi bahan baku produksi dari STOK PERUSAHAAN (v5.0.0 — dipakai
    // bonus shift pemilik DAN upah bagi hasil pekerja): tiap unit produk
    // menghabiskan perUnit bahan (PRODUCTION_INPUT, satu sumber kebenaran).
    // Mengembalikan unit yang benar-benar bisa dibuat (dibatasi stok);
    // 0 bila stok tidak cukup untuk 1 unit. Pabrik Sumber Daya (tanpa
    // input) selalu mengembalikan unit yang diminta — menambang langsung.
    // Melempar bila stok berubah di tengah jalan (balapan) — pemanggil
    // berjalan di dalam tx, jadi semuanya rollback aman.
    // v7.0.16: bahan 1 tingkat DI ATAS bisa menggantikan (1 unit T+1 =
    // 2 unit setingkat, T+2 = 4×, dst., komoditas sama) — sama seperti tick
    // harian (satu sumber kebenaran); konsumsi unit utuh, setingkat dulu.
    async function consumeProductionInputs(t, co, desiredUnits) {
      if (desiredUnits <= 0) return 0;
      // v6.0.24: resep SETINGKAT — jumlah per unit = dasar × tingkat.
      // v6.0.32: resep per PRODUK (Pabrik Minuman Energi = Gandum).
      // v7.0.50: tingkat di sini = tingkat PRODUKSI efektif (bisa di
      // bawah tingkat perusahaan bila pemilik memilih begitu).
      const ptier = companyProductionTierOf(co);
      const inputs = productionInputsForProduct(co.type, companyProduct(co), ptier);
      if (!inputs.length) return desiredUnits;
      let affordable = desiredUnits;
      const stocks = [];
      for (const input of inputs) {
        const inputRow = await t.one('SELECT id FROM commodities WHERE name = ?', [input.commodity]);
        const rows = inputRow ? await t.sql('SELECT * FROM company_stock WHERE company_id = ? AND commodity_id = ? AND tier >= ? ORDER BY tier', [co.id, inputRow.id, ptier]) : [];
        stocks.push({ input, rows, value: substitutableValue(rows, ptier) });
        affordable = Math.min(affordable, Math.floor(substitutableValue(rows, ptier) / input.perUnit));
      }
      if (affordable <= 0) return 0;
      for (const s of stocks) {
        const need = affordable * s.input.perUnit;
        if (need <= 0) continue;
        const { plan, covered } = planTierSubstitution(need, s.rows, ptier);
        if (!covered) throw Object.assign(new Error('Stok bahan perusahaan berubah di tengah shift — coba lagi.'), { status: 400 });
        for (const p of plan) {
          const row = s.rows.find((r) => Number(r.tier) === p.tier);
          if (!row) throw Object.assign(new Error('Stok bahan perusahaan berubah di tengah shift — coba lagi.'), { status: 400 });
          const took = await t.run('UPDATE company_stock SET qty = qty - ? WHERE id = ? AND qty >= ?', [p.units, row.id, p.units]);
          if (!took.changes) throw Object.assign(new Error('Stok bahan perusahaan berubah di tengah shift — coba lagi.'), { status: 400 });
        }
      }
      return affordable;
    }
    async function grantCompanyShiftBonus(t, job, spent, worker) {
      if (!job.company_id) return null;
      const co = await t.one(forUpdate('SELECT * FROM companies WHERE id = ?'), [job.company_id]);
      if (!co) return null;
      const product = companyProduct(co);
      // v6.0.24: bonus masuk sebagai barang SETINGKAT perusahaan.
      // v7.0.50: tingkat bonus = tingkat PRODUKSI efektif (mengikuti
      // pilihan pemilik, bukan selalu tingkat perusahaan).
      const ptier = companyProductionTierOf(co);
      const productLabel = tieredName(product, ptier);
      const com = product ? await t.one('SELECT * FROM commodities WHERE name = ?', [product]) : null;
      if (!com) return null;
      // v6.0.24: bonus memakai hasil harian SETINGKAT (bahan mentah
      // 20÷tingkat; barang jadi tetap).
      const daily = companyDailyOutput(co.type, ptier);
      if (daily <= 0) return null;
      // v6.0.42 (perintah pemilik 29 Nov 2026): 1 energi = 0,5 barang —
      // shift penuh = 2,5× hasil harian. `added` dihitung dalam PERSEPULUH
      // unit (×10): Tambang T1 = 20 × 2,5 × 10 = 500 persepuluh = 50 unit
      // per shift penuh (dulu 20 persepuluh = 2 unit — keluhan Vincent).
      const added = Math.round(daily * SHIFT_BONUS_DAILY_MULT * 10 * spent.fraction);
      const total = (co.bonus_credit || 0) + added;
      let units = Math.floor(total / 10);
      let credit = total - units * 10;
      // Tahap 6 — rantai produksi penuh: bonus shift memakai bahan baku
      // yang sama seperti produksi harian (PRODUCTION_INPUT di game.js —
      // satu sumber kebenaran). Tiap jenis input membatasi unit yang bisa
      // dibuat. (v4.6.0, saran LIO): bahan diambil dari STOK PERUSAHAAN
      // (company_stock — diisi pemilik lewat POST /api/companies/:id/stock),
      // BUKAN LAGI diam-diam dari inventaris pemilik. Bila stok habis,
      // bonus tertahan sebagai kredit + pemilik diberi tahu sekali per
      // 24 jam + SEMUA karyawan perusahaan itu ikut diberi tahu sekali
      // (supaya pekerja yang menekan tombol kerja tahu kenapa bonusnya
      // tertunda — pemberitahuan ke pekerja yang diminta tiket LIO).
      // v6.0.32: resep per PRODUK (Pabrik Minuman Energi = Gandum).
      const inputs = productionInputsForProduct(co.type, companyProduct(co), ptier);
      let shortage = false;
      let shortageNeed = '';
      if (units > 0 && inputs.length) {
        shortageNeed = inputs.map((i) => `${i.perUnit}× ${tieredName(i.commodity, ptier)}`).join(' + ');
        const made = await consumeProductionInputs(t, co, units);
        if (made <= 0) {
          units = 0; credit = total; shortage = true;
          const now = Date.now();
          if (!co.bonus_warned_at || now - co.bonus_warned_at > DAY_MS) {
            await t.run('UPDATE companies SET bonus_warned_at = ? WHERE id = ?', [now, co.id]);
            const stockTxt = [];
            for (const input of inputs) {
              const inputRow = await t.one('SELECT id FROM commodities WHERE name = ?', [input.commodity]);
              // v7.0.16: tampilkan stok semua tingkat (bahan tingkat atas
              // bisa menggantikan — 1× T+1 = 2× setingkat).
              const rows = inputRow ? await t.sql('SELECT qty, tier FROM company_stock WHERE company_id = ? AND commodity_id = ? AND tier >= ? ORDER BY tier', [co.id, inputRow.id, ptier]) : [];
              stockTxt.push(rows.length ? rows.map((s) => `${s.qty}× ${tieredName(input.commodity, s.tier)}`).join(' + ') : `0× ${tieredName(input.commodity, ptier)}`);
            }
            await notify(co.owner_id, 'EKONOMI', 'Bonus shift tertunda',
              `${co.name} tidak mendapat bonus shift: stok bahan habis (butuh ${shortageNeed} per unit ${productLabel}; stok sekarang ${stockTxt.join(', ')}). Isi stok dari halaman Industri → PERUSAHAANKU → ISI BAHAN.`, t);
            // Beri tahu semua karyawan perusahaan ini (sekali per 24 jam,
            // bersamaan dengan peringatan pemilik) — pekerja yang menekan
            // tombol kerja melihat kenapa bonus perusahaan tertunda.
            await t.run(`INSERT INTO notifications (citizen_id, category, title, content, created_at)
              SELECT c.id, 'EKONOMI', 'Perusahaan kehabisan bahan', ?, ? FROM citizens c JOIN jobs j ON j.id = c.job_id WHERE j.company_id = ?`,
              [`${co.name} kehabisan bahan (butuh ${shortageNeed} per unit ${productLabel}). Produksi & bonus shift berhenti sampai pemilik mengisi stok bahan.`, now, co.id]);
          }
        } else if (made < units) {
          units = made; credit = total - units * 10;
        }
      }
      await t.run('UPDATE companies SET bonus_credit = ?, bonus_given = bonus_given + ? WHERE id = ?', [credit, units, co.id]);
      if (units > 0) {
        await addItem(co.owner_id, com.id, ptier, units, t);
        await notify(co.owner_id, 'EKONOMI', 'Bonus shift karyawan',
          `${worker.username} menyelesaikan shift di ${co.name}: +${units}× ${productLabel} masuk inventarismu.`, t);
        return { company: co.name, product: productLabel, qty: units };
      }
      return shortage ? { company: co.name, product, qty: 0, shortage: true, need: shortageNeed } : null;
    }
    let goodsNote = '';
    if (job.salary_type === 'goods') {
      // Lowongan ADMIN: dibayar BAHAN MENTAH, bukan uang (tanpa pajak).
      // Jumlah dipengaruhi kelelahan seperti gaji (×0,75 / ×0,5) dan
      // pengali upah ADMIN dari UU yang berlaku (Tahap 5) — lalu dikali
      // fraksi energi, dibulatkan ke BAWAH (floor — sama seperti rumus
      // shift penuh lama dan effectiveQty yang tampil di /api/jobs; 1
      // energi bisa 0 unit).
      const com = await one('SELECT * FROM commodities WHERE name = ?', [job.resource]);
      if (!com) throw Object.assign(new Error('Bahan upah lowongan ini tidak dikenal.'), { status: 500 });
      const spent = await tx(async (t) => {
        const s = await spendEnergy(t);
        // Event dunia (Tahap 6): Panen Raya -> upah bahan ADMIN +20%.
        const panenMult = worldEvent.key === 'panen' ? 1.2 : 1;
        const qty = Math.floor((job.pay_qty || 0) * fatigueMult(s.fatigue) * adminPayMult * panenMult * s.fraction);
        if (qty > 0) await addItem(c.id, com.id, 1, qty, t);
        // v5.7.1 (Clueless): nilai setara Rupiah dari upah bahan dicatat
        // ke total_goods_usd (atomik dengan shift) — total_salary TIDAK
        // ikut naik karena shift ADMIN memang tidak membayar Rupiah.
        // Tanpa ini, profil pemain ADMIN murni menampilkan "Total gaji
        // Rp0" padahal ia sudah bekerja berkali-kali (kasus RudraSyailendra).
        const usdValue = Math.round(qty * com.ref_usd * 100) / 100;
        if (usdValue > 0) await t.run('UPDATE citizens SET total_goods_usd = total_goods_usd + ? WHERE id = ?', [usdValue, c.id]);
        // v7.0.1 (Dirjen Pajak): upah natura KENA pajak penghasilan senilai
        // Rupiah-nya — dipotong dari saldo Rupiah pekerja (tidak pernah
        // negatif, lihat applyIncomeTax), masuk kas negara.
        const tax = await applyIncomeTax(t, c, { usd: usdValue }, `Pajak penghasilan upah ${job.resource}`);
        return { ...s, qty, usdValue, taxUsd: tax.usdTax };
      });
      const usdValue = spent.usdValue;
      const note = `${shiftPrefix(spent)}Dibayar ${spent.qty}× ${job.resource} (setara ~${fmtRp(usdValue)}).${spent.taxUsd ? ` Pajak ${fmtRp(spent.taxUsd)} masuk kas negara.` : ''}`;
      const xp = await rewardShift(spent);
      return { ok: true, gross: usdValue, net: 0, tax: spent.taxUsd || 0, goods: `${spent.qty}× ${job.resource}`, goodsQty: spent.qty, goodsName: job.resource, note: note + xpNoteSuffix(xp), xpGained: xp.xpGained, doubleXp: xp.doubleXp, festivalXp: xp.festivalXp, lowLevelXp: xp.lowLevelXp, energyUsed: spent.used, energyPct: Math.round(spent.fraction * 100), companyShortage: false };
    }
    if (job.salary_type === 'state') {
      // Lowongan NEGARA (v7.0.1): Polisi / Agen KPK / Petugas Pajak.
      // Gaji dibayar NEGARA (sistem) — seperti upah ADMIN yang dicetak
      // sistem — bukan pemilik perusahaan (company_id NULL, jadi cabang
      // 'fixed' yang menuntut perusahaan tidak berlaku). Pajak penghasilan
      // dipotong dari gaji kotor dan masuk kas negara pekerja (bila
      // bernegara — tanpa negara pajaknya 0% seperti semula).
      const spent = await tx(async (t) => {
        const s = await spendEnergy(t);
        const { gross, net } = shiftSalary(job.salary, s.eco, s.fatigue, taxRate);
        const scaledGross = Math.round(gross * s.fraction * 100) / 100;
        const scaledNet = Math.round(net * s.fraction * 100) / 100;
        const scaledTax = Math.round(scaledGross * taxRate * 100) / 100;
        if (scaledTax > 0) await recordTreasury(t, 'usd', scaledTax, `Pajak penghasilan shift ${c.username} (penegak hukum)`, myCountry?.id, 'pajak_gaji');
        // v7.0.46: gaji negara (acuan USD) dikreditkan sebagai unit lokal
        // di kurs domisili; total_salary tetap acuan USD (angka audit).
        const stateCur = await homeCurrencyFor(t, c);
        const netLocal = usdToLocal(scaledNet, stateCur.rate);
        await t.run('UPDATE citizens SET usd = usd + ?, total_salary = total_salary + ? WHERE id = ?', [netLocal, scaledNet, c.id]);
        return { ...s, gross: scaledGross, net: scaledNet, tax: scaledTax, netLocal, netCode: stateCur.code };
      });
      const xp = await rewardShift(spent);
      return { ok: true, gross: spent.gross, net: spent.net, tax: spent.tax, goods: '', goodsQty: 0, goodsName: '', note: `${shiftPrefix(spent)}Gaji negara ${fmtLocalMoney(spent.netLocal ?? spent.net, spent.netCode)} (pajak ${fmtRp(spent.tax)} masuk kas negara).` + xpNoteSuffix(xp), companyBonus: null, companyShortage: false, xpGained: xp.xpGained, doubleXp: xp.doubleXp, festivalXp: xp.festivalXp, lowLevelXp: xp.lowLevelXp, energyUsed: spent.used, energyPct: Math.round(spent.fraction * 100) };
    }
    if (job.salary_type === 'share') {
      // Bagi hasil (v5.0.0): 80–98% nilai gaji dibayar dalam bentuk barang
      // (produk perusahaan). DULU barangnya dicetak dari ketiadaan; kini
      // DUA jangkar nyata: (1) unit dibatasi + menghabiskan STOK BAHAN
      // perusahaan (seperti bonus shift — produksi butuh input); (2) nilai
      // unit (× harga acuan) DIPOTONG dari USD pemilik — bila pemilik tidak
      // mampu bayar, shift GAGAL (tidak ada barang yang dicetak). Pemilik
      // yang bekerja di perusahaannya sendiri tidak dipotong (net nol),
      // tapi barangnya tetap diproduksi dari stok.
      const pct = 80 + Math.min(18, Math.floor(job.share_pct || 90) - 80);
      const company = job.company_id ? await one('SELECT * FROM companies WHERE id = ?', [job.company_id]) : null;
      if (!company) throw Object.assign(new Error('Perusahaan tempatmu bekerja sudah tidak ada.'), { status: 400 });
      // v6.0.24: bagi hasil dibayar PRODUK perusahaan (companyProduct) —
      // dulu `company.resource || 'Gandum Mentah'` sehingga pekerja
      // Industri Ringan/Berat dibayar Gandum Mentah (bukan produk
      // perusahaannya) — nilai totalnya sama, tapi barangnya salah.
      // Bagi hasil kini SETINGKAT perusahaan + harga acuan bertingkat.
      // v7.0.50: tingkat bagi hasil = tingkat PRODUKSI efektif.
      const resource = companyProduct(company);
      const ptier = companyProductionTierOf(company);
      const resourceLabel = tieredName(resource, ptier);
      const com = await one('SELECT * FROM commodities WHERE name = ?', [resource]);
      if (!com) throw Object.assign(new Error('Produk perusahaan ini tidak dikenal.'), { status: 500 });
      const refUsd = tieredRef(com.ref_usd, ptier);
      const spent = await tx(async (t) => {
        const s = await spendEnergy(t);
        const gross = shiftSalary(job.salary, s.eco, s.fatigue, taxRate).gross * s.fraction;
        const desired = Math.max(0, Math.floor((gross * pct / 100) / refUsd));
        const co = await t.one(forUpdate('SELECT * FROM companies WHERE id = ?'), [company.id]);
        // v6.0.32: resep per PRODUK (Pabrik Minuman Energi = Gandum).
        const inputs = productionInputsForProduct(co.type, companyProduct(co), ptier);
        const units = await consumeProductionInputs(t, co, desired);
        if (desired > 0 && units <= 0 && inputs.length) {
          throw Object.assign(new Error(`${co.name} kehabisan bahan (butuh ${inputs.map((i) => `${i.perUnit}× ${tieredName(i.commodity, ptier)}`).join(' + ')} per unit ${resourceLabel}). Pemilik harus mengisi stok bahan dulu.`), { status: 400 });
        }
        const cost = Math.round(units * refUsd * 100) / 100;
        if (cost > 0 && co.owner_id !== c.id) {
          // v7.0.46: pemilik membayar nilai acuan USD dalam unit lokalnya.
          const ownerRow = await t.one('SELECT home_region_id, usd FROM citizens WHERE id = ?', [co.owner_id]);
          const ownerCur = await homeCurrencyFor(t, ownerRow);
          const costLocal = usdToLocal(cost, ownerCur.rate);
          const pay = await t.run('UPDATE citizens SET usd = usd - ? WHERE id = ? AND usd >= ?', [costLocal, co.owner_id, costLocal]);
          if (!pay.changes) {
            const ownerUsd = Number(ownerRow?.usd ?? 0);
            throw Object.assign(new Error(`Pemilik ${co.name} tidak mampu membayar bagi hasilmu (${fmtLocalMoney(costLocal, ownerCur.code)}; uang pemilik sekarang ${fmtLocalMoney(ownerUsd, ownerCur.code)}). Shift dibatalkan — barang tidak dicetak.`), { status: 400 });
          }
        }
        if (units > 0) await addItem(c.id, com.id, ptier, units, t);
        // v5.7.1 (Clueless): seperti shift ADMIN, bagi hasil dibayar BARANG
        // — nilainya dicatat ke total_goods_usd, bukan total_salary.
        const goodsUsd = Math.round(units * refUsd * 100) / 100;
        if (goodsUsd > 0) await t.run('UPDATE citizens SET total_goods_usd = total_goods_usd + ? WHERE id = ?', [goodsUsd, c.id]);
        // v7.0.1 (Dirjen Pajak): bagi hasil dibayar BARANG — pajaknya
        // senilai Rupiah barang itu, dipotong dari saldo Rupiah pekerja
        // (tidak pernah negatif), masuk kas negara.
        const tax = await applyIncomeTax(t, c, { usd: goodsUsd }, `Pajak penghasilan bagi hasil (${co.name})`);
        const bonus = await grantCompanyShiftBonus(t, job, s, c);
        return { ...s, gross, units, cost, bonus, ownJob: co.owner_id === c.id, taxUsd: tax.usdTax };
      });
      goodsNote = `${shiftPrefix(spent)}Dibayar ${spent.units}× ${resourceLabel} (bagi hasil ${pct}%).${spent.ownJob ? ' Kerja di perusahaan sendiri — nilai barang tidak dipotong.' : ' Nilai barang dibayar dari uang pemilik perusahaan.'}${spent.taxUsd ? ` Pajak ${fmtRp(spent.taxUsd)} masuk kas negara.` : ''}${bonusNote(spent.bonus)}`;
      const xp = await rewardShift(spent);
      return { ok: true, gross: spent.gross, net: 0, tax: spent.taxUsd || 0, goods: `${spent.units}× ${resourceLabel}`, goodsQty: spent.units, goodsName: resourceLabel, note: goodsNote + xpNoteSuffix(xp), companyBonus: spent.bonus || null, companyShortage: !!(spent.bonus && spent.bonus.shortage), xpGained: xp.xpGained, doubleXp: xp.doubleXp, festivalXp: xp.festivalXp, lowLevelXp: xp.lowLevelXp, energyUsed: spent.used, energyPct: Math.round(spent.fraction * 100) };
    }
    const spent = await tx(async (t) => {
      const s = await spendEnergy(t);
      const { gross, net } = shiftSalary(job.salary, s.eco, s.fatigue, taxRate);
      const scaledGross = Math.round(gross * s.fraction * 100) / 100;
      let scaledNet = Math.round(net * s.fraction * 100) / 100;
      let scaledTax = Math.round(scaledGross * taxRate * 100) / 100;
      // Gaji perusahaan (v5.0.0, perintah pemilik 28 Nov 2026): DIBAYAR
      // PEMILIK, bukan dicetak sistem. Potong GROSS dari USD pemilik
      // (atomik: hanya bila saldo cukup); pekerja terima NET; pajak
      // penghasilan masuk kas negara pekerja (bila bernegara — tanpa
      // negara pajaknya 0% seperti semula). Lowongan 'fixed' SELALU milik
      // perusahaan (lihat pembuatan lowongan) — bila company_id hilang,
      // gagal keras daripada diam-diam mencetak gaji.
      if (!job.company_id) throw Object.assign(new Error('Lowongan tetap ini tidak punya perusahaan — hubungi admin.'), { status: 500 });
      const co = await t.one(forUpdate('SELECT * FROM companies WHERE id = ?'), [job.company_id]);
      if (!co) throw Object.assign(new Error('Perusahaan tempatmu bekerja sudah tidak ada.'), { status: 400 });
      let ownJob = false;
      let netLocal = 0, netCode = null; // v7.0.46: NET dalam unit lokal pekerja (untuk catatan shift).
      if (co.owner_id === c.id) {
        // Pemilik bekerja di perusahaannya sendiri: tidak ada transfer
        // (net nol) — tapi bonus material + XP tetap jalan.
        ownJob = true;
        scaledNet = 0;
        scaledTax = 0;
      } else {
        // v7.0.46: pemilik membayar GROSS (acuan USD) dalam unit lokalnya;
        // pekerja menerima NET dalam unit lokalnya; pajak (acuan USD)
        // masuk kas negara; total_salary tetap acuan USD (angka audit).
        const ownerRow = await t.one('SELECT home_region_id, usd FROM citizens WHERE id = ?', [co.owner_id]);
        const ownerCur = await homeCurrencyFor(t, ownerRow);
        const grossLocal = usdToLocal(scaledGross, ownerCur.rate);
        const pay = await t.run('UPDATE citizens SET usd = usd - ? WHERE id = ? AND usd >= ?', [grossLocal, co.owner_id, grossLocal]);
        if (!pay.changes) {
          const ownerUsd = Number(ownerRow?.usd ?? 0);
          throw Object.assign(new Error(`Pemilik ${co.name} tidak mampu membayar gajimu (${fmtLocalMoney(grossLocal, ownerCur.code)}; uang pemilik sekarang ${fmtLocalMoney(ownerUsd, ownerCur.code)}). Shift dibatalkan — gaji tidak dicetak.`), { status: 400 });
        }
        if (scaledTax > 0) await recordTreasury(t, 'usd', scaledTax, `Pajak penghasilan shift ${c.username} (${co.name})`, myCountry?.id, 'pajak_gaji');
        const workerCur = await homeCurrencyFor(t, c);
        netLocal = usdToLocal(scaledNet, workerCur.rate);
        netCode = workerCur.code;
        await t.run('UPDATE citizens SET usd = usd + ?, total_salary = total_salary + ? WHERE id = ?', [netLocal, scaledNet, c.id]);
      }
      const bonus = await grantCompanyShiftBonus(t, job, s, c);
      return { ...s, gross: scaledGross, net: scaledNet, tax: scaledTax, bonus, ownJob, netLocal, netCode };
    });
    const xp = await rewardShift(spent);
    const baseNote = `${spent.full ? '' : `Shift ${spent.used} energi (${Math.round(spent.fraction * 100)}%).`}${spent.ownJob ? ' Kerja di perusahaan sendiri — gaji tidak ditransfer.' : ` Gaji dibayar dari uang pemilik perusahaan (${fmtLocalMoney(spent.netLocal ?? spent.net, spent.netCode)}).`}${bonusNote(spent.bonus)}`.trim();
    return { ok: true, gross: spent.gross, net: spent.net, tax: spent.tax, goods: '', goodsQty: 0, goodsName: '', note: (baseNote + xpNoteSuffix(xp)).trim(), companyBonus: spent.bonus || null, companyShortage: !!(spent.bonus && spent.bonus.shortage), xpGained: xp.xpGained, doubleXp: xp.doubleXp, festivalXp: xp.festivalXp, lowLevelXp: xp.lowLevelXp, energyUsed: spent.used, energyPct: Math.round(spent.fraction * 100) };
  }

  // Kerja otomatis memakai performShift yang sama — daftarkan di sini
  // (registerCore berjalan sekali saat aplikasi dibuat).
  shiftRunner.performShift = performShift;

  // Minum Minuman Energi otomatis untuk Mode Brutal (v6.0.32): dipanggil
  // runner auto-work SEBELUM performShift, bila mode=brutal dan energi
  // < 100. Minum dari tier TERENDAH dulu (T1 → T5; tier tidak mengubah
  // efek, +1 energi per kaleng), secukupnya untuk mencapai energi 100
  // (tidak melebihi cap) — dalam SATU tx terkunci (FOR UPDATE) supaya
  // tidak balapan dengan shift manual. TIDAK PERNAH membeli: hanya stok
  // inventaris pemain; stok 0 → drank 0 (runner memberi tahu sekali).
  // Mengembalikan { drank, energy, have } (have = sisa kaleng).
  async function autoDrinkEnergy(citizenId, isPremium) {
    const drink = await one('SELECT id FROM commodities WHERE name = ?', [ENERGY_DRINK_NAME]);
    if (!drink) return { drank: 0, energy: 0, have: 0 };
    return tx(async (t) => {
      const locked = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [citizenId]);
      if (!locked) return { drank: 0, energy: 0, have: 0 };
      const buildings = await convoyBuildings(locked.id, t);
      const cap = energyCapFor(locked.level, !!isPremium, buildings.has('health'));
      const need = Math.min(AUTO_WORK_MIN_ENERGY, cap) - locked.energy;
      const stocks = await t.sql('SELECT * FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND qty > 0 ORDER BY tier ASC', [locked.id, drink.id]);
      const have = stocks.reduce((s, r) => s + (r.qty || 0), 0);
      if (need <= 0 || have <= 0) return { drank: 0, energy: locked.energy, have };
      let left = Math.min(need, have);
      const drank = left;
      for (const s of stocks) {
        if (left <= 0) break;
        const take = Math.min(left, s.qty);
        const ok = await takeItem(locked.id, drink.id, s.tier, take, t);
        if (!ok) throw Object.assign(new Error('Tidak ada Minuman Energi di inventaris.'), { status: 400 });
        left -= take;
      }
      const energy = locked.energy + drank * ENERGY_DRINK_ENERGY;
      // Minum otomatis Brutal juga mencatat last_drink_at — jeda 2 menit
      // ikut berlaku untuk minum manual sesudahnya (runner sendiri jalan
      // 1× per 5 menit, jadi jeda ini praktis tidak mengikatnya).
      await t.run('UPDATE citizens SET energy = ?, last_drink_at = ?, auto_work_drinks = auto_work_drinks + ? WHERE id = ?', [energy, Date.now(), drank, locked.id]);
      return { drank, energy, have: have - drank };
    });
  }
  shiftRunner.autoDrink = autoDrinkEnergy;

  // Endpoint manual — KERJA SATU GILIRAN PAKAI SEMUA ENERGI (v4.6.0, saran
  // LIO): satu tekan menjalankan shift berturut-turut sampai energi habis
  // (140 energi → shift 100 + shift 40 dalam satu aksi), bukan 100 dulu
  // lalu pencet ulang. Tiap shift memakai performShift yang sama persis
  // (gaji/XP/kelelahan/bonus proporsional) — hasil digabung. Berhenti
  // lebih awal bila shift gagal (mis. pekerjaan hilang): hasil parsial
  // tetap dikembalikan; bila shift PERTAMA gagal, error dilempar seperti
  // dulu (400). Kerja otomatis TIDAK berubah — runner memanggil
  // performShift langsung (satu shift per jalan).
  // energyPct mengikuti arti LAMA (fraksi satu shift penuh 100 energi,
  // dirata-rata per shift) supaya klien/tes lama tidak berubah arti:
  // 50 energi 1 shift → 50; 140 energi 2 shift → 70.
  app.post('/api/jobs/shift', authRequired, citizenRequired, requireNotJailed, r(async (req, res) => {
    const results = [];
    let stoppedBy = '';
    for (let i = 0; i < SHIFT_MAX_PER_CALL; i++) {
      const energyNow = (await one('SELECT energy FROM citizens WHERE id = ?', [req.citizen.id]))?.energy ?? 0;
      if (energyNow <= 0) break;
      try {
        results.push(await performShift(req.userId));
      } catch (e) {
        if (results.length === 0) throw e;
        stoppedBy = e.message || 'Shift berikutnya gagal.';
        break;
      }
    }
    if (results.length === 0) {
      return res.status(400).json({ error: 'Energi habis (0). Makan roti dulu.' });
    }
    // Conversion tracking Google Ads (v5.3.0): tandai shift pertama warga
    // — UPDATE bersyarat (first_shift_done = 0) + cek changes membuat dua
    // request paralel hanya satu yang mendapat firstShift = true. Klien
    // memakai ini untuk fire event 'mulai_bermain' tepat sekali.
    const firstUpd = await run('UPDATE citizens SET first_shift_done = 1 WHERE id = ? AND first_shift_done = 0', [req.citizen.id]);
    const firstShift = firstUpd.changes > 0;
    const total = (f) => results.reduce((s, r) => s + (Number(r[f]) || 0), 0);
    const energyUsed = total('energyUsed');
    const goodsQty = results.reduce((s, r) => s + (Number(r.goodsQty) || 0), 0);
    const goodsName = results.find((r) => r.goodsName)?.goodsName || '';
    const first = results[0];
    const note = results.length > 1
      ? `${results.length} shift selesai (semua energi dipakai). ${results.map((r) => r.note).filter(Boolean).join(' ')}`
      : first.note;
    res.json({
      ok: true,
      shifts: results.length,
      firstShift,
      energyUsed,
      energyPct: Math.round(energyUsed / (100 * results.length) * 100),
      gross: total('gross'), net: total('net'), tax: total('tax'),
      goods: goodsQty > 0 && goodsName ? `${goodsQty}× ${goodsName}` : (first.goods || ''),
      goodsQty, goodsName,
      note: (note + (stoppedBy ? ` Berhenti: ${stoppedBy}` : '')).trim(),
      companyBonus: results.map((r) => r.companyBonus).find((b) => b) || null,
      companyShortage: results.some((r) => r.companyShortage),
      xpGained: total('xpGained'),
      doubleXp: results.some((r) => r.doubleXp),
      festivalXp: results.some((r) => r.festivalXp),
      lowLevelXp: results.some((r) => r.lowLevelXp),
    });
  }));

  // ---------- KERJA OTOMATIS 24 JAM (Premium, v4.5.0) ----------
  // Toggle di panel PEKERJAANMU. Nyalakan: Premium + punya pekerjaan;
  // aktif 24 jam sejak aktivasi, shift jalan otomatis di server (modul
  // auto-work.js). Matikan: berhenti segera. Berhenti otomatis juga bila
  // Premium habis / keluar-pindah pekerjaan / 24 jam habis (diurus runner).
  // v6.0.32 — MODE: { mode: 'normal' | 'brutal' } (default 'normal').
  // Normal = perilaku lama. Brutal = runner otomatis meminum Minuman
  // Energi dari inventaris saat energi < 100 supaya shift penuh tetap
  // jalan (TIDAK PERNAH membeli otomatis). Ganti mode saat AKTIF hanya
  // mengubah kolom mode — jendela 24 jam + hitungan shift TIDAK direset.
  app.post('/api/jobs/auto-work', authRequired, citizenRequired, r(async (req, res) => {
    const { on, mode } = req.body || {};
    const newMode = mode === 'brutal' ? 'brutal' : 'normal';
    const c = req.citizen;
    if (on) {
      if ((c.premium_until || 0) <= Date.now()) return res.status(403).json({ error: 'Kerja otomatis khusus Premium.' });
      if (!c.job_id) return res.status(400).json({ error: 'Kamu belum punya pekerjaan. Lamar dulu di Kantor Ketenagakerjaan.' });
      const job = await one('SELECT id FROM jobs WHERE id = ?', [c.job_id]);
      if (!job) return res.status(400).json({ error: 'Lowongan pekerjaanmu sudah tidak ada.' });
      const now = Date.now();
      // Sudah aktif: ganti mode saja (jendela + shift + penghitung kaleng
      // tetap — aktivasi baru hanya saat menyalakan dari keadaan mati).
      if ((c.auto_work_until || 0) > now) {
        await run('UPDATE citizens SET auto_work_mode = ? WHERE id = ?', [newMode, c.id]);
        res.json({ ok: true, autoWork: { active: true, until: c.auto_work_until, shifts: c.auto_work_shifts || 0, paused: !!(c.auto_work_paused), lastAt: c.auto_work_last_at || 0, mode: newMode, drinks: c.auto_work_drinks || 0 } });
        return;
      }
      const until = now + AUTO_WORK_DURATION_MS;
      await run('UPDATE citizens SET auto_work_until = ?, auto_work_started_at = ?, auto_work_shifts = 0, auto_work_paused = 0, auto_work_last_at = 0, auto_work_mode = ?, auto_work_drinks = 0, auto_work_brutal_empty = 0 WHERE id = ?', [until, now, newMode, c.id]);
      await notify(c.id, 'SISTEM', 'Kerja otomatis aktif', newMode === 'brutal'
        ? 'Mode 🔥 Brutal aktif: shift berjalan otomatis di server selama 24 jam, walau aplikasi ditutup. Runner meminum Minuman Energi dari inventarismu saat energi kurang dari 100 — tidak pernah membeli otomatis. Berhenti otomatis bila Premium habis, kamu pindah/keluar pekerjaan, atau waktunya habis.'
        : 'Shift berjalan otomatis di server selama 24 jam, walau aplikasi ditutup. Berhenti otomatis bila Premium habis, kamu pindah/keluar pekerjaan, atau waktunya habis.');
      res.json({ ok: true, autoWork: { active: true, until, shifts: 0, paused: false, lastAt: 0, mode: newMode, drinks: 0 } });
    } else {
      await run('UPDATE citizens SET auto_work_until = 0, auto_work_started_at = 0, auto_work_paused = 0 WHERE id = ?', [c.id]);
      res.json({ ok: true, autoWork: { active: false, until: 0, shifts: c.auto_work_shifts || 0, paused: false, lastAt: c.auto_work_last_at || 0, mode: c.auto_work_mode || 'normal', drinks: c.auto_work_drinks || 0 } });
    }
  }));

  // ---------- PERUSAHAAN ----------
  app.get('/api/companies', authRequired, citizenRequired, r(async (req, res) => {
    const rows = await sql(
      `SELECT co.*, u.username AS owner_name, r.name AS region_name,
        (SELECT COUNT(*) FROM citizens WHERE job_id IN (SELECT id FROM jobs WHERE company_id = co.id)) AS employees,
        (SELECT COUNT(*) FROM jobs WHERE company_id = co.id AND seats_taken < seats) AS open_jobs
       FROM companies co JOIN users u ON u.id = (SELECT user_id FROM citizens WHERE id = co.owner_id)
       JOIN regions r ON r.id = co.region_id ORDER BY co.created_at DESC`,
      []);
    // Bonus shift (v2.4.0): teks imbalan per shift penuh + total unit yang
    // sudah masuk inventaris pemilik dari shift karyawan.
    // Tahap 6: input_text = bahan baku yang dibutuhkan per unit (rantai
    // produksi penuh — tampil di kartu perusahaan + form pendirian).
    // v4.6.0: stock = isi stok bahan perusahaan (company_stock) per
    // perusahaan, supaya pemilik & pekerja melihat bahan yang tersedia;
    // myJobs = lowongan milik warga (untuk edit upah).
    // v6.0.24: stok BERTINGKAT (commodity + tier); tiap perusahaan
    // mengirim level + upgrade_cost (biaya naik 1 tingkat, null bila
    // sudah maks) + product (nama produk + tingkatnya).
    const stockRows = await sql(
      `SELECT cs.company_id, c.name AS commodity, cs.tier, cs.qty FROM company_stock cs
       JOIN commodities c ON c.id = cs.commodity_id WHERE cs.qty > 0 ORDER BY c.name, cs.tier`, []);
    const stockByCompany = {};
    for (const s of stockRows) (stockByCompany[s.company_id] ||= []).push({ commodity: s.commodity, tier: Number(s.tier) || 1, qty: Number(s.qty) });
    const myJobs = await sql(
      `SELECT j.id, j.company_id, j.title, j.salary, j.salary_type, j.seats, j.seats_taken,
        (SELECT COUNT(*) FROM citizens WHERE job_id = j.id) AS workers
       FROM jobs j JOIN companies co ON co.id = j.company_id WHERE co.owner_id = ? ORDER BY j.created_at ASC`,
      [req.citizen.id]);
    const withBonus = rows.map((x) => {
      const level = companyLevelOf(x);
      // v7.0.50: tampilan produksi (bonus, resep, produk) memakai
      // tingkat PRODUKSI efektif — bukan selalu tingkat perusahaan.
      const ptier = companyProductionTierOf(x);
      return {
        ...x, level,
        production_tier: x.production_tier ?? null,
        production_tier_effective: ptier,
        bonus_text: shiftBonusText(x), bonus_given: x.bonus_given || 0,
        input_text: productionInputText(x.type, ptier, companyProduct(x)),
        inputs: productionInputsForProduct(x.type, companyProduct(x), ptier).map((i) => i.commodity),
        product: companyProduct(x), product_tier: ptier,
        product_label: tieredName(companyProduct(x), ptier),
        upgrade_cost: level >= COMPANY_MAX_LEVEL ? null : companyUpgradeCost(x.type, level + 1),
        upgrade_materials: level >= COMPANY_MAX_LEVEL ? null : companyBuildMaterials(1),
        stock: stockByCompany[x.id] || [], jobs: myJobs.filter((j) => j.company_id === x.id),
      };
    });
    const mine = withBonus.filter((x) => x.owner_id === req.citizen.id);
    // v7.0.56 (fix #85 — halaman perusahaan lambat + upah dikira tidak
    // ke-update): foto besar perusahaan adalah data URL ≤500 KB. Sebelum
    // ini SELECT co.* mengirimnya untuk SEMUA perusahaan — dan dobel,
    // karena objek yang sama muncul di `companies` DAN `mine` — sehingga
    // payload membengkak sampai MB-an (terukur lokal: 5 perusahaan
    // berfoto = ~5,4 MB, 583 ms di localhost; di HP lambat unduhan itu
    // melewati timeout API 10 detik + 2 retry → halaman tidak pernah
    // termuat, dan sesudah SIMPAN UPAH pun halaman tidak me-render ulang
    // sehingga gaji tampak "tidak ke update" padahal PATCH-nya berhasil).
    // Daftar SEMUA PERUSAHAAN hanya memakai photo_sm, jadi foto besar
    // dihapus dari daftar; kartu PERUSAHAANKU (data.mine) tetap membawa
    // fotonya sendiri.
    const companiesOut = withBonus.map((x) => ({ ...x, photo: null }));
    res.json({ companies: companiesOut, mine, build_materials: COMPANY_BUILD_MATERIALS, build_material_per_level: COMPANY_BUILD_MATERIAL_PER_LEVEL, types: COMPANY_TYPES.map((t) => ({ ...t, founding_costs: [1, 2, 3, 4, 5].map((n) => companyFoundingCost(t.type, n)), input_text: productionInputText(t.type), factory_products: t.type === 'factory' ? FACTORY_PRODUCTS : undefined })), resources: RESOURCE_PRODUCTS });
  }));

  app.post('/api/companies', authRequired, citizenRequired, r(async (req, res) => {
    const { type, name, about, resource, level } = req.body || {};
    const def = COMPANY_TYPES.find((x) => x.type === type);
    if (!def) return res.status(400).json({ error: 'Jenis perusahaan tidak dikenal.' });
    // v6.0.31: pilih tingkat awal 1–5 saat pendirian (default 1 bila
    // tidak diisi). Harga = biaya pendirian + 50×(tingkat−1) emas
    // (koreksi pemilik 29 Nov 2026 10:55 WIB — bukan lagi ×(1+2+…+L));
    // sama dengan dirikan T1 lalu upgrade bertahap (tanpa exploit);
    // harga dihitung server, jangan percaya angka dari client.
    const startLevel = level === undefined || level === '' ? 1 : Number(level);
    if (!Number.isInteger(startLevel) || startLevel < 1 || startLevel > COMPANY_MAX_LEVEL) return res.status(400).json({ error: `Tingkat awal perusahaan harus 1–${COMPANY_MAX_LEVEL}.` });
    const cost = companyFoundingCost(type, startLevel);
    // v6.0.31: mendirikan perusahaan butuh bahan konstruksi dari
    // inventaris (tingkat 1): 10× tiap bahan per tingkat yang dipilih
    // (T1 = 10, T5 = 50 tiap bahan). Dipotong atomik bersama emas di
    // dalam tx yang sama — bila stok kurang, emas TIDAK ikut terpotong.
    const buildMats = companyBuildMaterials(startLevel);
    const buildComs = [];
    for (const m of buildMats) {
      const com = await one('SELECT * FROM commodities WHERE name = ?', [m.name]);
      if (!com) return res.status(500).json({ error: `Bahan konstruksi tidak dikenal: ${m.name}.` });
      buildComs.push({ ...m, id: com.id });
    }
    const c = req.citizen;
    if (type === 'resource' && !RESOURCE_PRODUCTS.includes(resource)) return res.status(400).json({ error: 'Pilih bahan mentah yang diproduksi.' });
    // v6.0.24: Pabrik memilih produk — 'Bahan Bangunan' (default),
    // 'Senjata', atau 'Minuman Energi' (v6.0.32 — resep Gandum Mentah).
    // Produk disimpan di kolom resource; companyProduct membacanya.
    let product = '';
    if (type === 'resource') product = resource;
    else if (type === 'factory') {
      if (resource !== undefined && resource !== '' && !FACTORY_PRODUCTS.includes(resource)) return res.status(400).json({ error: 'Produk Pabrik: Bahan Bangunan, Senjata, Minuman Energi, Kapal, Elektronik, atau Pakaian.' });
      product = resource || 'Bahan Bangunan';
    }
    const companyId = await tx(async (t) => {
      const locked = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [c.id]);
      if (locked.gold < cost) throw Object.assign(new Error(`Mendirikan ${def.name} tingkat ${startLevel} butuh ${cost} emas (kamu punya ${Math.floor(locked.gold)}).`), { status: 400 });
      for (const m of buildComs) {
        const ok = await takeItem(c.id, m.id, 1, m.qty, t);
        if (!ok) throw Object.assign(new Error(`Bahan kurang: butuh ${m.qty}× ${m.name} (tingkat 1) di inventaris untuk mendirikan tingkat ${startLevel}.`), { status: 400 });
      }
      const res2 = await t.run(
        `INSERT INTO companies (owner_id, name, about, type, region_id, resource, level, created_at) VALUES (?,?,?,?,?,?,?,?) RETURNING id`,
        [c.id, (name || `${def.name} ${c.username}`).slice(0, 60), (about || '').slice(0, 200), type, c.region_id, product, startLevel, Date.now()]);
      const upd = await t.run('UPDATE citizens SET gold = gold - ? WHERE id = ? AND gold >= ?', [cost, c.id, cost]);
      if (!upd.changes) throw Object.assign(new Error(`Mendirikan ${def.name} tingkat ${startLevel} butuh ${cost} emas.`), { status: 400 });
      // Lowongan default perusahaan baru (1 kursi, gaji 40 USD).
      // Urutan nilai HARUS cocok dengan kolom: seats_taken=0, region_id
      // = wilayah pemilik (pernah tertukar: seats_taken terisi region_id
      // warga sehingga CHECK seats_taken<=seats gagal bila region > 1 —
      // tersembunyi selama semua pendiri lahir di region 1).
      await t.run(`INSERT INTO jobs (company_id, is_admin, title, salary, salary_type, level_min, tier, seats, seats_taken, region_id, description, created_at)
        VALUES (?,0,?,?,?,1,1,1,0,?,?,?) RETURNING id`,
        [res2.id, `Pekerja ${def.name}`, 40, 'fixed', c.region_id, 'Lowongan dari perusahaan milik warga.', Date.now()]);
      return res2.id;
    });
    await chronicleDone(c, 'company');
    res.json({ ok: true, companyId, level: startLevel, cost, materials: buildMats });
  }));

  // Isi stok bahan perusahaan (v4.6.0, saran LIO): HANYA pemilik.
  // Memindahkan bahan dari inventaris pemilik ke stok perusahaan —
  // produksi harian + bonus shift mengambil dari stok ini, BUKAN LAGI
  // diam-diam dari inventaris. commodity HARUS salah satu bahan baku
  // jenis perusahaan ini (Pabrik Sumber Daya tidak butuh bahan → 400).
  // qty bilangan bulat > 0 dan tidak melebihi stok inventaris pemilik.
  app.post('/api/companies/:id/stock', authRequired, citizenRequired, r(async (req, res) => {
    const co = await one('SELECT * FROM companies WHERE id = ?', [req.params.id]);
    if (!co) return res.status(404).json({ error: 'Perusahaan tidak ditemukan.' });
    if (co.owner_id !== req.citizen.id) return res.status(403).json({ error: 'Hanya pemilik yang bisa mengisi stok perusahaan ini.' });
    // v6.0.32: resep per PRODUK (Pabrik Minuman Energi = Gandum).
    // v7.0.50: resep dinilai pada tingkat PRODUKSI efektif (komoditas
    // yang dibutuhkan sama di semua tingkat — hanya jumlah + tingkat
    // bahannya yang berubah).
    const inputs = productionInputsForProduct(co.type, companyProduct(co), companyProductionTierOf(co));
    if (!inputs.length) return res.status(400).json({ error: `${co.name} tidak butuh bahan baku (menambang langsung dari wilayah).` });
    const { commodity, qty, tier } = req.body || {};
    const input = inputs.find((i) => i.commodity === commodity);
    if (!input) return res.status(400).json({ error: `Bahan yang dibutuhkan: ${inputs.map((i) => i.commodity).join(', ')}.` });
    const n = Number(qty);
    if (!Number.isInteger(n) || n <= 0) return res.status(400).json({ error: 'Jumlah harus bilangan bulat lebih dari 0.' });
    // v6.0.24: stok BERTINGKAT — tingkat bahan yang diisi (1–5); produksi
    // hanya memakai stok setingkat perusahaan.
    const tierNum = Math.max(1, Math.min(5, Number(tier) || 1));
    const com = await one('SELECT * FROM commodities WHERE name = ?', [commodity]);
    if (!com) return res.status(400).json({ error: 'Bahan tidak dikenal.' });
    const stock = await tx(async (t) => {
      const ok = await takeItem(req.citizen.id, com.id, tierNum, n, t);
      if (!ok) throw Object.assign(new Error(`Kamu tidak punya ${n}× ${tieredName(commodity, tierNum)} di inventaris.`), { status: 400 });
      const row = await t.one('SELECT * FROM company_stock WHERE company_id = ? AND commodity_id = ? AND tier = ?', [co.id, com.id, tierNum]);
      if (row) await t.run('UPDATE company_stock SET qty = qty + ? WHERE id = ?', [n, row.id]);
      else await t.run('INSERT INTO company_stock (company_id, commodity_id, qty, tier) VALUES (?,?,?,?) RETURNING id', [co.id, com.id, n, tierNum]);
      return await t.sql('SELECT c.name AS commodity, cs.tier, cs.qty FROM company_stock cs JOIN commodities c ON c.id = cs.commodity_id WHERE cs.company_id = ? AND cs.qty > 0 ORDER BY c.name, cs.tier', [co.id]);
    });
    res.json({ ok: true, stock: stock.map((s) => ({ commodity: s.commodity, tier: Number(s.tier) || 1, qty: Number(s.qty) })) });
  }));

  // Naik tingkat perusahaan (v6.0.24; biaya DIUBAH v6.0.31, koreksi
  // pemilik 29 Nov 2026 10:55 WIB): HANYA pemilik. Biaya naik satu
  // tingkat = 50 emas FLAT (bukan lagi biaya pendirian × tingkat tujuan)
  // + 10× Besi Mentah + 10× Kayu + 10× Batu Bara + 10× Bahan Bangunan
  // (tingkat 1; Bahan Bangunan masuk sejak v7.0.81) dari
  // inventaris; emas + bahan dipotong atomik; maks tingkat 5.
  app.post('/api/companies/:id/upgrade', authRequired, citizenRequired, r(async (req, res) => {
    const co = await one('SELECT * FROM companies WHERE id = ?', [req.params.id]);
    if (!co) return res.status(404).json({ error: 'Perusahaan tidak ditemukan.' });
    if (co.owner_id !== req.citizen.id) return res.status(403).json({ error: 'Hanya pemilik yang bisa menaikkan tingkat perusahaan ini.' });
    const level = companyLevelOf(co);
    if (level >= COMPANY_MAX_LEVEL) return res.status(400).json({ error: `Tingkat perusahaan sudah maksimal (${COMPANY_MAX_LEVEL}).` });
    const cost = companyUpgradeCost(co.type, level + 1);
    const upMats = companyBuildMaterials(1);
    const upComs = [];
    for (const m of upMats) {
      const com = await one('SELECT * FROM commodities WHERE name = ?', [m.name]);
      if (!com) return res.status(500).json({ error: `Bahan konstruksi tidak dikenal: ${m.name}.` });
      upComs.push({ ...m, id: com.id });
    }
    const updated = await tx(async (t) => {
      const locked = await t.one(forUpdate('SELECT * FROM companies WHERE id = ?'), [co.id]);
      if (companyLevelOf(locked) >= COMPANY_MAX_LEVEL) throw Object.assign(new Error(`Tingkat perusahaan sudah maksimal (${COMPANY_MAX_LEVEL}).`), { status: 400 });
      for (const m of upComs) {
        const ok = await takeItem(req.citizen.id, m.id, 1, m.qty, t);
        if (!ok) throw Object.assign(new Error(`Bahan kurang: butuh ${m.qty}× ${m.name} (tingkat 1) di inventaris untuk naik ke tingkat ${level + 1}.`), { status: 400 });
      }
      const paid = await t.run('UPDATE citizens SET gold = gold - ? WHERE id = ? AND gold >= ?', [cost, req.citizen.id, cost]);
      if (!paid.changes) throw Object.assign(new Error(`Naik ke tingkat ${level + 1} butuh ${cost} emas.`), { status: 400 });
      await t.run('UPDATE companies SET level = ? WHERE id = ?', [level + 1, co.id]);
      return await t.one('SELECT * FROM companies WHERE id = ?', [co.id]);
    });
    const newLevel = companyLevelOf(updated);
    res.json({
      ok: true, level: newLevel, cost, materials: upMats,
      product: companyProduct(updated), product_label: tieredName(companyProduct(updated), newLevel),
      next_cost: newLevel >= COMPANY_MAX_LEVEL ? null : companyUpgradeCost(updated.type, newLevel + 1),
    });
  }));

  // Pilih tingkat produksi perusahaan (v7.0.50, perintah pemilik 1 Des
  // 2026 17:14 WIB — "perusahaan yang udah naik tingkat bisa pilih mau
  // produksi T berapa"): HANYA pemilik. Perusahaan tingkat L boleh
  // produksi di tingkat 1..L (atau null/kosong = ikuti tingkat
  // perusahaan — perilaku lama, termasuk ikut naik saat upgrade). Ganti
  // GRATIS, berlaku mulai tick harian berikutnya (produksi hari ini yang
  // sudah jalan tidak diulang). Validasi server: tier harus bilangan
  // bulat 1..tingkat perusahaan — tier di atas tingkat ditolak (400).
  app.post('/api/companies/:id/production-tier', authRequired, citizenRequired, r(async (req, res) => {
    const co = await one('SELECT * FROM companies WHERE id = ?', [req.params.id]);
    if (!co) return res.status(404).json({ error: 'Perusahaan tidak ditemukan.' });
    if (co.owner_id !== req.citizen.id) return res.status(403).json({ error: 'Hanya pemilik yang bisa mengubah tingkat produksi perusahaan ini.' });
    const level = companyLevelOf(co);
    const { tier } = req.body || {};
    let ptier = null;
    if (tier !== null && tier !== undefined && tier !== '') {
      const n = Number(tier);
      if (!Number.isInteger(n) || n < 1 || n > COMPANY_MAX_LEVEL) return res.status(400).json({ error: `Tingkat produksi harus 1–${COMPANY_MAX_LEVEL} (atau kosong = ikuti tingkat perusahaan).` });
      if (n > level) return res.status(400).json({ error: `Tingkat produksi maksimal T${level} — sama dengan tingkat perusahaan ini.` });
      ptier = n;
    }
    await run('UPDATE companies SET production_tier = ? WHERE id = ?', [ptier, co.id]);
    const updated = await one('SELECT * FROM companies WHERE id = ?', [co.id]);
    const effective = companyProductionTierOf(updated);
    res.json({
      ok: true, production_tier: updated.production_tier ?? null, production_tier_effective: effective,
      product: companyProduct(updated), product_label: tieredName(companyProduct(updated), effective),
      input_text: productionInputText(updated.type, effective, companyProduct(updated)),
    });
  }));

  // Edit upah lowongan perusahaan (v4.6.0, saran LIO; rework v5.0.0):
  // HANYA pemilik perusahaan pemilik lowongan. Lowongan ADMIN (is_admin=1)
  // bukan milik warga — tidak bisa diubah. Yang bisa diubah: salary (gaji
  // per shift — v7.0.46 klien mengirim UNIT LOKAL pemilik, disimpan sebagai
  // acuan USD supaya shiftSalary tetap bekerja; klien menampilkan Rupiah).
  // ATURAN BARU (perintah pemilik 28 Nov 2026 11:35 WIB): TIDAK ADA batas
  // tetap (cap 1000 USD DIHAPUS) — gaji maksimal = uang (lokal) yang
  // SEDANG dipegang pemilik; lebih dari itu → 400.
  app.patch('/api/jobs/:id', authRequired, citizenRequired, r(async (req, res) => {
    const job = await one('SELECT * FROM jobs WHERE id = ?', [req.params.id]);
    if (!job) return res.status(404).json({ error: 'Lowongan tidak ditemukan.' });
    if (job.is_admin) return res.status(403).json({ error: 'Upah lowongan ADMIN tidak bisa diubah.' });
    if (!job.company_id) return res.status(403).json({ error: 'Lowongan ini bukan milik perusahaan.' });
    const co = await one('SELECT * FROM companies WHERE id = ?', [job.company_id]);
    if (!co || co.owner_id !== req.citizen.id) return res.status(403).json({ error: 'Hanya pemilik perusahaan yang bisa mengubah upah ini.' });
    const salaryLocal = Number((req.body || {}).salary);
    if (!Number.isFinite(salaryLocal) || salaryLocal <= 0) {
      return res.status(400).json({ error: 'Upah harus angka lebih dari 0.' });
    }
    const owner = await one('SELECT home_region_id, usd FROM citizens WHERE id = ?', [co.owner_id]);
    const ownerCur = await homeCurrencyFor({ one }, owner);
    const balance = owner?.usd ?? 0;
    if (salaryLocal > balance) {
      return res.status(400).json({ error: `Upah maksimal ${fmtLocalMoney(balance, ownerCur.code)} — sesuai uang yang sedang kamu pegang.` });
    }
    const salary = localToUsd(salaryLocal, ownerCur.rate);
    // v5.0.1: edit upah tidak boleh menciptakan duplikat — bila upah baru
    // membuat lowongan ini identik dengan lowongan lain yang masih terbuka
    // di perusahaan yang sama, tolak (halaman Pekerjaan menggabungkan
    // lowongan identik, jadi duplikat hanya membingungkan).
    const dup = await one(
      `SELECT id FROM jobs WHERE company_id = ? AND is_admin = 0 AND id != ? AND title = ? AND salary = ?
       AND salary_type = ? AND region_id = ? AND level_min = ? AND tier = ? AND seats_taken < seats`,
      [job.company_id, job.id, job.title, salary, job.salary_type, job.region_id, job.level_min, job.tier]);
    if (dup) return res.status(400).json({ error: 'Upah ini membuat lowongan sama dengan lowongan lain yang sudah terbuka di perusahaan ini.' });
    await run('UPDATE jobs SET salary = ? WHERE id = ?', [salary, job.id]);
    const updated = await one('SELECT * FROM jobs WHERE id = ?', [job.id]);
    res.json({ ok: true, job: updated });
  }));

  app.post('/api/companies/:id/job', authRequired, citizenRequired, r(async (req, res) => {
    const co = await one('SELECT * FROM companies WHERE id = ?', [req.params.id]);
    if (!co) return res.status(404).json({ error: 'Perusahaan tidak ditemukan.' });
    if (co.owner_id !== req.citizen.id) return res.status(403).json({ error: 'Hanya pemilik yang bisa membuka lowongan.' });
    const { title, salary, salary_type, seats } = req.body || {};
    // v7.0.46: klien mengirim gaji dalam UNIT LOKAL pemilik; disimpan
    // sebagai acuan USD (localToUsd); cap = saldo lokal pemilik.
    const salaryLocal = Number(salary);
    if (!title || !Number.isFinite(salaryLocal) || salaryLocal <= 0) return res.status(400).json({ error: 'Judul dan gaji wajib diisi (gaji harus angka lebih dari 0).' });
    const cleanTitle = title.slice(0, 80);
    const cleanType = salary_type === 'share' ? 'share' : 'fixed';
    // ATURAN BARU (v5.0.0): gaji maksimal = uang yang SEDANG dipegang
    // pemilik (tanpa batas tetap — dulu endpoint ini TIDAK ADA batas atas,
    // sehingga lowongan bergaji ~5,46e21 lolos dan meracuni NILAI TERBAIK).
    // v5.0.1 (laporan Vincent): lowongan DUPLIKAT dilarang — lowongan
    // identik yang masih terbuka di perusahaan yang sama ditolak, supaya
    // halaman Pekerjaan tidak lagi dipenuhi kartu-kartu kembar. Cek +
    // insert dalam satu tx dengan kunci baris perusahaan, jadi dua request
    // bersamaan tidak bisa sama-sama lolos.
    const jobId = await tx(async (t) => {
      await t.one(forUpdate('SELECT * FROM companies WHERE id = ?'), [co.id]);
      const owner = await t.one('SELECT home_region_id, usd FROM citizens WHERE id = ?', [co.owner_id]);
      const ownerCur = await homeCurrencyFor(t, owner);
      const balance = owner?.usd ?? 0;
      if (salaryLocal > balance) {
        throw Object.assign(new Error(`Gaji maksimal ${fmtLocalMoney(balance, ownerCur.code)} — sesuai uang yang sedang kamu pegang.`), { status: 400 });
      }
      const salaryUsd = localToUsd(salaryLocal, ownerCur.rate);
      const dup = await t.one(
        `SELECT id FROM jobs WHERE company_id = ? AND is_admin = 0 AND title = ? AND salary = ?
         AND salary_type = ? AND region_id = ? AND level_min = 1 AND tier = 1 AND seats_taken < seats`,
        [co.id, cleanTitle, salaryUsd, cleanType, co.region_id]);
      if (dup) throw Object.assign(new Error('Lowongan yang sama sudah terbuka di perusahaan ini.'), { status: 400 });
      const j = await t.run(`INSERT INTO jobs (company_id, is_admin, title, salary, salary_type, level_min, tier, seats, seats_taken, region_id, description, created_at)
        VALUES (?,0,?,?,?,1,1,?,0,?,?,?) RETURNING id`,
        [co.id, cleanTitle, salaryUsd, cleanType, Math.max(1, Math.min(20, Number(seats) || 1)), co.region_id, '', Date.now()]);
      return j.id;
    });
    res.json({ ok: true, jobId });
  }));

  // Edit perusahaan (v2.4.0, saran LIO): HANYA pemilik. Yang bisa diubah:
  // nama (1–60 karakter), tentang (maks 200 karakter), dan resource
  // (bahan mentah yang diproduksi — hanya untuk tipe resource, harus salah
  // satu dari RESOURCE_PRODUCTS). Jenis, wilayah, dan pemilik tidak bisa
  // diubah (biaya pendirian sudah dibayar per jenis).
  app.patch('/api/companies/:id', authRequired, citizenRequired, r(async (req, res) => {
    const co = await one('SELECT * FROM companies WHERE id = ?', [req.params.id]);
    if (!co) return res.status(404).json({ error: 'Perusahaan tidak ditemukan.' });
    if (co.owner_id !== req.citizen.id) return res.status(403).json({ error: 'Hanya pemilik yang bisa mengubah perusahaan ini.' });
    const { name, about, resource } = req.body || {};
    const updates = [];
    const values = [];
    if (name !== undefined) {
      const n = String(name).trim();
      if (!n) return res.status(400).json({ error: 'Nama perusahaan tidak boleh kosong.' });
      updates.push('name = ?'); values.push(n.slice(0, 60));
    }
    if (about !== undefined) { updates.push('about = ?'); values.push(String(about).slice(0, 200)); }
    if (resource !== undefined && co.type === 'resource') {
      if (!RESOURCE_PRODUCTS.includes(resource)) return res.status(400).json({ error: 'Pilih bahan mentah yang diproduksi.' });
      updates.push('resource = ?'); values.push(resource);
    }
    // v6.0.24: Pabrik bisa ganti produk (Bahan Bangunan ↔ Senjata).
    // v6.0.32: + Minuman Energi (resep Gandum Mentah).
    // Stok lama TIDAK dikonversi — produksi berikutnya memakai produk baru.
    if (resource !== undefined && co.type === 'factory') {
      if (!FACTORY_PRODUCTS.includes(resource)) return res.status(400).json({ error: 'Produk Pabrik: Bahan Bangunan, Senjata, Minuman Energi, Kapal, Elektronik, atau Pakaian.' });
      updates.push('resource = ?'); values.push(resource);
    }
    if (!updates.length) return res.status(400).json({ error: 'Tidak ada perubahan.' });
    values.push(co.id);
    await run(`UPDATE companies SET ${updates.join(', ')} WHERE id = ?`, values);
    const updated = await one('SELECT * FROM companies WHERE id = ?', [co.id]);
    res.json({ ok: true, company: { ...updated, bonus_text: shiftBonusText(updated), bonus_given: updated.bonus_given || 0 } });
  }));

  // Foto perusahaan (v2.4.0): HANYA pemilik. Batas yang sama seperti foto
  // profil/sampul artikel (500 KB, thumbnail 50 KB); data URL divalidasi
  // magic bytes JPEG/PNG/WebP lewat parseImageDataUrl (SVG ditolak).
  app.post('/api/companies/:id/photo', authRequired, citizenRequired, r(async (req, res) => {
    const co = await one('SELECT * FROM companies WHERE id = ?', [req.params.id]);
    if (!co) return res.status(404).json({ error: 'Perusahaan tidak ditemukan.' });
    if (co.owner_id !== req.citizen.id) return res.status(403).json({ error: 'Hanya pemilik yang bisa memasang foto perusahaan ini.' });
    const { photo, photo_sm } = req.body || {};
    if (!photo) return res.status(400).json({ error: 'Foto perusahaan wajib diisi.' });
    if (isHeicDataUrl(photo)) return res.status(400).json({ error: HEIC_ERROR_MESSAGE });
    const parsed = parseImageDataUrl(photo, COMPANY_PHOTO_MAX_BYTES);
    if (!parsed) return res.status(400).json({ error: 'Foto harus gambar JPEG/PNG/WebP yang valid dan ukurannya maksimal 500 KB.' });
    let photoSmUrl = null;
    if (photo_sm) {
      const parsedSm = parseImageDataUrl(photo_sm, COMPANY_PHOTO_SM_MAX_BYTES);
      if (!parsedSm) return res.status(400).json({ error: 'Thumbnail foto tidak valid (maksimal 50 KB).' });
      photoSmUrl = parsedSm.dataUrl;
    }
    await run('UPDATE companies SET photo = ?, photo_sm = ? WHERE id = ?', [parsed.dataUrl, photoSmUrl, co.id]);
    res.json({ ok: true });
  }));

  // Hapus perusahaan (v7.0.4, saran LIO — "hapus perusahaan", dibalas
  // DIBACA 29 Nov, disetujui bos 30 Nov): HANYA pemilik. Sebelum ini TIDAK
  // ADA cara menutup perusahaan sama sekali (jawaban CS "close + dirikan
  // baru" tidak bisa dilakukan — tidak ada tombol/endpoin tutup).
  // Atomik dalam satu tx: (1) stok bahan perusahaan DIKEMBALIKAN ke
  // inventaris pemilik (bahan itu milik pemilik — diisi dari inventarisnya
  // lewat ISI BAHAN); (2) karyawan (citizens.job_id -> lowongan perusahaan
  // ini) dilepas bersih — job_id = NULL + kerja otomatis dimatikan — dan
  // diberi notifikasi SISTEM; (3) lowongan + stok dihapus; (4) perusahaan
  // dihapus. Biaya pendirian TIDAK dikembalikan. Setelah dihapus, pemilik
  // bebas mendirikan perusahaan baru seperti biasa.
  app.post('/api/companies/:id/delete', authRequired, citizenRequired, r(async (req, res) => {
    const co = await one('SELECT * FROM companies WHERE id = ?', [req.params.id]);
    if (!co) return res.status(404).json({ error: 'Perusahaan tidak ditemukan.' });
    if (co.owner_id !== req.citizen.id) return res.status(403).json({ error: 'Hanya pemilik yang bisa menghapus perusahaan ini.' });
    const result = await tx(async (t) => {
      const locked = await t.one(forUpdate('SELECT * FROM companies WHERE id = ?'), [co.id]);
      if (!locked) throw Object.assign(new Error('Perusahaan tidak ditemukan.'), { status: 404 });
      // (0) Saham publik (v7.0.26): perusahaan yang sudah go public WAJIB
      // membeli kembali saham publiknya seharga IPO dari saldo pemilik —
      // bila saldo tidak cukup, hapus GAGAL (400 dari refundAndCloseListing).
      const shareRefund = await refundAndCloseListing(t, co.id, co.owner_id);
      // (1) Kembalikan stok bahan ke inventaris pemilik.
      const stock = await t.sql('SELECT * FROM company_stock WHERE company_id = ? AND qty > 0', [co.id]);
      const returned = [];
      for (const s of stock) {
        await addItem(co.owner_id, s.commodity_id, Number(s.tier) || 1, Number(s.qty), t);
        const com = await t.one('SELECT name FROM commodities WHERE id = ?', [s.commodity_id]);
        returned.push({ commodity: com?.name || '?', tier: Number(s.tier) || 1, qty: Number(s.qty) });
      }
      // (2) Lepas karyawan bersih-bersih + beri tahu mereka (kecuali pemilik
      // sendiri — dia yang menghapus, dia dapat respons sukses).
      const employees = await t.sql('SELECT DISTINCT c.id FROM citizens c JOIN jobs j ON j.id = c.job_id WHERE j.company_id = ?', [co.id]);
      for (const e of employees) {
        await t.run('UPDATE citizens SET job_id = NULL, auto_work_until = 0, auto_work_started_at = 0, auto_work_paused = 0 WHERE id = ?', [e.id]);
        if (e.id !== co.owner_id) await notify(e.id, 'SISTEM', 'Perusahaan tempatmu bekerja ditutup', `Pemilik menutup perusahaan "${co.name}". Kamu tidak lagi bekerja di sana — lamar pekerjaan lain di Kantor Ketenagakerjaan.`, t);
      }
      // (3) Hapus lowongan + stok, (4) hapus perusahaan. Urutan penting:
      // job_id karyawan sudah NULL dulu, jadi tidak ada yang menggantung.
      await t.run('DELETE FROM jobs WHERE company_id = ?', [co.id]);
      await t.run('DELETE FROM company_stock WHERE company_id = ?', [co.id]);
      await t.run('DELETE FROM companies WHERE id = ?', [co.id]);
      return { employees: employees.length, returned, shareRefund };
    });
    res.json({ ok: true, deleted: co.name, employees: result.employees, returnedStock: result.returned, refundedSharesLocal: result.shareRefund?.refundedLocal || 0, refundedSharesUsd: result.shareRefund?.refunded || 0 });
  }));

  // ---------- PASAR ----------
  app.get('/api/market', authRequired, citizenRequired, r(async (req, res) => {
    const scope = req.query.scope === 'global' ? 'global' : 'local';
    const coms = await sql('SELECT * FROM commodities ORDER BY name');
    const since = Date.now() - DAY_MS;
    const stats = await one(
      `SELECT COUNT(*) AS offers FROM market_offers WHERE scope = ?`,
      [scope]);
    const txStats = await one(
      `SELECT COUNT(*) AS tx, COALESCE(SUM(qty),0) AS units, COALESCE(SUM(total),0) AS turnover FROM market_tx WHERE scope = ? AND created_at > ?`,
      [scope, since]);
    const best = await sql(
      `SELECT commodity_id, MIN(price) AS best, COUNT(*) AS n FROM market_offers WHERE scope = ? GROUP BY commodity_id`,
      [scope]);
    const bestMap = Object.fromEntries(best.map((b) => [b.commodity_id, b]));
    // Penawaran termurah dulu (100 teratas) + tag organisasi penjual bila
    // ia anggota organisasi (untuk tampilan kartu penawaran gaya Parlamentum)
    // + reputasi dagang penjual (Tahap 6: tier dari transaksi selesai).
    const offers = await sql(
      `SELECT o.*, u.username AS seller, c.name AS commodity_name, og.tag AS seller_org, sc.trades_completed AS seller_trades,
        hr.currency_code AS seller_currency_code, hr.exchange_rate AS seller_exchange_rate FROM market_offers o
       JOIN citizens sc ON sc.id = o.seller_id JOIN users u ON u.id = sc.user_id
       JOIN commodities c ON c.id = o.commodity_id
       LEFT JOIN regions hr ON hr.id = sc.home_region_id
       LEFT JOIN org_members om ON om.citizen_id = o.seller_id
       LEFT JOIN organizations og ON og.id = om.org_id
       WHERE o.scope = ? ORDER BY o.price ASC LIMIT 100`,
      [scope]);
    const mine = await sql(
      `SELECT o.*, c.name AS commodity_name, hr.currency_code AS seller_currency_code, hr.exchange_rate AS seller_exchange_rate FROM market_offers o JOIN commodities c ON c.id = o.commodity_id
       JOIN citizens sc ON sc.id = o.seller_id LEFT JOIN regions hr ON hr.id = sc.home_region_id
       WHERE o.seller_id = ? AND o.scope = ? ORDER BY o.created_at DESC`,
      [req.citizen.id, scope]);
    const recentTx = await sql(
      `SELECT t.*, c.name AS commodity_name FROM market_tx t JOIN commodities c ON c.id = t.commodity_id
       WHERE t.scope = ? ORDER BY t.created_at DESC LIMIT 20`,
      [scope]);
    // Order beli terbuka (Tahap 4): yang bisa dipenuhi penjual + milik sendiri.
    const buyOrders = await sql(
      `SELECT o.*, u.username AS buyer, c.name AS commodity_name FROM market_buy_orders o
       JOIN citizens sc ON sc.id = o.buyer_id JOIN users u ON u.id = sc.user_id
       JOIN commodities c ON c.id = o.commodity_id
       WHERE o.scope = ? AND o.qty_filled < o.qty ORDER BY o.price DESC LIMIT 100`,
      [scope]);
    const myBuyOrders = await sql(
      `SELECT o.*, c.name AS commodity_name FROM market_buy_orders o JOIN commodities c ON c.id = o.commodity_id
       WHERE o.buyer_id = ? AND o.scope = ? ORDER BY o.created_at DESC`,
      [req.citizen.id, scope]);
    const wday = await getWorldDay();
    res.json({
      scope, commodities: coms.map((c) => ({ ...c, best: bestMap[c.id]?.best ?? null, offers: bestMap[c.id]?.n ?? 0 })),
      stats: { offers: Number(stats.offers), tx: Number(txStats.tx), units: Number(txStats.units), turnover: Number(txStats.turnover) },
      // Reputasi dagang penjual (Tahap 6): tier dari transaksi selesai.
      offers: offers.map((o) => ({ ...o, seller_reputation: tradeReputation(o.seller_trades || 0).label })),
      mine, recentTx, buyOrders, myBuyOrders,
      // Tarif pajak penghasilan yang berlaku untuk PEMANGGIL (Tahap 5 —
      // dari UU negaranya, bukan hardcode 2%). Tanpa negara = 0%.
      // Nilai efektif dalam persen (mis. Liberalisme: 2% − 1 = 1%).
      // Event dunia (Tahap 6): Pasar Bergairah -> −1 poin.
      taxRate: Math.round(getIncomeTaxRate({ one }, await getMyCountry({ one }, req.citizen), wday) * 100 * 100) / 100,
    });
  }));

  // Grafik harga per komoditas (Tahap 4): agregasi harian dari market_tx —
  // data nyata antar pemain, bukan harga acuan. Rata-rata tertimbang volume.
  app.get('/api/market/prices', authRequired, citizenRequired, r(async (req, res) => {
    const scope = req.query.scope === 'global' ? 'global' : 'local';
    const commodityId = Number(req.query.commodity_id) || 0;
    const days = Math.max(1, Math.min(30, Number(req.query.days) || 14));
    if (!commodityId) return res.status(400).json({ error: 'commodity_id wajib diisi.' });
    const since = Date.now() - days * 86400000;
    const rows = await sql(
      'SELECT price_each, qty, created_at FROM market_tx WHERE scope = ? AND commodity_id = ? AND created_at > ? ORDER BY created_at ASC LIMIT 5000',
      [scope, commodityId, since]);
    const byDay = new Map();
    for (const r of rows) {
      const d = new Date(r.created_at).toISOString().slice(0, 10);
      const b = byDay.get(d) || { date: d, tx: 0, volume: 0, sum: 0, min: Infinity, max: -Infinity };
      b.tx += 1; b.volume += r.qty; b.sum += r.price_each * r.qty;
      b.min = Math.min(b.min, r.price_each); b.max = Math.max(b.max, r.price_each);
      byDay.set(d, b);
    }
    res.json({
      scope, commodity_id: commodityId,
      days: [...byDay.values()].map((b) => ({
        date: b.date, tx: b.tx, volume: b.volume,
        avg: round2(b.sum / b.volume), min: b.min, max: b.max,
      })),
    });
  }));

  app.post('/api/market/buy', authRequired, citizenRequired, requireNotJailed, requireCredit(CREDIT_MIN_FOR.market, 'bertransaksi di pasar'), r(async (req, res) => {
    const { offer_id, qty } = req.body || {};
    const q = Math.max(1, Math.floor(Number(qty) || 1));
    // Atomik: kunci baris penawaran + kedua warga (urut id menaik agar tidak
    // deadlock) + UPDATE bersyarat + cek changes. Dua pembeli paralel pada
    // penawaran yang sama: hanya satu yang berhasil.
    const result = await tx(async (t) => {
      const offer = await t.one(forUpdate('SELECT * FROM market_offers WHERE id = ?'), [offer_id]);
      if (!offer) throw Object.assign(new Error('Penawaran tidak ditemukan.'), { status: 404 });
      if (offer.qty < q) throw Object.assign(new Error('Jumlah penawaran tidak mencukupi.'), { status: 400 });
      const buyerId = req.citizen.id;
      const sellerId = offer.seller_id;
      if (buyerId === sellerId) throw Object.assign(new Error('Tidak bisa membeli penawaran sendiri.'), { status: 400 });
      const [firstId, secondId] = buyerId < sellerId ? [buyerId, sellerId] : [sellerId, buyerId];
      const firstRow = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [firstId]);
      const secondRow = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [secondId]);
      const buyer = buyerId === firstId ? firstRow : secondRow;
      const seller = sellerId === firstId ? firstRow : secondRow;
      const currency = offer.scope === 'global' ? 'gold' : 'usd';
      const sellerCountry = await getMyCountry(t, seller);
      const buyerCountry = await getMyCountry(t, buyer);
      // (Tahap 7) Pajak impor = tarif NEGARA PEMBELI (getImportTaxRate) —
      // sebelumnya selalu konstanta IMPORT_TAX 2% meski negaranya menetapkan
      // tarif lain di kolom tax_import (data mati). Tanpa negara = 2%.
      const importRate = offer.scope === 'global' ? getImportTaxRate(t, buyerCountry) : 0;
      const unitPrice = offer.price * (1 + importRate);
      const total = unitPrice * q;
      // Tarif pajak penghasilan yang berlaku (Tahap 5 — dari UU yang
      // disahkan). Tarif PENJUAL yang berlaku (pajak dipotong dari hasil
      // jualnya). Perjanjian dagang aktif antara organisasi pembeli &
      // penjual memotong pajak setengah.
      // Event dunia (Tahap 6): Pasar Bergairah -> pajak −1 poin.
      const wday = await getWorldDay(t);
      let taxRate = getIncomeTaxRate(t, sellerCountry, wday);
      const pactDiscount = await hasTradePact(t, buyerId, sellerId);
      if (pactDiscount) taxRate *= TRADE_PACT_TAX_MULT;
      const sellerReceives = offer.price * q * (1 - taxRate);
      // v7.0.46: pembeli membayar dalam unit lokalnya, penjual menerima
      // dalam unit lokalnya (kurs masing-masing); respons + market_tx
      // tetap acuan USD.
      const amounts = await marketLocalAmounts(t, currency, buyer, seller, total, sellerReceives);
      const pay = await t.run(`UPDATE citizens SET ${currency} = ${currency} - ? WHERE id = ? AND ${currency} >= ?`, [amounts.pay, buyer.id, amounts.pay]);
      if (!pay.changes) throw Object.assign(new Error(`Saldo ${currency === 'gold' ? 'emas' : amounts.buyerCode} tidak cukup.`), { status: 400 });
      await t.run(`UPDATE citizens SET ${currency} = ${currency} + ? WHERE id = ?`, [amounts.receive, seller.id]);
      // Tahap 4 (BUG-8): pajak masuk kas negara, bukan menguap.
      // Lokal (USD): pajak dari harga jual -> kas negara PENJUAL.
      // Global (emas): pajak penjual -> kas negara penjual; pajak impor
      // (tarif negara pembeli) yang dibayar pembeli -> kas negara PEMBELI.
      // Tanpa negara di salah satu sisi, bagian itu tidak masuk kas mana pun.
      // Tahap 6: wilayah penjual yang dikuasai pemberontak -> pajak penjual
      // mengalir ke panglima perang (paySellerTax), bukan ke kas negara.
      const gross = offer.price * q;
      if (offer.scope === 'global') {
        await paySellerTax(t, 'gold', gross * taxRate,
          `Pajak penjualan ${q} unit (global)`, seller, sellerCountry);
        await recordTreasury(t, 'gold', gross * importRate,
          `Pajak impor ${q} unit (global)`, buyerCountry?.id || null);
      } else {
        await paySellerTax(t, 'usd', gross * taxRate,
          `Pajak penjualan ${q} unit (lokal)`, seller, sellerCountry);
      }
      if (offer.qty === q) {
        const del = await t.run('DELETE FROM market_offers WHERE id = ? AND qty >= ?', [offer.id, q]);
        if (!del.changes) throw Object.assign(new Error('Jumlah penawaran tidak mencukupi.'), { status: 400 });
      } else {
        const upd = await t.run('UPDATE market_offers SET qty = qty - ? WHERE id = ? AND qty >= ?', [q, offer.id, q]);
        if (!upd.changes) throw Object.assign(new Error('Jumlah penawaran tidak mencukupi.'), { status: 400 });
      }
      await addItem(buyer.id, offer.commodity_id, offer.tier, q, t);
      await t.run('INSERT INTO market_tx (buyer_id, seller_id, scope, commodity_id, tier, qty, price_each, total, created_at) VALUES (?,?,?,?,?,?,?,?,?) RETURNING id',
        [buyer.id, seller.id, offer.scope, offer.commodity_id, offer.tier, q, offer.price, total, Date.now()]);
      await t.run('UPDATE citizens SET purchases = purchases + 1 WHERE id = ?', [buyer.id]);
      // Reputasi dagang (Tahap 6): transaksi selesai menambah 1 hitungan
      // untuk pembeli DAN penjual.
      await t.run('UPDATE citizens SET trades_completed = trades_completed + 1 WHERE id IN (?, ?)', [buyer.id, seller.id]);
      // Misi harian v6.0.0 (Squad D): pembelian berhasil +1 progres 'trade'
      // untuk pembeli (penjual mendapat progresnya saat pasang penawaran).
      await bumpMissionValue(t, buyer.id, 'trade');
      // Tahap 4: pola bolak-balik mencurigakan dicatat untuk ditinjau admin.
      await checkWashTrade(t, buyer.id, seller.id, offer.commodity_id);
      return { total, sellerReceives, currency };
    });
    await chronicleDone(req.citizen, 'buy');
    res.json({ ok: true, ...result });
  }));

  app.post('/api/market/sell', authRequired, citizenRequired, requireNotJailed, requireCredit(CREDIT_MIN_FOR.market, 'bertransaksi di pasar'), r(async (req, res) => {
    const { scope, commodity_id, tier, qty, price } = req.body || {};
    const q = Math.floor(Number(qty) || 0);
    const p = Number(price);
    if (q < MIN_OFFER_QTY) return res.status(400).json({ error: `Penawaran minimum ${MIN_OFFER_QTY} unit.` });
    if (!p || p <= 0) return res.status(400).json({ error: 'Harga harus lebih dari 0.' });
    const t = Math.max(1, Math.min(5, Number(tier) || 1));
    // (v7.0.21) Harga pasar bebas — tidak ada lagi batas median.
    // Atomik: kunci baris warga, ambil barang di dalam tx, lalu pasang
    // penawaran — dua jual paralel tidak bisa mengambil stok yang sama.
    const offerId = await tx(async (tx) => {
      await tx.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      const ok = await takeItem(req.citizen.id, commodity_id, t, q, tx);
      if (!ok) throw Object.assign(new Error('Jumlah di inventaris tidak mencukupi.'), { status: 400 });
      // v7.0.46: harga lokal diketik dalam unit lokal penjual, disimpan
      // sebagai acuan USD; global tetap emas.
      const sc = scope === 'global' ? 'global' : 'local';
      let pUsd = p;
      if (sc === 'local') {
        const sellerCur = await homeCurrencyFor(tx, req.citizen);
        pUsd = localPriceToUsd(p, sellerCur);
      }
      const o = await tx.run(
        'INSERT INTO market_offers (seller_id, scope, commodity_id, tier, qty, price, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id',
        [req.citizen.id, sc, commodity_id, t, q, pUsd, Date.now()]);
      return o.id;
    });
    await chronicleDone(req.citizen, 'sell');
    // Misi harian v6.0.0 (Squad D): pasang penawaran jual +1 progres 'trade'.
    await bumpMissionValue(null, req.citizen.id, 'trade');
    res.json({ ok: true, offerId });
  }));

  app.post('/api/market/cancel', authRequired, citizenRequired, r(async (req, res) => {
    const { offer_id } = req.body || {};
    const offer = await one('SELECT * FROM market_offers WHERE id = ? AND seller_id = ?', [offer_id, req.citizen.id]);
    if (!offer) return res.status(404).json({ error: 'Penawaran tidak ditemukan.' });
    await tx(async (t) => {
      await t.run('DELETE FROM market_offers WHERE id = ?', [offer.id]);
      await addItem(req.citizen.id, offer.commodity_id, offer.tier, offer.qty, t);
    });
    res.json({ ok: true });
  }));

  // ---------- UBAH PENAWARAN (tiket #23 LIO, v3.1.0) ----------
  // "Penawaranku" selama ini hanya bisa dibatalkan — kini bisa diubah
  // tanpa batalkan dulu: tambah/kurangi jumlah dan/atau ubah harga.
  // Jumlah naik -> selisih diambil dari inventaris; jumlah turun ->
  // selisih kembali ke inventaris. Harga berubah -> bebas, tanpa batas
  // median (v7.0.21). Hanya pemilik (bukan pemilik -> 404,
  // pola yang sama seperti cancel). Jumlah hasil akhir >= MIN_OFFER_QTY.
  app.patch('/api/market/offers/:id', authRequired, citizenRequired, requireCredit(CREDIT_MIN_FOR.market, 'bertransaksi di pasar'), r(async (req, res) => {
    const { qty, price } = req.body || {};
    const offerId = Number(req.params.id);
    const newQty = qty === undefined ? null : Math.floor(Number(qty));
    const newPrice = price === undefined ? null : Number(price);
    if (newQty !== null && (!Number.isFinite(newQty) || newQty < MIN_OFFER_QTY)) return res.status(400).json({ error: `Jumlah penawaran minimum ${MIN_OFFER_QTY} unit.` });
    if (newPrice !== null && (!Number.isFinite(newPrice) || newPrice <= 0)) return res.status(400).json({ error: 'Harga harus lebih dari 0.' });
    if (newQty === null && newPrice === null) return res.status(400).json({ error: 'Tidak ada perubahan (isi jumlah dan/atau harga baru).' });
    if (newPrice !== null) {
      const offer0 = await one('SELECT * FROM market_offers WHERE id = ? AND seller_id = ?', [offerId, req.citizen.id]);
      if (!offer0) return res.status(404).json({ error: 'Penawaran tidak ditemukan.' });
    }
    const updated = await tx(async (t) => {
      const offer = await t.one(forUpdate('SELECT * FROM market_offers WHERE id = ? AND seller_id = ?'), [offerId, req.citizen.id]);
      if (!offer) throw Object.assign(new Error('Penawaran tidak ditemukan.'), { status: 404 });
      const qty2 = newQty ?? offer.qty;
      // v7.0.46: harga lokal baru diketik dalam unit lokal penjual,
      // disimpan sebagai acuan USD; global tetap emas.
      let price2 = newPrice ?? offer.price;
      if (newPrice !== null && offer.scope === 'local') {
        const sellerCur = await homeCurrencyFor(t, req.citizen);
        price2 = localPriceToUsd(newPrice, sellerCur);
      }
      if (qty2 > offer.qty) {
        const ok = await takeItem(req.citizen.id, offer.commodity_id, offer.tier, qty2 - offer.qty, t);
        if (!ok) throw Object.assign(new Error('Jumlah di inventaris tidak mencukupi untuk menambah penawaran.'), { status: 400 });
      } else if (qty2 < offer.qty) {
        await addItem(req.citizen.id, offer.commodity_id, offer.tier, offer.qty - qty2, t);
      }
      const upd = await t.run('UPDATE market_offers SET qty = ?, price = ? WHERE id = ? AND qty = ?', [qty2, price2, offer.id, offer.qty]);
      if (!upd.changes) throw Object.assign(new Error('Penawaran sudah berubah.'), { status: 400 });
      return { ...offer, qty: qty2, price: price2 };
    });
    res.json({ ok: true, offer: updated });
  }));

  // ---------- ORDER BELI / ORDER BOOK (Tahap 4) ----------
  // Dana TIDAK dikunci saat order dipasang (aturan pemilik 28 Nov 2026):
  // pembeli baru dipotong saat ada penjual yang memenuhi order lewat
  // sell-to-order — potong + bayar penjual + pindah barang dalam satu
  // transaksi atomik. Tanpa mesin pencocokan otomatis — penjual memilih
  // order yang mau dipenuhi. Semua langkah atomik (pola Tahap 2:
  // FOR UPDATE + UPDATE bersyarat + cek changes).
  app.post('/api/market/buy-order', authRequired, citizenRequired, requireNotJailed, requireCredit(CREDIT_MIN_FOR.market, 'bertransaksi di pasar'), r(async (req, res) => {
    const { scope, commodity_id, tier, qty, price } = req.body || {};
    const q = Math.floor(Number(qty) || 0);
    const p = Number(price);
    if (q < MIN_OFFER_QTY) return res.status(400).json({ error: `Order beli minimum ${MIN_OFFER_QTY} unit.` });
    if (!p || p <= 0) return res.status(400).json({ error: 'Harga harus lebih dari 0.' });
    const t = Math.max(1, Math.min(5, Number(tier) || 1));
    const sc = scope === 'global' ? 'global' : 'local';
    // (v7.0.21) Harga pasar bebas — tidak ada lagi batas median.
    // Order hanya mencatat — saldo pembeli TIDAK dipotong di sini.
    // v7.0.46: harga lokal diketik dalam unit lokal pembeli, disimpan
    // sebagai acuan USD; global tetap emas.
    const o = await tx(async (tx) => {
      let pUsd = p;
      if (sc === 'local') {
        const buyerCur = await homeCurrencyFor(tx, req.citizen);
        pUsd = localPriceToUsd(p, buyerCur);
      }
      return tx.run(
        'INSERT INTO market_buy_orders (buyer_id, scope, commodity_id, tier, qty, qty_filled, price, created_at) VALUES (?,?,?,?,?,0,?,?) RETURNING id',
        [req.citizen.id, sc, commodity_id, t, q, pUsd, Date.now()]);
    });
    res.json({ ok: true, orderId: o.id });
  }));

  app.post('/api/market/sell-to-order', authRequired, citizenRequired, requireNotJailed, requireCredit(CREDIT_MIN_FOR.market, 'bertransaksi di pasar'), r(async (req, res) => {
    const { order_id, qty } = req.body || {};
    const q = Math.max(1, Math.floor(Number(qty) || 1));
    const result = await tx(async (t) => {
      const order = await t.one(forUpdate('SELECT * FROM market_buy_orders WHERE id = ?'), [order_id]);
      if (!order) throw Object.assign(new Error('Order beli tidak ditemukan.'), { status: 404 });
      const remaining = order.qty - order.qty_filled;
      if (remaining <= 0) throw Object.assign(new Error('Order beli sudah terpenuhi.'), { status: 400 });
      if (q > remaining) throw Object.assign(new Error(`Order ini tinggal butuh ${remaining} unit.`), { status: 400 });
      const sellerId = req.citizen.id;
      const buyerId = order.buyer_id;
      if (sellerId === buyerId) throw Object.assign(new Error('Tidak bisa menjual ke order beli sendiri.'), { status: 400 });
      const [firstId, secondId] = buyerId < sellerId ? [buyerId, sellerId] : [sellerId, buyerId];
      const firstRow = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [firstId]);
      const secondRow = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [secondId]);
      const buyer = buyerId === firstId ? firstRow : secondRow;
      const seller = sellerId === firstId ? firstRow : secondRow;
      const ok = await takeItem(sellerId, order.commodity_id, order.tier, q, t);
      if (!ok) throw Object.assign(new Error('Jumlah di inventaris tidak mencukupi.'), { status: 400 });
      const currency = order.scope === 'global' ? 'gold' : 'usd';
      const gross = order.price * q;
      // Tarif pajak penghasilan yang berlaku (Tahap 5 — dari UU yang
      // disahkan) + diskon perjanjian dagang antar organisasi. Tarif
      // PENJUAL yang berlaku; pajak masuk kas negara penjual.
      const sellerCountry = await getMyCountry(t, seller);
      // Event dunia (Tahap 6): Pasar Bergairah -> pajak −1 poin.
      const wday = await getWorldDay(t);
      let taxRate = getIncomeTaxRate(t, sellerCountry, wday);
      if (await hasTradePact(t, buyerId, sellerId)) taxRate *= TRADE_PACT_TAX_MULT;
      const sellerReceives = gross * (1 - taxRate);
      // Pembeli dipotong DI SINI (aturan pemilik 28 Nov 2026) — atomik
      // dengan pembayaran penjual + perpindahan barang. Bila saldo pembeli
      // tidak cukup saat order dipenuhi, seluruh penjualan gagal (400) dan
      // tidak ada yang berubah (transaksi dibatalkan utuh).
      // v7.0.46: pembeli membayar dalam unit lokalnya, penjual menerima
      // dalam unit lokalnya (kurs masing-masing); respons tetap acuan USD.
      const amounts = await marketLocalAmounts(t, currency, buyer, seller, gross, sellerReceives);
      const pay = await t.run(`UPDATE citizens SET ${currency} = ${currency} - ? WHERE id = ? AND ${currency} >= ?`, [amounts.pay, buyer.id, amounts.pay]);
      if (!pay.changes) throw Object.assign(new Error('Saldo pembeli tidak cukup untuk order ini.'), { status: 400 });
      await t.run(`UPDATE citizens SET ${currency} = ${currency} + ? WHERE id = ?`, [amounts.receive, seller.id]);
      const upd = await t.run('UPDATE market_buy_orders SET qty_filled = qty_filled + ? WHERE id = ? AND qty_filled + ? <= qty', [q, order.id, q]);
      if (!upd.changes) throw Object.assign(new Error('Order beli sudah berubah.'), { status: 400 });
      // Terisi penuh: order selesai dan dihapus dari order book (seperti
      // penawaran pasar yang habis dibeli) — tidak ditinggalkan sebagai baris mati.
      if (order.qty_filled + q >= order.qty) {
        await t.run('DELETE FROM market_buy_orders WHERE id = ?', [order.id]);
      }
      await addItem(buyer.id, order.commodity_id, order.tier, q, t);
      await t.run('INSERT INTO market_tx (buyer_id, seller_id, scope, commodity_id, tier, qty, price_each, total, created_at) VALUES (?,?,?,?,?,?,?,?,?) RETURNING id',
        [buyer.id, seller.id, order.scope, order.commodity_id, order.tier, q, order.price, gross, Date.now()]);
      // Pajak -> kas negara penjual (BUG-8), dengan tarif yang berlaku.
      // Tahap 6: wilayah penjual yang dikuasai pemberontak -> pajak
      // mengalir ke panglima perang (paySellerTax).
      await paySellerTax(t, currency, gross * taxRate, `Pajak penjualan ${q} unit via order beli`, seller, sellerCountry);
      await t.run('UPDATE citizens SET purchases = purchases + 1 WHERE id = ?', [buyer.id]);
      // Reputasi dagang (Tahap 6): transaksi selesai +1 untuk keduanya.
      await t.run('UPDATE citizens SET trades_completed = trades_completed + 1 WHERE id IN (?, ?)', [buyer.id, seller.id]);
      // Misi harian v6.0.0 (Squad D): jual ke order beli +1 progres 'trade'
      // untuk penjual DAN pembeli (transaksi selesai untuk keduanya).
      await bumpMissionValue(t, seller.id, 'trade');
      await bumpMissionValue(t, buyer.id, 'trade');
      await checkWashTrade(t, buyer.id, seller.id, order.commodity_id);
      return { total: gross, sellerReceives, currency, filled: order.qty_filled + q, qty: order.qty };
    });
    await chronicleDone(req.citizen, 'sell');
    res.json({ ok: true, ...result });
  }));

  app.post('/api/market/buy-order/cancel', authRequired, citizenRequired, r(async (req, res) => {
    const { order_id } = req.body || {};
    const result = await tx(async (t) => {
      const order = await t.one(forUpdate('SELECT * FROM market_buy_orders WHERE id = ? AND buyer_id = ?'), [order_id, req.citizen.id]);
      if (!order) throw Object.assign(new Error('Order beli tidak ditemukan.'), { status: 404 });
      // Tidak ada dana yang dikunci saat order dipasang (aturan pemilik
      // 28 Nov 2026) — batal cukup menghapus order, tanpa refund.
      // refund: 0 dipertahankan di respons agar UI lama tidak rusak.
      const currency = order.scope === 'global' ? 'gold' : 'usd';
      await t.run('DELETE FROM market_buy_orders WHERE id = ?', [order.id]);
      return { refund: 0, currency };
    });
    res.json({ ok: true, ...result });
  }));

  // Ubah order beli (tiket #23 LIO, v3.1.0): jumlah dan/atau harga.
  // Tanpa escrow (aturan v2.3.0) tidak ada dana yang perlu disesuaikan —
  // cukup ubah barisnya. Jumlah tidak boleh di bawah yang sudah terpenuhi
  // (qty_filled) dan tetap >= MIN_OFFER_QTY. Hanya pemilik (404).
  app.patch('/api/market/buy-orders/:id', authRequired, citizenRequired, requireCredit(CREDIT_MIN_FOR.market, 'bertransaksi di pasar'), r(async (req, res) => {
    const { qty, price } = req.body || {};
    const orderId = Number(req.params.id);
    const newQty = qty === undefined ? null : Math.floor(Number(qty));
    const newPrice = price === undefined ? null : Number(price);
    if (newQty !== null && (!Number.isFinite(newQty) || newQty < MIN_OFFER_QTY)) return res.status(400).json({ error: `Order beli minimum ${MIN_OFFER_QTY} unit.` });
    if (newPrice !== null && (!Number.isFinite(newPrice) || newPrice <= 0)) return res.status(400).json({ error: 'Harga harus lebih dari 0.' });
    if (newQty === null && newPrice === null) return res.status(400).json({ error: 'Tidak ada perubahan (isi jumlah dan/atau harga baru).' });
    if (newPrice !== null) {
      const order0 = await one('SELECT * FROM market_buy_orders WHERE id = ? AND buyer_id = ?', [orderId, req.citizen.id]);
      if (!order0) return res.status(404).json({ error: 'Order beli tidak ditemukan.' });
    }
    const updated = await tx(async (t) => {
      const order = await t.one(forUpdate('SELECT * FROM market_buy_orders WHERE id = ? AND buyer_id = ?'), [orderId, req.citizen.id]);
      if (!order) throw Object.assign(new Error('Order beli tidak ditemukan.'), { status: 404 });
      const qty2 = newQty ?? order.qty;
      // v7.0.46: harga lokal baru diketik dalam unit lokal pembeli,
      // disimpan sebagai acuan USD; global tetap emas.
      let price2 = newPrice ?? order.price;
      if (newPrice !== null && order.scope === 'local') {
        const buyerCur = await homeCurrencyFor(t, req.citizen);
        price2 = localPriceToUsd(newPrice, buyerCur);
      }
      if (qty2 < order.qty_filled) throw Object.assign(new Error(`Jumlah tidak boleh di bawah ${order.qty_filled} unit yang sudah terpenuhi.`), { status: 400 });
      const upd = await t.run('UPDATE market_buy_orders SET qty = ?, price = ? WHERE id = ? AND qty = ? AND qty_filled = ?', [qty2, price2, order.id, order.qty, order.qty_filled]);
      if (!upd.changes) throw Object.assign(new Error('Order beli sudah berubah.'), { status: 400 });
      return { ...order, qty: qty2, price: price2 };
    });
    res.json({ ok: true, order: updated });
  }));

  // ---------- VALAS ----------
  // v8.0.65: harga terbaik (bestSell/bestBuy + hitungannya) hanya dari
  // penawaran dengan sisa >= FX_MIN_LIQUID_GOLD (1 emas) — "sisa debu"
  // tidak menentukan harga terbaik. Daftar buku pesanan (sells/buys)
  // tetap menampilkan semua penawaran terbuka apa adanya.
  app.get('/api/fx', authRequired, citizenRequired, r(async (req, res) => {
    const bestSell = await one("SELECT MIN(price) AS price, COUNT(*) AS n FROM fx_offers WHERE direction = 'sell' AND expires_at > ? AND qty_gold - qty_filled >= ?", [Date.now(), FX_MIN_LIQUID_GOLD]);
    const bestBuy = await one("SELECT MAX(price) AS price, COUNT(*) AS n FROM fx_offers WHERE direction = 'buy' AND expires_at > ? AND qty_gold - qty_filled >= ?", [Date.now(), FX_MIN_LIQUID_GOLD]);
    const sells = await sql(
      `SELECT o.*, u.username AS citizen_name FROM fx_offers o JOIN citizens c ON c.id = o.citizen_id JOIN users u ON u.id = c.user_id
       WHERE o.direction = 'sell' AND o.expires_at > ? ORDER BY o.price ASC LIMIT 30`, [Date.now()]);
    const buys = await sql(
      `SELECT o.*, u.username AS citizen_name FROM fx_offers o JOIN citizens c ON c.id = o.citizen_id JOIN users u ON u.id = c.user_id
       WHERE o.direction = 'buy' AND o.expires_at > ? ORDER BY o.price DESC LIMIT 30`, [Date.now()]);
    const mine = await sql('SELECT * FROM fx_offers WHERE citizen_id = ? ORDER BY created_at DESC', [req.citizen.id]);
    const history = await sql('SELECT price, volume, created_at FROM fx_history ORDER BY created_at DESC LIMIT 60');
    const since = Date.now() - DAY_MS;
    const stats = await one('SELECT COUNT(*) AS tx, COALESCE(SUM(volume),0) AS volume FROM fx_history WHERE created_at > ?', [since]);
    res.json({
      mint: MINT_RATE,
      bestSell: bestSell?.price ?? null, sellCount: Number(bestSell?.n || 0),
      bestBuy: bestBuy?.price ?? null, buyCount: Number(bestBuy?.n || 0),
      spread: bestSell?.price && bestBuy?.price ? bestSell.price - bestBuy.price : null,
      sells, buys, mine, history: history.reverse(),
      stats: { tx: Number(stats.tx), volume: Number(stats.volume) },
    });
  }));

  app.post('/api/fx/mint', authRequired, citizenRequired, r(async (req, res) => {
    const gold = Math.floor(Number(req.body?.gold) || 0);
    if (gold <= 0) return res.status(400).json({ error: 'Jumlah emas harus lebih dari 0.' });
    // Atomik: kunci baris warga + UPDATE bersyarat (gold >= jumlah).
    // v7.0.46: hasil cetak (MINT_RATE USD/emas, acuan) dikreditkan sebagai
    // unit lokal di kurs domisili; respons tetap acuan USD.
    await tx(async (t) => {
      const locked = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      const myCur = await homeCurrencyFor(t, locked);
      const upd = await t.run('UPDATE citizens SET gold = gold - ?, usd = usd + ? WHERE id = ? AND gold >= ?', [gold, usdToLocal(gold * MINT_RATE, myCur.rate), req.citizen.id, gold]);
      if (!upd.changes) throw Object.assign(new Error('Emas tidak cukup.'), { status: 400 });
    });
    await chronicleDone(req.citizen, 'fx');
    res.json({ ok: true, usd: gold * MINT_RATE });
  }));

  app.post('/api/fx/offer', authRequired, citizenRequired, r(async (req, res) => {
    const { direction, price, qty_gold } = req.body || {};
    if (!['buy', 'sell'].includes(direction)) return res.status(400).json({ error: 'Arah tidak dikenal.' });
    const p = Number(price), q = Number(qty_gold);
    if (!p || p <= 0 || !q || q <= 0) return res.status(400).json({ error: 'Harga dan jumlah harus lebih dari 0.' });
    // Atomik: kunci baris warga — pengecekan "sudah punya penawaran" dan
    // penguncian dana jalan di dalam tx yang sama, jadi dua penawaran
    // paralel ke arah yang sama tidak bisa lolos dua-duanya.
    const offerId = await tx(async (t) => {
      const locked = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      const existing = await t.one('SELECT id FROM fx_offers WHERE citizen_id = ? AND direction = ? AND expires_at > ?', [req.citizen.id, direction, Date.now()]);
      if (existing) throw Object.assign(new Error('Kamu sudah punya 1 penawaran terbuka ke arah ini. Batalkan dulu.'), { status: 400 });
      // v7.0.46: harga diketik dalam UNIT LOKAL (Rp per emas → lokal per
      // emas), disimpan sebagai acuan USD; dana yang dikunci untuk beli
      // = harga acuan × jumlah, dikonversi ke lokal di kurs saat ini.
      // Nilai Rupiah dana yang dikunci dipertahankan (escrow Rp).
      const myCur = await homeCurrencyFor(t, locked);
      const pUsd = localPriceToUsd(p, myCur);
      // Kunci dana: jual -> emas dikunci; beli -> USD dikunci.
      if (direction === 'sell') {
        const upd = await t.run('UPDATE citizens SET gold = gold - ? WHERE id = ? AND gold >= ?', [q, req.citizen.id, q]);
        if (!upd.changes) throw Object.assign(new Error('Emas tidak cukup untuk penawaran jual ini.'), { status: 400 });
      } else {
        const lockLocal = usdToLocal(pUsd * q, myCur.rate);
        const upd = await t.run('UPDATE citizens SET usd = usd - ? WHERE id = ? AND usd >= ?', [lockLocal, req.citizen.id, lockLocal]);
        if (!upd.changes) throw Object.assign(new Error(`${myCur.code} tidak cukup untuk penawaran beli ini.`), { status: 400 });
      }
      const o = await t.run('INSERT INTO fx_offers (citizen_id, direction, price, qty_gold, expires_at, created_at) VALUES (?,?,?,?,?,?) RETURNING id',
        [req.citizen.id, direction, pUsd, q, Date.now() + FX_OFFER_TTL_MS, Date.now()]);
      return o.id;
    });
    await chronicleDone(req.citizen, 'fx');
    res.json({ ok: true, offerId });
  }));

  app.post('/api/fx/take', authRequired, citizenRequired, r(async (req, res) => {
    const { offer_id, qty } = req.body || {};
    const q = Number(qty);
    if (!q || q <= 0) return res.status(400).json({ error: 'Jumlah harus lebih dari 0.' });
    // Atomik: kunci baris penawaran + kedua warga (urut id menaik) +
    // UPDATE bersyarat pada saldo dan qty_filled.
    const result = await tx(async (t) => {
      const offer = await t.one(forUpdate('SELECT * FROM fx_offers WHERE id = ? AND expires_at > ?'), [offer_id, Date.now()]);
      if (!offer) throw Object.assign(new Error('Penawaran tidak ditemukan / sudah kedaluwarsa.'), { status: 404 });
      const remaining = offer.qty_gold - offer.qty_filled;
      if (q > remaining) throw Object.assign(new Error('Jumlah melebihi sisa penawaran.'), { status: 400 });
      const meId = req.citizen.id;
      const otherId = offer.citizen_id;
      if (meId === otherId) throw Object.assign(new Error('Tidak bisa mengambil penawaran sendiri.'), { status: 400 });
      const [firstId, secondId] = meId < otherId ? [meId, otherId] : [otherId, meId];
      await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [firstId]);
      await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [secondId]);
      const usd = offer.price * q;
      // v7.0.46: harga penawaran dalam acuan USD; tiap pihak membayar /
      // menerima dalam unit lokalnya di kurs domisilinya. fx_history
      // tetap mencatat harga acuan USD.
      const meRow = await t.one('SELECT home_region_id FROM citizens WHERE id = ?', [meId]);
      const otherRow = await t.one('SELECT home_region_id FROM citizens WHERE id = ?', [otherId]);
      const meCur = await homeCurrencyFor(t, meRow);
      const otherCur = await homeCurrencyFor(t, otherRow);
      const usdLocalMe = usdToLocal(usd, meCur.rate);
      const usdLocalOther = usdToLocal(usd, otherCur.rate);
      if (offer.direction === 'sell') {
        // Saya membeli emas: bayar USD, terima emas (emas penjual sudah dikunci saat pasang).
        const upd = await t.run('UPDATE citizens SET usd = usd - ?, gold = gold + ? WHERE id = ? AND usd >= ?', [usdLocalMe, q, meId, usdLocalMe]);
        if (!upd.changes) throw Object.assign(new Error(`${meCur.code} tidak cukup.`), { status: 400 });
        await t.run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [usdLocalOther, otherId]);
      } else {
        // Saya menjual emas ke penawaran beli: terima USD (USD pembeli sudah dikunci).
        const upd = await t.run('UPDATE citizens SET gold = gold - ?, usd = usd + ? WHERE id = ? AND gold >= ?', [q, usdLocalMe, meId, q]);
        if (!upd.changes) throw Object.assign(new Error('Emas tidak cukup.'), { status: 400 });
        await t.run('UPDATE citizens SET gold = gold + ? WHERE id = ?', [q, otherId]);
      }
      const filled = offer.qty_filled + q;
      if (filled >= offer.qty_gold) await t.run('DELETE FROM fx_offers WHERE id = ?', [offer.id]);
      else {
        const upd = await t.run('UPDATE fx_offers SET qty_filled = qty_filled + ? WHERE id = ? AND qty_filled + ? <= qty_gold', [q, offer.id, q]);
        if (!upd.changes) throw Object.assign(new Error('Jumlah melebihi sisa penawaran.'), { status: 400 });
      }
      await t.run('INSERT INTO fx_history (price, volume, created_at) VALUES (?,?,?) RETURNING id', [offer.price, q, Date.now()]);
      return { usd, gold: q };
    });
    res.json({ ok: true, ...result });
  }));

  app.post('/api/fx/cancel', authRequired, citizenRequired, r(async (req, res) => {
    const { offer_id } = req.body || {};
    const offer = await one('SELECT * FROM fx_offers WHERE id = ? AND citizen_id = ?', [offer_id, req.citizen.id]);
    if (!offer) return res.status(404).json({ error: 'Penawaran tidak ditemukan.' });
    const remaining = offer.qty_gold - offer.qty_filled;
    await tx(async (t) => {
      await t.run('DELETE FROM fx_offers WHERE id = ?', [offer.id]);
      if (offer.direction === 'sell') await t.run('UPDATE citizens SET gold = gold + ? WHERE id = ?', [remaining, req.citizen.id]);
      else {
        // v7.0.46: refund dana terkunci (nilai Rupiah dipertahankan) —
        // dikonversi ke lokal di kurs SAAT INI, bukan kurs saat pasang.
        const myCur = await homeCurrencyFor(t, req.citizen);
        await t.run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [usdToLocal(offer.price * remaining, myCur.rate), req.citizen.id]);
      }
    });
    res.json({ ok: true });
  }));

  // ---------- PETA ----------
  app.get('/api/regions', authRequired, citizenRequired, r(async (req, res) => {
    const rows = await sql(
      `SELECT r.*, CASE WHEN r.country_id IS NULL THEN NULL ELSE COALESCE(c.name, 'Belum Dinamai') END AS country_name,
        (SELECT COUNT(*) FROM citizens WHERE home_region_id = r.id) AS population,
        (SELECT COUNT(*) FROM companies WHERE region_id = r.id) AS companies,
        (SELECT COUNT(*) FROM war_support WHERE region_id = r.id) AS rebellion,
        (SELECT u.username FROM citizens ci JOIN users u ON u.id = ci.user_id WHERE ci.id = r.controller_id) AS controller_name,
        (SELECT COALESCE(o.name, 'Belum Dinamai') FROM country o WHERE o.id = r.occupied_by) AS occupied_by_name
       FROM regions r LEFT JOIN country c ON c.id = r.country_id ORDER BY r.id`);
    // Waktu tempuh dari LOKASI SAAT INI (27 Nov 2026) + biaya perjalanan
    // dari NEGARA PEMANGGIL (kewarganegaraan, 1 atau 2 Tiket). `home` =
    // wilayah kewarganegaraan pemanggil.
    // Event dunia (Tahap 6): Badai Besar -> semua perjalanan +5 menit.
    const myRegion = await one('SELECT name FROM regions WHERE id = ?', [req.citizen.region_id]);
    const myCountry = await getMyCountry({ one }, req.citizen);
    const wday = await getWorldDay();
    const worldEvent = worldEventFor(wday);
    const extra = worldEvent.key === 'badai' ? 5 : 0;
    const regions = rows.map((r) => ({ ...r, coords: REGION_COORDS[r.name] || null, island: regionIslandOf(r.name), travelMinutes: r.id === req.citizen.region_id ? 0 : travelMinutesFor(myRegion?.name, r.name) + extra }));
    res.json({ regions, mine: req.citizen.region_id, home: req.citizen.home_region_id, travelTickets: getTravelTickets({ one }, myCountry), worldEvent });
  }));

  // Mata uang daerah (v7.0.25): daftar kurs semua wilayah — kode, kurs
  // (Rupiah per 1 unit mata uang daerah), indeks kota, rincian faktor,
  // populasi, dan negara pemilik. `mine` = wilayah domisili pemanggil.
  app.get('/api/currencies', authRequired, citizenRequired, r(async (req, res) => {
    const rows = await sql(
      `SELECT r.id, r.name, r.currency_code, r.exchange_rate, r.city_index, r.currency_factors, r.country_id,
        CASE WHEN r.country_id IS NULL THEN NULL ELSE COALESCE(c.name, 'Belum Dinamai') END AS country_name,
        (SELECT COUNT(*) FROM citizens WHERE home_region_id = r.id) AS population,
        (SELECT COUNT(*) FROM companies WHERE region_id = r.id) AS companies
       FROM regions r LEFT JOIN country c ON c.id = r.country_id ORDER BY r.id`);
    const currencies = rows.map((r) => {
      let factors = {};
      try { factors = JSON.parse(r.currency_factors || '{}'); } catch { factors = {}; }
      return {
        regionId: r.id, regionName: r.name,
        code: r.currency_code || regionCurrencyCode(r.name),
        rate: Number(r.exchange_rate) || 1,
        cityIndex: Number(r.city_index) || 100,
        factors, population: Number(r.population) || 0, companies: Number(r.companies) || 0,
        countryId: r.country_id, countryName: r.country_name,
      };
    });
    res.json({ currencies, mine: req.citizen.home_region_id, current: req.citizen.region_id });
  }));

  app.get('/api/regions/:id', authRequired, citizenRequired, r(async (req, res) => {
    const reg = await one(
      `SELECT r.*, CASE WHEN r.country_id IS NULL THEN NULL ELSE COALESCE(c.name, 'Belum Dinamai') END AS country_name,
        (SELECT COUNT(*) FROM citizens WHERE home_region_id = r.id) AS population,
        (SELECT COUNT(*) FROM companies WHERE region_id = r.id) AS companies,
        (SELECT COUNT(*) FROM war_support WHERE region_id = r.id) AS rebellion,
        (SELECT u.username FROM citizens ci JOIN users u ON u.id = ci.user_id WHERE ci.id = r.controller_id) AS controller_name,
        (SELECT COALESCE(o.name, 'Belum Dinamai') FROM country o WHERE o.id = r.occupied_by) AS occupied_by_name
       FROM regions r LEFT JOIN country c ON c.id = r.country_id WHERE r.id = ?`, [req.params.id]);
    if (!reg) return res.status(404).json({ error: 'Wilayah tidak ditemukan.' });
    const war = await one("SELECT * FROM wars WHERE region_id = ? AND status = 'active' ORDER BY created_at DESC", [reg.id]);
    const mySupport = await one('SELECT * FROM war_support WHERE region_id = ? AND citizen_id = ?', [reg.id, req.citizen.id]);
    // Angka yang berlaku (Tahap 5 + redesain dunia): pajak ditampilkan dari
    // NEGARA WILAYAH INI (0% + keterangan merdeka bila tidak bernegara);
    // biaya perjalanan dari NEGARA PEMANGGIL (1 atau 2 Tiket).
    const regionCountry = reg.country_id ? await one('SELECT * FROM country WHERE id = ?', [reg.country_id]) : null;
    const myCountry = await getMyCountry({ one }, req.citizen);
    const myRegion = await one('SELECT name FROM regions WHERE id = ?', [req.citizen.region_id]);
    // Demografi (Tahap 6): sebaran level warga yang berdomisili di wilayah
    // ini (home_region_id) + kekuatan militer total mereka.
    const demo = await one(
      `SELECT COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN level < 5 THEN 1 ELSE 0 END), 0) AS pemula,
        COALESCE(SUM(CASE WHEN level >= 5 AND level < 10 THEN 1 ELSE 0 END), 0) AS aktif,
        COALESCE(SUM(CASE WHEN level >= 10 THEN 1 ELSE 0 END), 0) AS veteran,
        COALESCE(ROUND(AVG(level), 1), 0) AS avgLevel
       FROM citizens WHERE home_region_id = ?`, [reg.id]);
    const milRows = await sql(
      'SELECT mu.unit_type, mu.qty FROM military_units mu JOIN citizens c ON c.id = mu.citizen_id WHERE c.home_region_id = ?', [reg.id]);
    const regionPower = militaryPowerFor(milRows.map((x) => ({ type: x.unit_type, qty: x.qty })));
    // Event dunia (Tahap 6): Badai Besar -> perjalanan +5 menit;
    // Pasar Bergairah -> pajak −1 poin (lewat getIncomeTaxRate).
    const wday = await getWorldDay();
    const worldEvent = worldEventFor(wday);
    const travelExtra = worldEvent.key === 'badai' ? 5 : 0;
    res.json({ region: { ...reg, island: regionIslandOf(reg.name) }, war, mySupport: !!mySupport, mine: req.citizen.region_id === reg.id, home: req.citizen.home_region_id === reg.id, travelTickets: getTravelTickets({ one }, myCountry), travelMinutes: reg.id === req.citizen.region_id ? 0 : travelMinutesFor(myRegion?.name, reg.name) + travelExtra, taxIncome: Math.round(getIncomeTaxRate({ one }, regionCountry, wday) * 100 * 100) / 100, country: countrySummary(regionCountry), demographics: { total: Number(demo.total), pemula: Number(demo.pemula), aktif: Number(demo.aktif), veteran: Number(demo.veteran), avgLevel: Number(demo.avgLevel) }, regionPower, worldEvent });
  }));

  app.post('/api/regions/travel', authRequired, citizenRequired, requireNotJailed, r(async (req, res) => {
    const { region_id, mode, fuel } = req.body || {};
    const travelMode = (mode === 'mobil' || mode === 'pesawat') ? mode : 'tiket';
    // Bahan bakar mobil (v7.0.26): 'bensin' (default) atau 'pertamax'.
    // Jenis tidak dikenal ditolak 400 (seperti toko bahan bakar) supaya
    // salah kirim klien ketahuan, bukan diam-diam jadi Bensin. Untuk
    // mode tiket/pesawat, fuel diabaikan.
    if (travelMode === 'mobil' && fuel !== undefined && fuel !== 'bensin' && fuel !== 'pertamax') {
      return res.status(400).json({ error: 'Jenis bahan bakar tidak dikenal (bensin/pertamax).' });
    }
    const carFuel = fuel === 'pertamax' ? FUEL_PERTAMAX_NAME : FUEL_BENSIN_NAME;
    const c = req.citizen;
    const target = await one('SELECT * FROM regions WHERE id = ?', [region_id]);
    if (!target) return res.status(404).json({ error: 'Wilayah tidak ditemukan.' });
    // TRAVEL = KUNJUNGAN (27 Nov 2026): bepergian TIDAK memindahkan
    // kewarganegaraan — home_region_id tetap. Perjalanan butuh WAKTU
    // TEMPUH berdasar jarak ibu kota (travelMinutesFor: 2 + 1 mnt/100 km,
    // 2–30 mnt); warga tiba saat jam tiba tercapai — kedatangan diselesaikan
    // malas oleh loadCitizen (settleTravel) saat data warga dibaca.
    // Biaya perjalanan dari UU negara PEMANGGIL yang berlaku (Tahap 5):
    // 1 atau 2 Tiket — TIDAK BERUBAH. Tanpa negara = 1 Tiket.
    // v7.0.1 (Transportasi): mode 'mobil' = tanpa tiket, hanya bahan bakar
    // (1 unit/5 menit waktu tempuh AKTUAL, wajib punya mobil + SATU PULAU
    // dengan tujuan); mode 'pesawat' = tanpa tiket, hanya Avtur (1 unit/
    // 5 menit, wajib punya pesawat — satu-satunya cara kendaraan keluar
    // pulau). v7.0.26: Pertamax 25% lebih cepat (waktu tempuh ×0,75,
    // carTravelMinutes) — bahan bakar yang terpotong dari stok Pertamax.
    const ticketsNeeded = getTravelTickets({ one }, await getMyCountry({ one }, c));
    const from = await one('SELECT name FROM regions WHERE id = ?', [c.region_id]);
    // Event dunia (Tahap 6): Badai Besar -> perjalanan +5 menit.
    const wday = await getWorldDay();
    let minutes = travelMinutesFor(from?.name, target.name) + (worldEventFor(wday).key === 'badai' ? 5 : 0);
    let fuelUsed = null;
    if (travelMode === 'mobil') {
      if (!Number(c.has_car || 0)) return res.status(400).json({ error: 'Kamu belum punya mobil. Beli dulu di Penegakan Hukum (500 emas).' });
      // Pajak kendaraan (v7.0.38): pajak jatuh tempo = mobil TERKUNCI.
      // Tarif mingguan ikut kurs tengah FX saat ini (fallback kurs acuan).
      if (vehicleTaxOverdue(c, 'car')) {
        const mid = await goldFxMidRate(null);
        const perWeek = vehicleTaxWeeklyUsd('car', mid ?? GOLD_FX_FALLBACK_RATE_USD);
        return res.status(400).json({ error: `Pajak mobilmu jatuh tempo (${fmtRp(perWeek)}/minggu). Bayar dulu di Penegakan Hukum (#/law) supaya mobil bisa dipakai lagi.` });
      }
      if (regionIslandOf(from?.name) !== regionIslandOf(target.name)) {
        return res.status(400).json({ error: `Mobil tidak bisa keluar pulau (${regionIslandOf(from?.name) || '?'} → ${regionIslandOf(target.name) || '?'}). Pakai pesawat atau tiket.` });
      }
      // Pertamax: waktu tempuh efektif (×0,75) dipakai untuk jam tiba,
      // respons, DAN konsumsi bahan bakar (1 unit/5 menit aktual).
      minutes = carTravelMinutes(minutes, carFuel);
      fuelUsed = { name: carFuel, qty: fuelUnitsForMinutes(minutes) };
    }
    if (travelMode === 'pesawat') {
      if (!Number(c.has_plane || 0)) return res.status(400).json({ error: 'Kamu belum punya pesawat. Beli dulu di Penegakan Hukum (2000 emas).' });
      // Pajak kendaraan (v7.0.38): pajak jatuh tempo = pesawat TERKUNCI.
      // Tarif mingguan ikut kurs tengah FX saat ini (fallback kurs acuan).
      if (vehicleTaxOverdue(c, 'plane')) {
        const mid = await goldFxMidRate(null);
        const perWeek = vehicleTaxWeeklyUsd('plane', mid ?? GOLD_FX_FALLBACK_RATE_USD);
        return res.status(400).json({ error: `Pajak pesawatmu jatuh tempo (${fmtRp(perWeek)}/minggu). Bayar dulu di Penegakan Hukum (#/law) supaya pesawat bisa dipakai lagi.` });
      }
      fuelUsed = { name: FUEL_AVTUR_NAME, qty: fuelUnitsForMinutes(minutes) };
    }
    const arrivesAt = Date.now() + minutes * 60 * 1000;
    // Atomik: kunci baris warga, pakai tiket/bahan bakar + catat perjalanan di dalam tx.
    await tx(async (t) => {
      const locked = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [c.id]);
      if (locked.travel_to_region_id) throw Object.assign(new Error('Kamu sedang dalam perjalanan. Tunggu sampai tiba dulu.'), { status: 400 });
      if (locked.region_id === target.id) throw Object.assign(new Error('Kamu sudah berada di wilayah ini.'), { status: 400 });
      if (fuelUsed) {
        // Kendaraan: bahan bakar diambil dari inventaris (tier 1).
        const fuel = await t.one('SELECT id FROM commodities WHERE name = ?', [fuelUsed.name]);
        if (!fuel || !await takeItem(locked.id, fuel.id, 1, fuelUsed.qty, t)) {
          throw Object.assign(new Error(`Butuh ${fuelUsed.qty} unit ${fuelUsed.name} untuk perjalanan ini. Beli bahan bakar dulu.`), { status: 400 });
        }
      } else {
        // Tiket: pakai T1 dulu, lalu tingkat lebih tinggi — sebanyak yang
        // dibutuhkan UU saat ini (1 atau 2).
        const ticket = await t.one('SELECT id FROM commodities WHERE name = ?', ['Tiket']);
        let used = 0;
        for (let tier = 1; tier <= 5 && used < ticketsNeeded; tier++) {
          let remaining = ticketsNeeded - used;
          while (remaining > 0) {
            if (await takeItem(locked.id, ticket.id, tier, 1, t)) { used++; remaining--; }
            else break;
          }
        }
        if (used < ticketsNeeded) throw Object.assign(new Error(`Butuh ${ticketsNeeded} Tiket untuk bepergian. Beli di pasar.`), { status: 400 });
      }
      await t.run('UPDATE citizens SET travel_to_region_id = ?, travel_arrives_at = ? WHERE id = ?', [target.id, arrivesAt, locked.id]);
    });
    await chronicleDone(c, 'travel');
    // Misi harian v6.0.0 (Squad D): perjalanan dimulai +1 progres 'travel'.
    await bumpMissionValue(null, c.id, 'travel');
    res.json({ ok: true, region: target.name, travelMinutes: minutes, arrivesAt, inTransit: true, mode: travelMode, fuelUsed });
  }));

  // ---------- PINDAH KEWARGANEGARAAN (27 Nov 2026) ----------
  // Aksi TERPISAH dari travel: hanya lewat endpoint ini home_region_id
  // berubah. Syarat: (1) tidak sedang dalam perjalanan, (2) target harus
  // wilayah tempat warga BERADA SAAT INI (harus bepergian dulu ke sana —
  // pindah kewarganegaraan tanpa mengunjungi wilayahnya tidak mungkin),
  // (3) target bukan wilayah asal saat ini, (4) jeda 7 hari sejak pindah
  // terakhir (anti-lompat pemilu/unifikasi). GRATIS — biayanya adalah
  // tiket perjalanan + jedanya. Negara/pajak/voting mengikuti wilayah
  // asal BARU begitu pindah (getMyCountry membaca home_region_id).
  app.post('/api/regions/move', authRequired, citizenRequired, r(async (req, res) => {
    const { region_id } = req.body || {};
    const c = req.citizen;
    const target = await one('SELECT * FROM regions WHERE id = ?', [region_id]);
    if (!target) return res.status(404).json({ error: 'Wilayah tidak ditemukan.' });
    if (c.travel_to_region_id) return res.status(400).json({ error: 'Kamu sedang dalam perjalanan. Pindah kewarganegaraan bisa dilakukan setelah tiba.' });
    if (c.region_id !== target.id) return res.status(400).json({ error: `Kamu harus berada di ${target.name} dulu untuk pindah kewarganegaraan ke sana. Bepergian ke sana dulu.` });
    if (c.home_region_id === target.id) return res.status(400).json({ error: `${target.name} sudah menjadi wilayah kewarganegaraanmu.` });
    if (c.home_changed_at && Date.now() - c.home_changed_at < MOVE_COOLDOWN_MS) {
      const days = Math.ceil((c.home_changed_at + MOVE_COOLDOWN_MS - Date.now()) / (DAY_MS));
      return res.status(400).json({ error: `Pindah kewarganegaraan bisa dilakukan lagi dalam ${days} hari.` });
    }
    // v7.0.46: pindah kewarganegaraan MENGONVERSI saldo ke mata uang daerah
    // wilayah baru (via Rupiah: lokal_lama × kurs_lama ÷ kurs_baru) —
    // nilai Rupiah kekayaan TIDAK berubah saat pindah. Dijalankan dalam
    // SATU tx dengan kunci baris warga (FOR UPDATE): penjaga race +
    // konversi atomik; penjaga lama (UPDATE bersyarat) diganti pengecekan
    // ulang di baris yang sudah terkunci.
    const result = await tx(async (t) => {
      const locked = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [c.id]);
      if (!locked) throw Object.assign(new Error('Warga tidak ditemukan.'), { status: 400 });
      if (locked.travel_to_region_id) throw Object.assign(new Error('Kamu sedang dalam perjalanan. Pindah kewarganegaraan bisa dilakukan setelah tiba.'), { status: 400 });
      if (locked.region_id !== target.id) throw Object.assign(new Error(`Kamu harus berada di ${target.name} dulu untuk pindah kewarganegaraan ke sana. Bepergian ke sana dulu.`), { status: 400 });
      if (locked.home_region_id === target.id) throw Object.assign(new Error(`${target.name} sudah menjadi wilayah kewarganegaraanmu.`), { status: 400 });
      if (locked.home_changed_at && Date.now() - locked.home_changed_at < MOVE_COOLDOWN_MS) {
        const days = Math.ceil((locked.home_changed_at + MOVE_COOLDOWN_MS - Date.now()) / (DAY_MS));
        throw Object.assign(new Error(`Pindah kewarganegaraan bisa dilakukan lagi dalam ${days} hari.`), { status: 400 });
      }
      const oldCur = await homeCurrencyFor(t, locked);
      const newCur = { code: target.currency_code || regionCurrencyCode(target.name), rate: Number(target.exchange_rate) || 1 };
      const oldLocal = Number(locked.usd || 0);
      const newLocal = rupiahToLocal(localToRupiah(oldLocal, oldCur.rate), newCur.rate);
      await t.run('UPDATE citizens SET home_region_id = ?, home_changed_at = ?, usd = ? WHERE id = ?', [target.id, Date.now(), newLocal, c.id]);
      return { oldCur, newCur, oldLocal, newLocal };
    });
    const country = await getMyCountry({ one }, { ...c, home_region_id: target.id });
    await notify(c.id, 'SISTEM', 'Kewarganegaraan pindah', `Kewarganegaraanmu kini ${target.name}${country ? ` — kamu kini warga ${countryDisplayName(country)}.` : ' (belum bernegara).'} Saldo dikonversi ke ${result.newCur.code}: ${fmtLocalMoney(result.newLocal, result.newCur.code)} (nilai Rupiah tidak berubah).`);
    await notify(c.id, 'SISTEM', 'Kewarganegaraan pindah', `Kewarganegaraanmu kini ${target.name}${country ? ` — kamu kini warga ${countryDisplayName(country)}.` : ' (belum bernegara).'}`);
    // KTP (v7.0.22): pindah kewarganegaraan = KTP diperbarui (negara +
    // wilayah baru, tanggal terbit baru). Gagal perbarui tidak boleh
    // menggagalkan pindah.
    try { await ensureKtp({ ...c, home_region_id: target.id }); }
    catch (e) { console.error('[ktp] perbarui saat pindah gagal:', e.message); }
    // Pendidikan kota (v6.0.14): pindah kewarganegaraan mengubah rata-rata
    // Pendidikan wilayah lama DAN wilayah baru — hitung ulang keduanya.
    try {
      await recomputeRegionEducation({ one, run }, c.home_region_id);
      await recomputeRegionEducation({ one, run }, target.id);
    } catch (e) { console.error('[pendidikan-kota] hitung ulang pindah gagal:', e.message); }
    res.json({ ok: true, region: target.name, country: country ? countryDisplayName(country) : null, balanceLocal: result.newLocal, balanceRp: localToRupiah(result.newLocal, result.newCur.rate), currency: result.newCur });
  }));

  app.post('/api/regions/rebel', authRequired, citizenRequired, r(async (req, res) => {
    const { region_id } = req.body || {};
    // Atomik: kunci baris wilayah (men-serialisasi dukungan di wilayah yang
    // sama — dua perang tidak bisa dimulai bersamaan) + kunci baris warga +
    // INSERT ... ON CONFLICT DO NOTHING untuk dukungan + potong emas bersyarat.
    const result = await tx(async (t) => {
      const reg = await t.one(forUpdate('SELECT * FROM regions WHERE id = ?'), [region_id]);
      if (!reg) throw Object.assign(new Error('Wilayah tidak ditemukan.'), { status: 404 });
      const c = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      // Pemberontakan HANYA di wilayah DIJAJAH (v5.7.0, Tugas 3):
      // wilayah bebas (tidak bernegara) tidak ada yang dilawan; wilayah
      // bernegara yang damai tidak bisa diberontak; wilayah pemberontak
      // sudah direbut — bukan dijajah negara.
      if (!reg.occupied_by) {
        if (!reg.country_id) throw Object.assign(new Error('Wilayah ini merdeka — tidak ada yang bisa diberontak.'), { status: 400 });
        if (reg.controller === 'pemberontak') throw Object.assign(new Error('Wilayah ini sudah dikuasai pemberontak — bukan dijajah negara.'), { status: 400 });
        throw Object.assign(new Error('Wilayah ini bernegara dan damai — pemberontakan hanya bisa dimulai di wilayah yang dijajah negara lain.'), { status: 400 });
      }
      const existing = await t.one('SELECT * FROM war_support WHERE region_id = ? AND citizen_id = ?', [region_id, c.id]);
      if (existing) throw Object.assign(new Error('Kamu sudah mendukung pemberontakan di wilayah ini.'), { status: 400 });
      const cost = reg.name === REBEL_CAPITAL_NAME ? REBEL_COST_CAPITAL : REBEL_COST; // ibu kota lebih mahal
      const active = await t.one("SELECT * FROM wars WHERE region_id = ? AND status = 'active'", [region_id]);
      if (active) throw Object.assign(new Error('Sudah ada perang aktif di wilayah ini.'), { status: 400 });
      const upd = await t.run('UPDATE citizens SET gold = gold - ? WHERE id = ? AND gold >= ?', [cost, c.id, cost]);
      if (!upd.changes) throw Object.assign(new Error(`Dukung pemberontakan butuh ${cost} emas (hangus).`), { status: 400 });
      const ins = await t.run('INSERT INTO war_support (region_id, citizen_id) VALUES (?,?) ON CONFLICT DO NOTHING RETURNING region_id', [region_id, c.id]);
      if (!ins.changes) throw Object.assign(new Error('Kamu sudah mendukung pemberontakan di wilayah ini.'), { status: 400 });
      const count = await t.one('SELECT COUNT(*) AS n FROM war_support WHERE region_id = ?', [region_id]);
      let warStarted = false;
      if (Number(count.n) >= 5) {
        // Pembela = negara PENJAJAH (wilayah dijajah — pemberontakan ini
        // jenis 'liberation'); bila bukan jajahan, pembelanya nama negara
        // pemilik / panglima perang / 'Pembela <Wilayah>' seperti dulu.
        const ownerCountry = reg.country_id ? await t.one('SELECT name FROM country WHERE id = ?', [reg.country_id]) : null;
        const occupier = reg.occupied_by ? await t.one('SELECT name FROM country WHERE id = ?', [reg.occupied_by]) : null;
        const warlord = reg.controller === 'pemberontak' && reg.controller_id
          ? await t.one('SELECT u.username FROM citizens ci JOIN users u ON u.id = ci.user_id WHERE ci.id = ?', [reg.controller_id])
          : null;
        const defenderLabel = occupier ? countryDisplayName(occupier) : warlord?.username || (ownerCountry ? countryDisplayName(ownerCountry) : `Pembela ${reg.name}`);
        const kind = reg.occupied_by ? 'liberation' : 'rebellion';
        await t.run(
          `INSERT INTO wars (name, region_id, attacker_label, defender_label, kind, defender_country_id, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?) RETURNING id`,
          [`Pemberontakan ${reg.name}`, region_id, `Pemberontak ${reg.name}`, defenderLabel, kind, reg.occupied_by || null, Date.now() + WAR_DURATION_MS, Date.now()]);
        await t.run('DELETE FROM war_support WHERE region_id = ?', [region_id]);
        warStarted = true;
      }
      return { supporters: Number(count.n), warStarted };
    });
    res.json({ ok: true, ...result });
  }));

  // ---------- KONVOI ----------
  app.get('/api/convoy', authRequired, citizenRequired, r(async (req, res) => {
    const c = req.citizen;
    const slots = convoySlotsFor(c);
    const rows = await sql('SELECT * FROM convoys WHERE citizen_id = ? ORDER BY slot', [c.id]);
    // Jumlah bahan yang dimiliki per resep (tiket #20): UI menampilkan
    // "punya X / butuh Y" sebelum membangun.
    // v7.0.52 (fix #84): hitung NILAI SUBSTITUSI, bukan hanya stok T1 —
    // bahan tingkat atas menggantikan setingkat (aturan v7.0.16: 1× T+1
    // = 2× T1, dst., komoditas sama). Sebelumnya pemain dengan Batu Bara
    // T2 ×14 melihat "BATU BARA 0/20" padahal nilainya 28.
    const inv = await sql('SELECT i.qty, i.tier, c.name FROM inventory i JOIN commodities c ON c.id = i.commodity_id WHERE i.citizen_id = ? AND i.tier >= 1', [c.id]);
    const ownedByName = {};
    for (const row of inv) (ownedByName[row.name] ||= []).push(row);
    const owned = Object.fromEntries(Object.entries(ownedByName).map(([name, rows]) => [name, substitutableValue(rows, 1)]));
    const buildings = CONVOY_BUILDINGS.map((b) => ({
      ...b,
      cost: b.cost.map((it) => ({ ...it, owned: owned[it.name] || 0 })),
    }));
    // nextSlotLevel (#86): ambang level berikutnya yang memberi +1 slot
    // (null bila sudah melewati semua ambang) — ditampilkan di halaman
    // konvoi supaya pemain tahu kapan slot berikutnya terbuka.
    res.json({ slots, used: rows.length, convoys: rows, buildings, nextSlotLevel: nextConvoySlotLevel(c) });
  }));

  app.post('/api/convoy/build', authRequired, citizenRequired, r(async (req, res) => {
    const { building } = req.body || {};
    const def = CONVOY_BUILDINGS.find((b) => b.type === building);
    if (!def) return res.status(400).json({ error: 'Bangunan tidak dikenal.' });
    const c = req.citizen;
    const slots = convoySlotsFor(c);
    // Biaya BAHAN (tiket #20 LIO, v3.1.0) — bukan lagi 10 emas. Atomik:
    // kunci baris warga, cek slot + cek SEMUA bahan dulu, baru potong
    // semuanya; bila satu bahan kurang, tidak ada yang terpotong.
    const convoyId = await tx(async (t) => {
      await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [c.id]);
      const existing = await t.sql('SELECT * FROM convoys WHERE citizen_id = ?', [c.id]);
      // Pesan "slot penuh" dinamis (#86): pemain yang SUDAH Premium jangan
      // disuruh beli Premium lagi — sebutkan ambang level berikutnya saja.
      // Pemain non-Premium tetap mendapat pesan lama (naik level / Premium).
      if (existing.length >= slots) {
        const isPremium = (c.premium_until || 0) > Date.now();
        const nextLv = nextConvoySlotLevel(c);
        const msg = isPremium
          ? (nextLv ? `Slot konvoi penuh. Slot berikutnya di Level ${nextLv}.` : 'Slot konvoi penuh. Semua slot konvoi sudah terpakai.')
          : 'Slot konvoi penuh. Naik level / Premium untuk slot tambahan.';
        throw Object.assign(new Error(msg), { status: 400 });
      }
      if (existing.some((x) => x.building === building)) throw Object.assign(new Error('Satu bangunan per jenis dalam satu waktu.'), { status: 400 });
      const missing = [];
      const items = [];
      for (const it of def.cost) {
        const com = await t.one('SELECT * FROM commodities WHERE name = ?', [it.name]);
        if (!com) throw Object.assign(new Error(`Bahan ${it.name} tidak dikenal.`), { status: 500 });
        // v7.0.52 (fix #84): seperti produksi (v7.0.16), bahan tingkat
        // atas menggantikan setingkat (1× T+1 = 2× T1, dst., komoditas
        // sama) — pakai setingkat dulu, baru tingkat atas; konsumsi
        // unit utuh, kelebihan nilai hangus. Sebelumnya hanya stok T1
        // yang dihitung, jadi Batu Bara T2 ×14 pun ditolak bangun.
        const rows = await t.sql('SELECT * FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier >= 1 ORDER BY tier', [c.id, com.id]);
        const value = substitutableValue(rows, 1);
        if (value < it.qty) missing.push(`${it.name} ${value}/${it.qty}`);
        items.push({ com, plan: planTierSubstitution(it.qty, rows, 1), qty: it.qty });
      }
      if (missing.length) throw Object.assign(new Error(`Bahan tidak cukup: ${missing.join(', ')}.`), { status: 400 });
      for (const it of items) {
        if (!it.plan.covered) throw Object.assign(new Error('Bahan tidak cukup.'), { status: 400 });
        for (const p of it.plan.plan) {
          const ok = await takeItem(c.id, it.com.id, p.tier, p.units, t);
          if (!ok) throw Object.assign(new Error('Bahan tidak cukup.'), { status: 400 });
        }
      }
      const slot = existing.length;
      const cv = await t.run('INSERT INTO convoys (citizen_id, slot, building, region_id, expires_at, created_at) VALUES (?,?,?,?,?,?) RETURNING id',
        [c.id, slot, building, c.region_id, Date.now() + 7 * DAY_MS, Date.now()]);
      return cv.id;
    });
    res.json({ ok: true, convoyId });
  }));

  app.post('/api/convoy/demolish', authRequired, citizenRequired, r(async (req, res) => {
    const { id } = req.body || {};
    const cv = await one('SELECT * FROM convoys WHERE id = ? AND citizen_id = ?', [id, req.citizen.id]);
    if (!cv) return res.status(404).json({ error: 'Konvoi tidak ditemukan.' });
    await run('DELETE FROM convoys WHERE id = ?', [id]);
    res.json({ ok: true });
  }));

  // ---------- TOKO & DUNIA ----------
  app.get('/api/shop', authRequired, r(async (req, res) => {
    res.json({ packages: SHOP_PACKAGES, premium: SHOP_PREMIUM, perks: PREMIUM_PERKS, boosts: SHOP_BOOSTS, goldPacks: SHOP_GOLD_PACKS, topupProducts: SHOP_TOPUP_PRODUCTS.map((p) => ({ id: p.id, kind: p.kind, name: p.name, price: p.price })), boostMaxLevel: SHOP_BOOST_MAX_LEVEL, waUrl: WA_TOPUP_URL });
  }));

  // ---------- BELI PREMIUM PAKAI EMAS (v6.0.10) ----------
  // POST /api/shop/premium-gold { days }: harga FLAT 100 emas/hari
  // (PREMIUM_GOLD_PER_DAY), minimal 1 hari, tanpa diskon. Potong emas +
  // perpanjang premium (dari max(sekarang, premium_until) + days hari)
  // dalam SATU transaksi — gagal bila emas kurang, days < 1, atau total
  // Premium melewati cap 365 hari. Potongan emas memakai UPDATE bersyarat
  // (gold >= cost) + cek changes supaya dua request paralel tidak bisa
  // menghabiskan emas yang sama dua kali. Pembelian dicatat di
  // premium_sales (kind 'gold') untuk kartu admin "Premium Laku Hari Ini".
  app.post('/api/shop/premium-gold', authRequired, citizenRequired, r(async (req, res) => {
    const days = Math.floor(Number(req.body?.days) || 0);
    if (!Number.isSafeInteger(days) || days < 1) return res.status(400).json({ error: 'Jumlah hari harus minimal 1.' });
    const now = Date.now();
    const cost = PREMIUM_GOLD_PER_DAY * days;
    const result = await tx(async (t) => {
      const row = await t.one(forUpdate('SELECT c.gold, c.user_id, u.premium_until FROM citizens c JOIN users u ON u.id = c.user_id WHERE c.id = ?'), [req.citizen.id]);
      if (!row) throw Object.assign(new Error('Warga tidak ditemukan.'), { status: 404 });
      if (Number(row.gold) < cost) throw Object.assign(new Error(`Emas tidak cukup — butuh ${cost} emas untuk ${days} hari Premium.`), { status: 400 });
      const until = Math.max(now, Number(row.premium_until) || 0) + days * DAY_MS;
      if (until - now > PREMIUM_MAX_TOTAL_DAYS * DAY_MS) throw Object.assign(new Error(`Total Premium maksimal ${PREMIUM_MAX_TOTAL_DAYS} hari — kurangi jumlah harinya.`), { status: 400 });
      const upd = await t.run('UPDATE citizens SET gold = gold - ? WHERE id = ? AND gold >= ?', [cost, req.citizen.id, cost]);
      if (!upd.changes) throw Object.assign(new Error('Emas tidak cukup.'), { status: 400 });
      await t.run('UPDATE users SET premium_until = ? WHERE id = ?', [until, row.user_id]);
      await t.run("INSERT INTO premium_sales (user_id, days, gold_paid, kind, created_at) VALUES (?,?,?, 'gold', ?)", [row.user_id, days, cost, now]);
      return { until };
    });
    res.json({ ok: true, days, goldPaid: cost, premium_until: result.until });
  }));

  // ---------- PEMENUHAN TOP-UP KATALOG (v7.0.83, perintah pemilik 3 Des 2026: SEMUA) ----------
  // SATU endpoint umum untuk SEMUA produk top-up uang asli di registry
  // SHOP_TOPUP_PRODUCTS (paket, durasi Premium, boost level/XP, paket
  // emas) — kecuali Brutal Mode yang punya endpoint sendiri
  // (POST /api/shop/brutal-mode, agen lain; product_id 'brutal-mode'
  // DITOLAK di sini dengan pesan pengarah, bukan diduplikasi).
  // Alur yang sama seperti pemenuhan Brutal Mode: pemain pesan lewat
  // WhatsApp di #/shop (QRIS, manual — sama seperti paket Premium),
  // ADMIN memverifikasi pembayaran lalu memenuhi lewat endpoint ini
  // (tombol "Penuhi Top-Up" di kartu pemain #/admin). Endpoint ini
  // ADMIN-ONLY — bila pemain bisa memanggilnya langsung, semua produk
  // toko jadi gratis. Efek + catatan leaderboard top-up + jejak
  // shop_purchases + log admin + notifikasi ke pemain, dalam SATU
  // transaksi dengan perubahan efek — tidak bisa setengah jalan.
  // ATURAN MENTOK LEVEL 10 (pemilik, 3 Des 17:46 WIB): produk boost
  // TIDAK BOLEH menaikkan pemain di atas Level 10 — efek yang melewati
  // ambang dipotong tepat di Level 10 (xp 0), dan pemain yang sudah
  // Level >= 10 ditolak 400 (tanpa efek, tanpa catatan). Efek boost
  // TIDAK memberi emas level-up / payout referral / kronik (pola
  // Brutal Mode): yang dibeli = yang didapat. Produk boost-level
  // (once: true) SEKALI beli per akun — dicek di shop_purchases di
  // dalam transaksi sesudah kunci baris warga (forUpdate), jadi dua
  // pemenuhan paralel untuk pemain yang sama hanya satu yang lolos.
  app.post('/api/shop/fulfill', authRequired, adminOnly, r(async (req, res) => {
    const targetUserId = Number(req.body?.user_id);
    const productId = String(req.body?.product_id || '').trim();
    if (productId === 'brutal-mode') return res.status(400).json({ error: 'Brutal Mode dipenuhi lewat POST /api/shop/brutal-mode, bukan endpoint ini.' });
    if (!Number.isSafeInteger(targetUserId) || targetUserId < 1) return res.status(404).json({ error: 'Pemain tidak ditemukan.' });
    const product = shopTopupProduct(productId);
    if (!product) return res.status(404).json({ error: 'Produk toko tidak ditemukan.' });
    const target = await one('SELECT u.id AS user_id, u.username, u.premium_until, c.id AS citizen_id, c.level, c.xp, c.gold FROM users u JOIN citizens c ON c.user_id = u.id WHERE u.id = ?', [targetUserId]);
    if (!target) return res.status(404).json({ error: 'Pemain tidak ditemukan.' });
    const now = Date.now();
    const result = await tx(async (t) => {
      const c = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [target.citizen_id]);
      if (!c) throw Object.assign(new Error('Pemain tidak ditemukan.'), { status: 404 });
      if (product.once) {
        const bought = await t.one('SELECT id FROM shop_purchases WHERE user_id = ? AND product_id = ?', [target.user_id, product.id]);
        if (bought) throw Object.assign(new Error(`${product.name} hanya bisa dibeli sekali per akun — pemain ini sudah pernah membelinya.`), { status: 400 });
      }
      const oldLevel = Number(c.level);
      const oldGold = Number(c.gold);
      let effect = '';
      let premiumUntil = Number(target.premium_until) || 0;
      let level = oldLevel;
      let xp = Number(c.xp) || 0;
      let gold = oldGold;
      if (product.kind === 'package' || product.kind === 'premium') {
        const months = Number(product.premiumMonths) || 0;
        if (months > 0) {
          premiumUntil = Math.max(now, premiumUntil) + months * 30 * DAY_MS;
          await t.run('UPDATE users SET premium_until = ? WHERE id = ?', [premiumUntil, target.user_id]);
          await t.run("INSERT INTO premium_sales (user_id, days, gold_paid, kind, created_at) VALUES (?,?,0,'manual',?)", [target.user_id, months * 30, now]);
        }
        if (Number(product.gold) > 0) {
          gold = oldGold + Number(product.gold);
          await t.run('UPDATE citizens SET gold = ? WHERE id = ?', [gold, c.id]);
        }
        effect = months > 0 && Number(product.gold) > 0
          ? `Premium ${months} bulan + ${Number(product.gold)} emas`
          : months > 0 ? `Premium ${months} bulan` : `${Number(product.gold)} emas`;
      } else if (product.kind === 'gold') {
        gold = oldGold + Number(product.gold);
        await t.run('UPDATE citizens SET gold = ? WHERE id = ?', [gold, c.id]);
        effect = `${Number(product.gold)} emas`;
      } else if (product.kind === 'boost-xp') {
        if (oldLevel >= SHOP_BOOST_MAX_LEVEL) throw Object.assign(new Error(`Pemain sudah Level ${oldLevel} — produk boost mentok Level ${SHOP_BOOST_MAX_LEVEL} dan tidak bisa menaikkan pemain di atas itu.`), { status: 400 });
        const r2 = boostXpResult(oldLevel, xp, Number(product.xp));
        level = r2.level; xp = r2.xp;
        await t.run('UPDATE citizens SET level = ?, xp = ? WHERE id = ?', [level, xp, c.id]);
        effect = `+${r2.xpApplied} XP (Level ${oldLevel} → ${level}${r2.capped ? ', mentok Level 10' : ''})`;
      } else if (product.kind === 'boost-level') {
        if (oldLevel >= SHOP_BOOST_MAX_LEVEL) throw Object.assign(new Error(`Pemain sudah Level ${oldLevel} — produk boost mentok Level ${SHOP_BOOST_MAX_LEVEL} dan tidak bisa menaikkan pemain di atas itu.`), { status: 400 });
        const r2 = boostLevelResult(oldLevel, Number(product.levels));
        level = r2.level; xp = 0;
        await t.run('UPDATE citizens SET level = ?, xp = 0 WHERE id = ?', [level, c.id]);
        effect = `Level ${oldLevel} → ${level} (+${r2.levelsGained} level${r2.capped ? ', mentok Level 10' : ''})`;
      } else {
        throw Object.assign(new Error('Jenis produk tidak dikenal.'), { status: 400 });
      }
      await t.run('INSERT INTO shop_purchases (user_id, product_id, price_rp, created_at) VALUES (?,?,?,?)', [target.user_id, product.id, product.price, now]);
      await t.run('INSERT INTO leaderboards (kind, name, amount_rp, note, created_at, updated_at) VALUES (?,?,?,?,?,?)', ['topup', target.username, product.price, `${product.name} — ${effect}`, now, now]);
      await logAction(t, req.userId, target.user_id, 'shop_fulfill', `Top-up ${product.name} (Rp${product.price}) dipenuhi: ${effect}`);
      await notifyCitizen(t, c.id, '🛍️ Pembelianmu diterima!', `Pembelian ${product.name} diterima — ${effect}. Terima kasih sudah mendukung Parlementer!`);
      return { oldLevel, oldGold, level, xp, gold, premiumUntil, effect };
    });
    res.json({ ok: true, user_id: target.user_id, product_id: product.id, name: product.name, price: product.price, kind: product.kind, effect: result.effect, old_level: result.oldLevel, level: result.level, xp: result.xp, gold: result.gold, premium_until: result.premiumUntil });
  }));

  // ---------- KESEHATAN API (v5.7.14, inovasi backend Lane 1) ----------
  // Endpoint publik tanpa login — dipakai monitoring/uptime check (VPS,
  // status page) untuk memastikan server + database hidup tanpa harus
  // login atau memuat halaman game. Pola "ping" ala API NationStates
  // (shard `ping`: 1 bila API hidup) + endpoint status publik ala Torn:
  // hanya-baca, tanpa data pemain, tanpa secret, tanpa efek samping.
  // Bila DB tidak merespons → 503 agar monitor langsung tahu server
  // tidak sehat (bukan 200 palsu). Dikecualikan dari penjaga banned di
  // src/app.js (sama seperti /api/world) supaya selalu menjawab.
  app.get('/api/health', r(async (req, res) => {
    let dbOk = false;
    try { const row = await one('SELECT 1 AS ok'); dbOk = Number(row?.ok) === 1; } catch {}
    const body = { ok: dbOk, version: VERSION, uptimeSeconds: Math.floor(process.uptime()), db: dbOk ? 'ok' : 'error' };
    if (!dbOk) return res.status(503).json(body);
    res.json(body);
  }));

  // Cache /api/world 30 detik (Tahap 5 — lag): isinya (hari, populasi,
  // jumlah wilayah, jumlah online) berubah lambat — populasi hanya berubah
  // saat ada pendaftaran/perjalanan, dan angka online ikut ter-cache 30
  // detik (jendela 5 menit, jadi tetap segar). Di serverless, cache per
  // instance ini menghemat 3-4 query DB di setiap panggilan saat instance
  // masih hangat.
  // Data per pemain (ME, chat) TIDAK di-cache — hanya data dunia bersama.
  let worldCache = null;
  let worldCacheAt = 0;
  app.get('/api/world', r(async (req, res) => {
    const now = Date.now();
    if (worldCache && now - worldCacheAt < 30 * 1000) return res.json(worldCache);
    // v5.7.17 (halaman macet): saat cache dingin, 15 query di bawah ini
    // DULU jalan berurutan — total waktunya = jumlah semuanya (di server
    // yang sedang lambat, 1-2 detik). Query-query ini saling bebas, jadi
    // dijalankan PARALEL (Promise.all; pool Postgres aman untuk query
    // bersamaan, SQLite tetap benar karena query-nya sinkron berurutan).
    // Total waktu dingin kini = query paling lambat, bukan jumlahnya.
    const [world, population, regions, countries, regionsOwned, activeFronts, warsTotal, tx24h, frontRow, warRows, elRows, txRows, artRows, lastTx, onlineCount, activeToday] = await Promise.all([
      one('SELECT * FROM world WHERE id = 1'),
      one('SELECT COUNT(*) AS n FROM citizens'),
      one('SELECT COUNT(*) AS n FROM regions'),
      one('SELECT COUNT(*) AS n FROM country'),
      one('SELECT COUNT(*) AS n FROM regions WHERE country_id IS NOT NULL'),
      one("SELECT COUNT(*) AS n FROM wars WHERE status = 'active'"),
      one('SELECT COUNT(*) AS n FROM wars'),
      one('SELECT COUNT(*) AS n FROM market_tx WHERE created_at > ?', [now - 24 * 60 * 60 * 1000]),
      // Front paling sengit: perang aktif dengan skor gabungan tertinggi
      // (seri → yang terbaru). Semua perang lahir dari pemberontakan
      // (POST /api/regions/rebel), jadi tipenya selalu PEMBERONTAKAN.
      one(`SELECT w.name, w.attacker_label, w.defender_label, w.score_a, w.score_d, w.ends_at, w.created_at, r.name AS region_name FROM wars w JOIN regions r ON r.id = w.region_id WHERE w.status = 'active' ORDER BY (w.score_a + w.score_d) DESC, w.created_at DESC LIMIT 1`),
      sql(`SELECT w.attacker_label, w.defender_label, r.name AS region_name, w.created_at FROM wars w JOIN regions r ON r.id = w.region_id ORDER BY w.created_at DESC LIMIT 2`),
      sql(`SELECT e.type, e.status, COALESCE(c.name, 'Belum Dinamai') AS country_name, e.created_at FROM elections e LEFT JOIN country c ON c.id = e.country_id WHERE e.country_id IS NOT NULL ORDER BY e.created_at DESC LIMIT 2`),
      sql(`SELECT t.qty, t.created_at, co.name AS commodity, u.username AS buyer FROM market_tx t JOIN commodities co ON co.id = t.commodity_id JOIN citizens c ON c.id = t.buyer_id JOIN users u ON u.id = c.user_id ORDER BY t.created_at DESC LIMIT 2`),
      sql(`SELECT a.title, n.name AS paper, a.created_at FROM articles a JOIN newspapers n ON n.id = a.newspaper_id ORDER BY a.created_at DESC LIMIT 2`),
      // Transaksi pasar terakhir (kutipan "BURSA" di pilar ekonomi).
      one(`SELECT t.qty, t.created_at, co.name AS commodity FROM market_tx t JOIN commodities co ON co.id = t.commodity_id ORDER BY t.created_at DESC LIMIT 1`),
      countOnline(),
      // v8.0.49 (Lane 8): countActiveToday() masuk batch paralel — DULU
      // di-await terpisah sesudah batch, menambah 1 round-trip. Sekaligus
      // perbaiki hitung online GANDA: onlineCount DULU dihitung di batch
      // ini TAPI dihitung ulang di objek worldCache di bawah (2 query
      // identik per cache dingin) — kini pakai nilai batch ini.
      countActiveToday(),
    ]);
    const day = world?.day || 1;
    // v5.1.0 (rombak landing ala Parlementum): angka + kabar dunia LIVE
    // untuk landing — SEMUA dihitung dari DB, tanpa angka karangan.
    const front = frontRow ? { type: 'PEMBERONTAKAN', name: frontRow.name, region: frontRow.region_name, attacker: frontRow.attacker_label, defender: frontRow.defender_label, scoreA: frontRow.score_a, scoreD: frontRow.score_d, endsAt: frontRow.ends_at } : null;
    // Kabar langsung: peristiwa nyata terbaru dari perang, pemilu,
    // transaksi pasar, dan artikel pers (maks 6, terbaru dulu).
    const feed = [];
    for (const x of warRows) feed.push({ icon: '⚔️', text: `Perang di ${x.region_name} — ${x.attacker_label} melawan ${x.defender_label}`, at: x.created_at });
    for (const x of elRows) {
      const typeLabel = x.type === 'president' ? 'Presiden' : x.type === 'parliament' ? 'Parlemen' : x.type;
      const st = x.status === 'open' ? 'sedang berlangsung' : x.status === 'closed' ? 'selesai' : 'dijadwalkan';
      feed.push({ icon: '🏛️', text: `Pemilu ${typeLabel} di ${x.country_name || 'dunia'} ${st}`, at: x.created_at });
    }
    for (const x of txRows) feed.push({ icon: '🛒', text: `${x.buyer} membeli ${x.qty}× ${x.commodity} di pasar`, at: x.created_at });
    for (const x of artRows) feed.push({ icon: '📰', text: `${x.paper} menerbitkan “${x.title}”`, at: x.created_at });
    feed.sort((a, b) => b.at - a.at);
    const lastTrade = lastTx ? { qty: lastTx.qty, commodity: lastTx.commodity, at: lastTx.created_at } : null;
    // Event dunia minggu ini (Tahap 6) — publik, supaya landing + dashboard
    // bisa menampilkan event yang sedang berlaku tanpa login. v5.7.5:
    // sertakan juga hari berakhirnya + event berikutnya (sama seperti /api/me).
    // v8.0.36: sertakan juga siklus 6 minggu (worldEventCycle).
    worldCache = { version: VERSION, day, population: Number(population.n), regions: Number(regions.n), countries: Number(countries.n), onlineCount, activeToday, event: { ...worldEventFor(day), endsDay: worldEventEndsDay(day), next: worldEventNext(day), cycle: worldEventCycle(day) }, regionsOwned: Number(regionsOwned.n), activeFronts: Number(activeFronts.n), warsTotal: Number(warsTotal.n), tx24h: Number(tx24h.n), front, feed: feed.slice(0, 6), lastTrade };
    worldCacheAt = now;
    res.json(worldCache);
  }));

  // ---------- STATISTIK DUNIA (UI batch 2, ala Parlamentum) ----------
  // Semua angka dihitung langsung dari DB — tanpa data palsu. Definisi:
  // - perang diumumkan: jumlah perang (wars) — semua perang di dunia ini
  //   lahir dari pemberontakan (POST /api/regions/rebel).
  // - pemberontakan: jumlah dukungan pemberontakan AKTIF saat ini
  //   (war_support); baris dukungan dihapus begitu perang dimulai, jadi
  //   ini bukan duplikat hitungan perang.
  // - kerusakan: total damage dari war_attacks; senjata digunakan: jumlah
  //   serangan (1 senjata per serangan).
  // - bangunan berdiri: konvoi yang masih aktif (expires_at > sekarang).
  // - kontrak disepakati: transaksi pasar (market_tx) — sama seperti
  //   halaman KONTRAK: tiap pembelian di pasar tercatat sebagai kontrak.
  // - warga terbanyak: dihitung per WILAYAH (pasca-redesain dunia, negara
  //   dibentuk pemain; wilayah tanpa negara tetap dihitung).
  app.get('/api/stats', authRequired, citizenRequired, r(async (req, res) => {
    // v8.0.49 (Lane 8, optimasi): 18 query di bawah ini DULU jalan
    // berurutan — total waktunya = jumlah semuanya (pola yang sama seperti
    // /api/world sebelum v5.7.17). Query-query ini saling bebas, jadi
    // dijalankan PARALEL (Promise.all; pool Postgres aman untuk query
    // bersamaan, SQLite tetap benar karena query-nya sinkron berurutan).
    // Total waktu kini = query paling lambat, bukan jumlahnya. Bentuk
    // respons TIDAK berubah — hanya urutan eksekusi.
    const [warsTotal, warsActive, rebelRows, dmg, buildings, articles, papers, contracts, partiesN, companiesN, population, regionsN, countriesN, freeRegions, topLevel, topRegions, topParties, myRegion] = await Promise.all([
      one('SELECT COUNT(*) AS n FROM wars'),
      one("SELECT COUNT(*) AS n FROM wars WHERE status = 'active'"),
      sql('SELECT region_id FROM war_support'),
      one('SELECT COALESCE(SUM(damage), 0) AS total, COUNT(*) AS attacks FROM war_attacks'),
      one('SELECT COUNT(*) AS n FROM convoys WHERE expires_at > ?', [Date.now()]),
      one('SELECT COUNT(*) AS n FROM articles'),
      one('SELECT COUNT(*) AS n FROM newspapers'),
      one('SELECT COUNT(*) AS n FROM market_tx'),
      one('SELECT COUNT(*) AS n FROM parties'),
      one('SELECT COUNT(*) AS n FROM companies'),
      one('SELECT COUNT(*) AS n FROM citizens'),
      one('SELECT COUNT(*) AS n FROM regions'),
      one('SELECT COUNT(*) AS n FROM country'),
      one('SELECT COUNT(*) AS n FROM regions WHERE country_id IS NULL'),
      // "PEMIMPIN TIAP DAFTAR" mengikuti KEWARGANEGARAAN (home_region_id):
      // Level Tertinggi menampilkan wilayah asal + negara asal pemain.
      // v6.0.27: akun ADMIN dikecualikan dari semua daftar warga (topLevel,
      // full=level) — filter di SQL. v7.0.7: akun
      // CUSTOMER SERVICE (is_cs_agent) juga dikecualikan, pola yang sama.
      // Bot defense bagian 2: akun TER-BAN juga dikecualikan (topLevel,
      // full=level, dan hitungan warga wilayah / anggota partai) — bot yang
      // di-ban tidak boleh muncul di daftar publik mana pun.
      // Daftar wilayah / partai + angka dunia adalah agregat, bukan peringkat warga.
      sql(`SELECT u.username, c.title, c.level, c.xp, c.last_seen_at, r.name AS region_name, CASE WHEN r.country_id IS NULL THEN NULL ELSE COALESCE(co.name, 'Belum Dinamai') END AS country_name
      FROM citizens c JOIN users u ON u.id = c.user_id JOIN regions r ON r.id = c.home_region_id
      LEFT JOIN country co ON co.id = r.country_id WHERE u.is_admin = 0 AND u.is_cs_agent = 0 AND u.is_banned = 0 ORDER BY c.level DESC, c.xp DESC LIMIT 3`)
        // Status online per warga (v4.3.0, saran LIO): tiap baris membawa
        // flag online + label siap tampil, seperti /api/profile.
        .then((rows) => rows.map((x) => ({ ...x, ...onlineStatus(x.last_seen_at) }))),
      sql(`SELECT r.id, r.name, r.type, COUNT(CASE WHEN u.is_banned = 0 THEN c.id END) AS citizens, CASE WHEN r.country_id IS NULL THEN NULL ELSE COALESCE(co.name, 'Belum Dinamai') END AS country_name
      FROM regions r LEFT JOIN citizens c ON c.home_region_id = r.id LEFT JOIN users u ON u.id = c.user_id LEFT JOIN country co ON co.id = r.country_id
      GROUP BY r.id, r.name, r.type, co.name ORDER BY citizens DESC, r.name ASC LIMIT 3`),
      sql(`SELECT p.id, p.name, p.tag, COUNT(CASE WHEN u.is_banned = 0 THEN pm.citizen_id END) AS members
      FROM parties p LEFT JOIN party_members pm ON pm.party_id = p.id LEFT JOIN citizens c ON c.id = pm.citizen_id LEFT JOIN users u ON u.id = c.user_id
      GROUP BY p.id, p.name, p.tag ORDER BY members DESC, p.name ASC LIMIT 3`),
      // Kartu wilayahku (dashboard): skor kota, peringkat, infrastruktur,
      // kapasitas, bonus sumber daya, dukungan pemberontakan aktif.
      one(`SELECT r.*, CASE WHEN r.country_id IS NULL THEN NULL ELSE COALESCE(c.name, 'Belum Dinamai') END AS country_name,
      (SELECT COUNT(*) FROM citizens WHERE home_region_id = r.id) AS population,
      (SELECT COUNT(*) FROM companies WHERE region_id = r.id) AS companies,
      (SELECT COUNT(*) FROM war_support WHERE region_id = r.id) AS rebellion
      FROM regions r LEFT JOIN country c ON c.id = r.country_id WHERE r.id = ?`, [req.citizen.region_id]),
    ]);
    // Batch ke-2 — bergantung pada myRegion (skor + negara wilayahku).
    const [rankRow, warActive, mySupport, myCountryCitizens] = await Promise.all([
      one('SELECT COUNT(*) AS n FROM regions WHERE city_score > ?', [myRegion.city_score]),
      one("SELECT COUNT(*) AS n FROM wars WHERE region_id = ? AND status = 'active'", [req.citizen.region_id]),
      one('SELECT COUNT(*) AS n FROM war_support WHERE region_id = ? AND citizen_id = ?', [req.citizen.region_id, req.citizen.id]),
      myRegion.country_id
        ? one('SELECT COUNT(*) AS n FROM citizens c JOIN regions r ON r.id = c.home_region_id WHERE r.country_id = ?', [myRegion.country_id])
        : Promise.resolve({ n: 0 }),
    ]);
    // Daftar lengkap (?full=level|regions|parties, maks 50) untuk LIHAT SEMUA.
    const full = req.query.full;
    let fullList = null;
    if (full === 'level') {
      // (v7.0.23, fix LIO 29 Nov 2026 — "pendiri x ambassador" hilang saat
      // LIHAT SEMUA diklik): SELECT ini WAJIB membawa c.title, sama seperti
      // topLevel di atas. Sebelumnya title tidak ikut ter-select sehingga
      // titleTag(x.title) di levelRows merender kosong di daftar lengkap —
      // gelar pemain (mis. "Pendiri") hilang dari daftar yang diperluas.
      fullList = (await sql(`SELECT u.username, c.title, c.level, c.xp, c.last_seen_at, r.name AS region_name, CASE WHEN r.country_id IS NULL THEN NULL ELSE COALESCE(co.name, 'Belum Dinamai') END AS country_name
        FROM citizens c JOIN users u ON u.id = c.user_id JOIN regions r ON r.id = c.home_region_id
        LEFT JOIN country co ON co.id = r.country_id WHERE u.is_admin = 0 AND u.is_cs_agent = 0 AND u.is_banned = 0 ORDER BY c.level DESC, c.xp DESC LIMIT 50`))
        .map((x) => ({ ...x, ...onlineStatus(x.last_seen_at) }));
    } else if (full === 'regions') {
      fullList = await sql(`SELECT r.id, r.name, r.type, COUNT(CASE WHEN u.is_banned = 0 THEN c.id END) AS citizens, CASE WHEN r.country_id IS NULL THEN NULL ELSE COALESCE(co.name, 'Belum Dinamai') END AS country_name
        FROM regions r LEFT JOIN citizens c ON c.home_region_id = r.id LEFT JOIN users u ON u.id = c.user_id LEFT JOIN country co ON co.id = r.country_id
        GROUP BY r.id, r.name, r.type, co.name ORDER BY citizens DESC, r.name ASC LIMIT 50`);
    } else if (full === 'parties') {
      fullList = await sql(`SELECT p.id, p.name, p.tag, COUNT(CASE WHEN u.is_banned = 0 THEN pm.citizen_id END) AS members
        FROM parties p LEFT JOIN party_members pm ON pm.party_id = p.id LEFT JOIN citizens c ON c.id = pm.citizen_id LEFT JOIN users u ON u.id = c.user_id
        GROUP BY p.id, p.name, p.tag ORDER BY members DESC, p.name ASC LIMIT 50`);
    }
    res.json({
      world: {
        wars: Number(warsTotal.n), warsActive: Number(warsActive.n),
        rebellions: rebelRows.length, rebellionRegions: new Set(rebelRows.map((x) => x.region_id)).size,
        damage: Number(dmg.total), weapons: Number(dmg.attacks),
        buildings: Number(buildings.n), articles: Number(articles.n),
        newspapers: Number(papers.n), contracts: Number(contracts.n),
        parties: Number(partiesN.n), companies: Number(companiesN.n),
        population: Number(population.n), regions: Number(regionsN.n),
        countries: Number(countriesN.n), freeRegions: Number(freeRegions.n),
      },
      topLevel, topRegions, topParties, fullList,
      myRegion: { ...myRegion, rank: Number(rankRow.n) + 1, warActive: Number(warActive.n) > 0, mySupport: Number(mySupport.n) > 0, countryCitizens: Number(myCountryCitizens.n) },
    });
  }));
}
