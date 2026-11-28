// API Proyek Nasional Parlementer (v6.0.0, Squad J): 1 proyek besar per
// negara — mahal, dibiayai iuran sukarela warga, dibangun berhari-hari,
// lalu efeknya aktif untuk seluruh warga negara.
//   Bendungan Raksasa  (+pangan):  +5 Makanan T1/warga/hari (tick harian).
//   Pusat Riset Nasional (+XP):    XP shift & latihan +10% semua warga.
//   Monumen Nasional   (+prestise): klaim harian +5 emas semua warga.
// Alur: presiden/pendiri MULAI proyek (pilih jenis) -> warga IURAN emas /
// Rupiah sampai kedua target tercapai -> status 'building' selama
// buildDays -> 'completed' (efek aktif). Batal hanya saat 'funding',
// iuran dikembalikan penuh ke tiap penyumbang. Jenis yang sudah selesai
// tidak bisa dibangun ulang (efek tidak menumpuk).
import { sql, one, run, tx, forUpdate } from './db.js';
import { authRequired, citizenRequired, fmtRp } from './util.js';
import { getMyCountry, countryDisplayName } from './api-civic.js';
import {
  NATIONAL_PROJECTS, PROJECT_DAM_FOOD_PER_DAY, PROJECT_RESEARCH_XP_MULT,
  PROJECT_MONUMENT_CLAIM_GOLD, DAY_MS,
} from './game.js';

const ACTIVE = "status IN ('funding','building')";

// Selesaikan proyek yang masa bangunnya sudah habis (idempotent).
// Mengembalikan baris proyek yang baru saja selesai (untuk notifikasi).
export async function settleProjects(t, now = Date.now()) {
  const done = await t.sql(
    "SELECT * FROM national_projects WHERE status = 'building' AND completes_at <= ?",
    [now]);
  for (const p of done) {
    await t.run('UPDATE national_projects SET status = ?, completed_at = ? WHERE id = ?',
      ['completed', now, p.id]);
  }
  return done;
}

// Efek proyek SELESAI milik sebuah negara (satu sumber kebenaran —
// dipakai klaim harian, XP shift/latihan, tick pangan, dan halaman Negara).
// Men-settle dulu supaya proyek yang masa bangunnya habis langsung aktif
// tanpa menunggu tick harian.
export async function getCountryProjectEffects(t, countryId, now = Date.now()) {
  const empty = { xpMult: 1, foodPerDay: 0, claimGoldBonus: 0, prestige: 0, completed: [] };
  if (!countryId) return empty;
  await settleProjects(t, now);
  const rows = await t.sql(
    "SELECT kind FROM national_projects WHERE country_id = ? AND status = 'completed'",
    [countryId]);
  const kinds = rows.map((r) => r.kind);
  const eff = { ...empty, completed: kinds };
  for (const kind of kinds) {
    const def = NATIONAL_PROJECTS[kind];
    if (!def) continue;
    eff.prestige += def.prestige;
    if (kind === 'dam') eff.foodPerDay += PROJECT_DAM_FOOD_PER_DAY;
    if (kind === 'research') eff.xpMult = Math.round(eff.xpMult * PROJECT_RESEARCH_XP_MULT * 100) / 100;
    if (kind === 'monument') eff.claimGoldBonus += PROJECT_MONUMENT_CLAIM_GOLD;
  }
  return eff;
}

function projectSummary(p) {
  if (!p) return null;
  const def = NATIONAL_PROJECTS[p.kind] || {};
  return {
    id: p.id, kind: p.kind, name: def.name || p.kind, icon: def.icon || '🏗️',
    desc: def.desc || '', effect: def.effect || '',
    status: p.status, prestige: def.prestige || 0,
    goldTarget: Number(p.gold_target), usdTarget: Number(p.usd_target),
    goldRaised: Number(p.gold_raised), usdRaised: Number(p.usd_raised),
    goldPct: p.gold_target > 0 ? Math.min(100, Math.round((Number(p.gold_raised) / Number(p.gold_target)) * 100)) : 0,
    usdPct: p.usd_target > 0 ? Math.min(100, Math.round((Number(p.usd_raised) / Number(p.usd_target)) * 100)) : 0,
    buildDays: Number(p.build_days),
    startedAt: Number(p.started_at), fundedAt: Number(p.funded_at),
    completesAt: Number(p.completes_at), completedAt: Number(p.completed_at),
  };
}

export function registerProjects(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // Presiden ATAU pendiri (sebelum pemilu pertama, presiden masih kosong —
  // pendiri yang memimpin). Dipakai mulai + batal proyek.
  async function canManage(t, country, citizenId) {
    if (!country) return false;
    if (Number(country.president_id) === Number(citizenId)) return true;
    if (Number(country.founder_id) === Number(citizenId)) return true;
    return false;
  }

  // Ringkasan proyek negaraku: definisi + proyek aktif + yang selesai +
  // iuranku + 5 penyumbang terbesar + prestise + apakah aku bisa memulai.
  app.get('/api/projects', authRequired, citizenRequired, r(async (req, res) => {
    const country = await getMyCountry({ one }, req.citizen);
    const defs = Object.values(NATIONAL_PROJECTS).map((d) => ({
      key: d.key, name: d.name, icon: d.icon, desc: d.desc, effect: d.effect,
      costGold: d.costGold, costUsd: d.costUsd, buildDays: d.buildDays, prestige: d.prestige,
    }));
    if (!country) return res.json({ country: null, defs, active: null, completed: [], mine: { gold: 0, usd: 0 }, top: [], prestige: 0, canStart: false });
    await settleProjects({ one, sql, run });
    const active = await one(
      `SELECT * FROM national_projects WHERE country_id = ? AND ${ACTIVE} ORDER BY created_at DESC LIMIT 1`,
      [country.id]);
    const doneRows = await sql(
      "SELECT * FROM national_projects WHERE country_id = ? AND status = 'completed' ORDER BY completed_at DESC",
      [country.id]);
    const eff = await getCountryProjectEffects({ one, sql, run }, country.id);
    let mine = { gold: 0, usd: 0 };
    let top = [];
    if (active) {
      const m = await one(
        'SELECT COALESCE(SUM(gold),0) AS g, COALESCE(SUM(usd),0) AS u FROM project_contributions WHERE project_id = ? AND citizen_id = ?',
        [active.id, req.citizen.id]);
      mine = { gold: Number(m?.g || 0), usd: Number(m?.u || 0) };
      top = await sql(
        `SELECT u.username, SUM(pc.gold) AS gold, SUM(pc.usd) AS usd FROM project_contributions pc
         JOIN citizens c ON c.id = pc.citizen_id JOIN users u ON u.id = c.user_id
         WHERE pc.project_id = ? GROUP BY pc.citizen_id, u.username ORDER BY gold DESC, usd DESC LIMIT 5`,
        [active.id]);
      top = top.map((t) => ({ username: t.username, gold: Number(t.gold || 0), usd: Number(t.usd || 0) }));
    }
    res.json({
      country: { id: country.id, name: countryDisplayName(country) },
      defs, active: projectSummary(active),
      completed: doneRows.map(projectSummary),
      mine, top, prestige: eff.prestige,
      effects: { xpMult: eff.xpMult, foodPerDay: eff.foodPerDay, claimGoldBonus: eff.claimGoldBonus },
      canStart: await canManage({ one }, country, req.citizen.id),
      isFounder: Number(country.founder_id) === Number(req.citizen.id),
      isPresident: Number(country.president_id) === Number(req.citizen.id),
    });
  }));

  // Mulai proyek: presiden/pendiri, 1 aktif per negara, jenis belum selesai.
  app.post('/api/projects/start', authRequired, citizenRequired, r(async (req, res) => {
    const { kind } = req.body || {};
    const def = NATIONAL_PROJECTS[kind];
    if (!def) return res.status(400).json({ error: 'Jenis proyek tidak dikenal.' });
    const country = await getMyCountry({ one }, req.citizen);
    if (!country) return res.status(400).json({ error: 'Kamu belum bernegara — proyek nasional hanya untuk warga negara.' });
    if (!(await canManage({ one }, country, req.citizen.id))) {
      return res.status(403).json({ error: 'Hanya presiden atau pendiri negara yang bisa memulai proyek nasional.' });
    }
    const out = await tx(async (t) => {
      const lockedCountry = await t.one(forUpdate('SELECT * FROM country WHERE id = ?'), [country.id]);
      if (!lockedCountry) throw Object.assign(new Error('Negaramu tidak ditemukan.'), { status: 400 });
      const busy = await t.one(
        `SELECT id FROM national_projects WHERE country_id = ? AND ${ACTIVE}`, [country.id]);
      if (busy) throw Object.assign(new Error('Negaramu sudah punya proyek aktif — selesaikan dulu sebelum memulai yang baru.'), { status: 400 });
      const done = await t.one(
        "SELECT id FROM national_projects WHERE country_id = ? AND kind = ? AND status = 'completed'",
        [country.id, kind]);
      if (done) throw Object.assign(new Error(`${def.name} sudah pernah dibangun di negaramu — efeknya sudah aktif.`), { status: 400 });
      const ins = await t.run(
        `INSERT INTO national_projects (country_id, kind, status, gold_target, usd_target, gold_raised, usd_raised, build_days, started_by, started_at, created_at)
         VALUES (?,?,?,?,?,0,0,?,?,?,?) RETURNING id`,
        [country.id, kind, 'funding', def.costGold, def.costUsd, def.buildDays, req.citizen.id, Date.now(), Date.now()]);
      return { id: ins.id };
    });
    const row = await one('SELECT * FROM national_projects WHERE id = ?', [out.id]);
    res.json({ ok: true, project: projectSummary(row) });
  }));

  // Iuran sukarela: emas dan/atau Rupiah ke proyek aktif (status funding).
  // Bila kedua target tercapai -> status 'building', masa bangun dimulai.
  app.post('/api/projects/contribute', authRequired, citizenRequired, r(async (req, res) => {
    const gold = Math.floor(Number(req.body?.gold) || 0);
    const usd = Math.floor(Number(req.body?.usd) || 0);
    if ((gold <= 0 && usd <= 0) || gold < 0 || usd < 0) {
      return res.status(400).json({ error: 'Isi jumlah iuran (emas dan/atau Rupiah, lebih dari 0).' });
    }
    const country = await getMyCountry({ one }, req.citizen);
    if (!country) return res.status(400).json({ error: 'Kamu belum bernegara — iuran hanya untuk proyek negaramu.' });
    const out = await tx(async (t) => {
      const locked = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      const project = await t.one(forUpdate(
        `SELECT * FROM national_projects WHERE country_id = ? AND ${ACTIVE} ORDER BY created_at DESC LIMIT 1`),
        [country.id]);
      if (!project) throw Object.assign(new Error('Negaramu tidak punya proyek aktif saat ini.'), { status: 400 });
      if (project.status !== 'funding') throw Object.assign(new Error('Proyek ini sudah didanai penuh — sedang dibangun.'), { status: 400 });
      const goldNeed = Number(project.gold_target) - Number(project.gold_raised);
      const usdNeed = Number(project.usd_target) - Number(project.usd_raised);
      if (gold > goldNeed) throw Object.assign(new Error(`Iuran emas melebihi kebutuhan (sisa ${fmtRp(goldNeed)} emas).`), { status: 400 });
      if (usd > usdNeed) throw Object.assign(new Error(`Iuran Rupiah melebihi kebutuhan (sisa ${fmtRp(usdNeed)}).`), { status: 400 });
      if (gold > 0) {
        const paid = await t.run('UPDATE citizens SET gold = gold - ? WHERE id = ? AND gold >= ?', [gold, locked.id, gold]);
        if (!paid.changes) throw Object.assign(new Error(`Emasmu tidak cukup (punya ${Math.floor(locked.gold)}).`), { status: 400 });
      }
      if (usd > 0) {
        const paid = await t.run('UPDATE citizens SET usd = usd - ? WHERE id = ? AND usd >= ?', [usd, locked.id, usd]);
        if (!paid.changes) throw Object.assign(new Error(`Rupiahmu tidak cukup (punya ${fmtRp(locked.usd)}).`), { status: 400 });
      }
      await t.run('UPDATE national_projects SET gold_raised = gold_raised + ?, usd_raised = usd_raised + ? WHERE id = ?',
        [gold, usd, project.id]);
      await t.run('INSERT INTO project_contributions (project_id, citizen_id, gold, usd, created_at) VALUES (?,?,?,?,?)',
        [project.id, locked.id, gold, usd, Date.now()]);
      const after = await t.one('SELECT * FROM national_projects WHERE id = ?', [project.id]);
      let funded = false;
      if (Number(after.gold_raised) >= Number(after.gold_target) && Number(after.usd_raised) >= Number(after.usd_target)) {
        const now = Date.now();
        await t.run("UPDATE national_projects SET status = 'building', funded_at = ?, completes_at = ? WHERE id = ?",
          [now, now + Number(after.build_days) * DAY_MS, project.id]);
        funded = true;
      }
      return { projectId: project.id, funded };
    });
    const row = await one('SELECT * FROM national_projects WHERE id = ?', [out.projectId]);
    res.json({ ok: true, funded: out.funded, project: projectSummary(row) });
  }));

  // Batalkan proyek (hanya saat funding): iuran dikembalikan penuh.
  app.post('/api/projects/cancel', authRequired, citizenRequired, r(async (req, res) => {
    const country = await getMyCountry({ one }, req.citizen);
    if (!country) return res.status(400).json({ error: 'Kamu belum bernegara.' });
    if (!(await canManage({ one }, country, req.citizen.id))) {
      return res.status(403).json({ error: 'Hanya presiden atau pendiri negara yang bisa membatalkan proyek.' });
    }
    const out = await tx(async (t) => {
      const project = await t.one(forUpdate(
        `SELECT * FROM national_projects WHERE country_id = ? AND ${ACTIVE} ORDER BY created_at DESC LIMIT 1`),
        [country.id]);
      if (!project) throw Object.assign(new Error('Negaramu tidak punya proyek aktif.'), { status: 400 });
      if (project.status !== 'funding') throw Object.assign(new Error('Proyek yang sedang dibangun tidak bisa dibatalkan.'), { status: 400 });
      const donors = await t.sql(
        'SELECT citizen_id, SUM(gold) AS g, SUM(usd) AS u FROM project_contributions WHERE project_id = ? GROUP BY citizen_id',
        [project.id]);
      for (const d of donors) {
        if (Number(d.g) > 0) await t.run('UPDATE citizens SET gold = gold + ? WHERE id = ?', [Number(d.g), d.citizen_id]);
        if (Number(d.u) > 0) await t.run('UPDATE citizens SET usd = usd + ? WHERE id = ?', [Number(d.u), d.citizen_id]);
      }
      await t.run("UPDATE national_projects SET status = 'cancelled' WHERE id = ?", [project.id]);
      return { refundedGold: donors.reduce((a, d) => a + Number(d.g || 0), 0), refundedUsd: donors.reduce((a, d) => a + Number(d.u || 0), 0), donors: donors.length };
    });
    res.json({ ok: true, ...out });
  }));
}
