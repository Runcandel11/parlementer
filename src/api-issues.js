// API Dilema Harian (v6.0.6, Squad E — ala NationStates).
// Satu isu kebijakan per hari dunia, dari pool statis DAILY_ISSUES
// (src/game.js); rotasi deterministik (hari-1) % pool, jadi semua warga
// melihat isu yang sama di hari yang sama. Tiap warga boleh memilih
// SEKALI per hari; pilihan memberi emas + XP kecil ke warga dan efek
// kecil ke kas negaranya (bila bernegara).
// Angka efek TIDAK dikirim ke klien — pemain memilih dari isi kebijakan.
import { one, tx, forUpdate, getWorldDay, markChronicleDone } from './db.js';
import { notify } from './api-civic.js';
import { authRequired, citizenRequired } from './util.js';
import { DAILY_ISSUES, issueForDay, xpForLevel, xpMultForLevel } from './game.js';

// Bentuk isu yang dikirim ke klien: tanpa angka efek (gold/xp/
// treasuryGold disembunyikan — lihat game.js).
function publicIssue(issue) {
  return {
    id: issue.id,
    title: issue.title,
    text: issue.text,
    options: issue.options.map((o) => ({ id: o.id, label: o.label, desc: o.desc })),
  };
}

export function registerIssues(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // Isu hari ini + status pilihanku hari ini.
  app.get('/api/issues/today', authRequired, citizenRequired, r(async (req, res) => {
    const day = await getWorldDay();
    const issue = issueForDay(day);
    const pick = await one(
      'SELECT issue_id, option_id, gold, xp, treasury_gold, picked_at FROM issue_picks WHERE citizen_id = ? AND day = ?',
      [req.citizen.id, day]);
    res.json({
      day,
      issue: publicIssue(issue),
      picked: pick ? {
        issueId: pick.issue_id,
        optionId: pick.option_id,
        gold: Number(pick.gold),
        xp: Number(pick.xp),
        treasuryGold: Number(pick.treasury_gold),
        pickedAt: Number(pick.picked_at),
      } : null,
      totalIssues: DAILY_ISSUES.length,
    });
  }));

  // Pilih jawaban isu hari ini. Atomik dalam satu transaksi: cek belum
  // memilih hari ini (UNIQUE(citizen_id, day) sebagai pengaman kedua),
  // catat pilihan, beri emas + XP (dengan naik level seperti addXp di
  // api-core.js), terapkan efek kas negara (dibatasi lantai 0 — kas
  // tidak boleh negatif) + catat di treasury_tx.
  app.post('/api/issues/pick', authRequired, citizenRequired, r(async (req, res) => {
    const { issueId, optionId } = req.body || {};
    const day = await getWorldDay();
    const issue = issueForDay(day);
    if (issueId !== issue.id) {
      return res.status(400).json({ error: 'Isu itu bukan dilema hari ini.' });
    }
    const option = issue.options.find((o) => o.id === optionId);
    if (!option) return res.status(400).json({ error: 'Pilihan tidak dikenal.' });

    const result = await tx(async (t) => {
      const locked = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      if (!locked) throw Object.assign(new Error('Warga tidak ditemukan.'), { status: 400 });
      const already = await t.one('SELECT 1 AS x FROM issue_picks WHERE citizen_id = ? AND day = ?', [locked.id, day]);
      if (already) throw Object.assign(new Error('Kamu sudah menjawab dilema hari ini. Kembali besok.'), { status: 400 });

      // Efek kas negara: hanya bila warga bernegara (negara = negara
      // wilayah domisili, sama seperti getMyCountry di api-civic.js).
      // Negatif dibatasi lantai 0 — kas tidak boleh minus; yang dicatat
      // adalah efek yang BENAR-BENAR diterapkan.
      let treasuryApplied = 0;
      let countryId = null;
      const reg = await t.one('SELECT country_id FROM regions WHERE id = ?', [locked.home_region_id]);
      if (reg?.country_id && option.treasuryGold) {
        const ctry = await t.one(forUpdate('SELECT * FROM country WHERE id = ?'), [reg.country_id]);
        if (ctry) {
          countryId = ctry.id;
          treasuryApplied = option.treasuryGold < 0
            ? -Math.min(-option.treasuryGold, Number(ctry.treasury))
            : option.treasuryGold;
          if (treasuryApplied !== 0) {
            await t.run('UPDATE country SET treasury = treasury + ? WHERE id = ?', [treasuryApplied, ctry.id]);
            await t.run(
              "INSERT INTO treasury_tx (kind, currency, amount, note, country_id, created_at) VALUES ('issue','gold',?,?,?,?)",
              [treasuryApplied, `Dilema harian: ${issue.title} — ${option.label}`, ctry.id, Date.now()]);
          }
        }
      }

      // XP + naik level (cermin addXp api-core.js: xpForLevel = level×100).
      // Boost level 1–9 (v7.0.13): XP digandakan bila level saat memilih
      // < 10 — sama seperti addXp; yang dicatat di issue_picks adalah XP
      // yang BENAR-BENAR diberikan.
      let { level, xp } = locked;
      const xpGain = option.xp * xpMultForLevel(locked.level);
      xp += xpGain;
      const leveled = [];
      while (xp >= xpForLevel(level)) { xp -= xpForLevel(level); level += 1; leveled.push(level); }
      await t.run('UPDATE citizens SET gold = gold + ?, level = ?, xp = ? WHERE id = ?',
        [option.gold, level, xp, locked.id]);
      await t.run(
        'INSERT INTO issue_picks (citizen_id, day, issue_id, option_id, gold, xp, treasury_gold, picked_at) VALUES (?,?,?,?,?,?,?,?)',
        [locked.id, day, issue.id, option.id, option.gold, xpGain, treasuryApplied, Date.now()]);
      return { gold: option.gold, xp: xpGain, treasuryGold: treasuryApplied, countryId, level, xpLeft: xp, leveled, oldLevel: locked.level };
    });

    // Di luar transaksi (seperti addXp): kronik level 5 + notifikasi naik
    // level. Bonus referral Level 3 TIDAK diurus di sini — payout referral
    // tetap cair di addXp berikutnya (shift/latihan/klaim) karena baris
    // referral_pending masih 'pending' sampai saat itu.
    if (result.oldLevel < 5 && result.level >= 5) await markChronicleDone(req.citizen.id, 'level5');
    for (const lv of result.leveled) {
      await notify(req.citizen.id, 'SISTEM', 'Naik Level!', `Selamat! Kamu mencapai Level ${lv}.`);
    }
    res.json({
      ok: true,
      day,
      issueId: issue.id,
      optionId: option.id,
      gold: result.gold,
      xp: result.xp,
      treasuryGold: result.treasuryGold,
      hasCountry: result.countryId !== null,
      level: result.level,
      leveled: result.leveled,
    });
  }));
}
