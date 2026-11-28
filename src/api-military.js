// API militer Parlementer (Tahap 6, v4.0.0): rekrut / bubarkan unit militer.
// Unit dibeli dengan komoditas + USD, dirawat harian dari USD (tick.js —
// bila saldo kurang, unit termahal desersi), dan memperkuat serangan perang
// lewat pengali kerusakan (game.js unitDamageMult, maks ×1,5).
import { sql, one, tx, forUpdate } from './db.js';
import { authRequired, citizenRequired, fmtRp } from './util.js';
import { militaryPowerOf, militaryUnitsOf, squadOf, squadMembers, squadPower } from './api-civic.js';
import {
  MILITARY_UNITS, unitCapFor, militaryPowerFor, unitDamageMult,
  unitUpkeepFor, unitCountFor,
  UNIT_CREATE_MIN_LEVEL, UNIT_CREATE_COST_GOLD, UNIT_MAX_MEMBERS,
  UNIT_NAME_MIN, UNIT_NAME_MAX,
} from './game.js';

export function registerMilitary(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // Ringkasan militerku + 5 kekuatan militer teratas dunia.
  app.get('/api/military', authRequired, citizenRequired, r(async (req, res) => {
    const units = await militaryUnitsOf(req.citizen.id);
    const power = militaryPowerFor(units);
    const all = await sql(
      `SELECT mu.citizen_id, mu.unit_type, mu.qty, u.username FROM military_units mu
       JOIN citizens c ON c.id = mu.citizen_id JOIN users u ON u.id = c.user_id WHERE mu.qty > 0`);
    const byCitizen = new Map();
    for (const row of all) {
      const e = byCitizen.get(row.citizen_id) || { citizen_id: row.citizen_id, username: row.username, units: [] };
      e.units.push({ type: row.unit_type, qty: row.qty });
      byCitizen.set(row.citizen_id, e);
    }
    const top = [...byCitizen.values()]
      .map((e) => ({ citizen_id: e.citizen_id, username: e.username, power: militaryPowerFor(e.units), count: unitCountFor(e.units) }))
      .sort((a, b) => b.power - a.power)
      .slice(0, 5);
    res.json({
      units, power,
      mult: Math.round(unitDamageMult(power) * 100) / 100,
      upkeep: unitUpkeepFor(units),
      count: unitCountFor(units),
      cap: unitCapFor(req.citizen.level),
      defs: MILITARY_UNITS,
      top,
      myUnit: await myUnitSummary(req.citizen.id),
    });
  }));

  // Rekrut unit: bayar komoditas (dari inventaris, tier 1) + USD, atomik.
  // Batas pasukan 50 + 10×level (unitCapFor) — tanpa batas, pengali perang
  // bisa pecah. Jumlah 1–50 per perekrutan.
  app.post('/api/military/recruit', authRequired, citizenRequired, r(async (req, res) => {
    const { type, qty } = req.body || {};
    const def = MILITARY_UNITS[type];
    if (!def) return res.status(400).json({ error: 'Jenis unit tidak dikenal.' });
    const q = Math.floor(Number(qty) || 0);
    if (q < 1 || q > 50) return res.status(400).json({ error: 'Jumlah 1–50 unit per perekrutan.' });
    const result = await tx(async (t) => {
      const locked = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      const cap = unitCapFor(locked.level);
      const haveRows = await t.sql('SELECT COALESCE(SUM(qty),0) AS n FROM military_units WHERE citizen_id = ?', [locked.id]);
      const current = Number(haveRows[0]?.n || 0);
      if (current + q > cap) throw Object.assign(new Error(`Batas pasukanmu ${cap} unit (punya ${current}). Naik level untuk menambah batas.`), { status: 400 });
      const costUsd = def.usd * q;
      const needCom = def.commodityQty * q;
      const com = await t.one('SELECT id FROM commodities WHERE name = ?', [def.commodity]);
      if (!com) throw Object.assign(new Error('Komoditas unit tidak tersedia.'), { status: 500 });
      const stock = await t.one(forUpdate('SELECT * FROM inventory WHERE citizen_id = ? AND commodity_id = ? AND tier = 1'), [locked.id, com.id]);
      if (!stock || stock.qty < needCom) throw Object.assign(new Error(`Butuh ${needCom}× ${def.commodity} di inventaris (punya ${stock?.qty || 0}).`), { status: 400 });
      const took = await t.run('UPDATE inventory SET qty = qty - ? WHERE id = ? AND qty >= ?', [needCom, stock.id, needCom]);
      if (!took.changes) throw Object.assign(new Error(`Butuh ${needCom}× ${def.commodity} di inventaris.`), { status: 400 });
      const paid = await t.run('UPDATE citizens SET usd = usd - ? WHERE id = ? AND usd >= ?', [costUsd, locked.id, costUsd]);
      if (!paid.changes) throw Object.assign(new Error(`Butuh ${fmtRp(costUsd)} untuk merekrut ${q}× ${def.name}.`), { status: 400 });
      await t.run(
        'INSERT INTO military_units (citizen_id, unit_type, qty, created_at) VALUES (?,?,?,?) ON CONFLICT (citizen_id, unit_type) DO UPDATE SET qty = military_units.qty + excluded.qty',
        [locked.id, type, q, Date.now()]);
      return { costUsd, commodity: def.commodity, commodityQty: needCom };
    });
    const units = await militaryUnitsOf(req.citizen.id);
    const power = militaryPowerFor(units);
    res.json({
      ok: true, ...result, units, power,
      mult: Math.round(unitDamageMult(power) * 100) / 100,
      upkeep: unitUpkeepFor(units),
      count: unitCountFor(units),
      cap: unitCapFor(req.citizen.level),
    });
  }));

  // ---------- REGU MILITER (v6.0.0, Squad B) ----------
  // Daftar semua regu + reguku. Tanpa subquery berkorelasi (pg-mem):
  // hitungan anggota + kekuatan total dihitung di JS.
  async function listUnits() {
    const rows = await sql(
      `SELECT u.id, u.name, u.leader_id, u.created_at, us.username AS leader_name
       FROM units u JOIN citizens c ON c.id = u.leader_id JOIN users us ON us.id = c.user_id ORDER BY u.created_at DESC`);
    const members = await sql('SELECT unit_id, citizen_id FROM unit_members');
    const byUnit = new Map();
    for (const m of members) {
      const arr = byUnit.get(Number(m.unit_id)) || [];
      arr.push(Number(m.citizen_id));
      byUnit.set(Number(m.unit_id), arr);
    }
    const allUnits = await sql('SELECT citizen_id, unit_type, qty FROM military_units WHERE qty > 0');
    const powerByCitizen = new Map();
    for (const u of allUnits) {
      powerByCitizen.set(Number(u.citizen_id), (powerByCitizen.get(Number(u.citizen_id)) || 0) + (MILITARY_UNITS[u.unit_type]?.power || 0) * (u.qty || 0));
    }
    return rows.map((u) => {
      const ids = byUnit.get(Number(u.id)) || [];
      return {
        id: u.id, name: u.name, leader_id: u.leader_id, leader_name: u.leader_name,
        created_at: u.created_at, member_count: ids.length,
        power: ids.reduce((s, id) => s + (powerByCitizen.get(id) || 0), 0),
      };
    });
  }
  async function myUnitSummary(citizenId) {
    const s = await squadOf(citizenId);
    if (!s) return null;
    const members = await squadMembers(s.id);
    return { id: s.id, name: s.name, role: s.role, leader_id: s.leader_id, member_count: members.length, power: await squadPower(s.id) };
  }

  app.get('/api/units', authRequired, citizenRequired, r(async (req, res) => {
    res.json({ units: await listUnits(), myUnit: await myUnitSummary(req.citizen.id) });
  }));

  app.get('/api/units/:id', authRequired, citizenRequired, r(async (req, res) => {
    const unit = await one(
      `SELECT u.id, u.name, u.leader_id, u.created_at, us.username AS leader_name
       FROM units u JOIN citizens c ON c.id = u.leader_id JOIN users us ON us.id = c.user_id WHERE u.id = ?`,
      [req.params.id]);
    if (!unit) return res.status(404).json({ error: 'Regu tidak ditemukan.' });
    const members = await squadMembers(unit.id);
    const withPower = [];
    for (const m of members) withPower.push({ ...m, power: await militaryPowerOf(m.citizen_id) });
    res.json({ unit, members: withPower, member_count: members.length, power: await squadPower(unit.id) });
  }));

  // Buat regu: Level 5 + 25 emas (hangus). Nama unik, 3–30 karakter.
  app.post('/api/units', authRequired, citizenRequired, r(async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (name.length < UNIT_NAME_MIN || name.length > UNIT_NAME_MAX) return res.status(400).json({ error: `Nama regu ${UNIT_NAME_MIN}–${UNIT_NAME_MAX} karakter.` });
    if (!/^[A-Za-z0-9 _\-]+$/.test(name)) return res.status(400).json({ error: 'Nama regu hanya boleh huruf, angka, spasi, underscore, dan strip.' });
    const unitId = await tx(async (t) => {
      const locked = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      if (locked.level < UNIT_CREATE_MIN_LEVEL) throw Object.assign(new Error(`Membuat regu butuh Level ${UNIT_CREATE_MIN_LEVEL} (kamu Level ${locked.level}).`), { status: 400 });
      if (await squadOf(locked.id, t)) throw Object.assign(new Error('Kamu sudah bergabung dengan satu regu — keluar dulu untuk membuat regu baru.'), { status: 400 });
      if (await t.one('SELECT id FROM units WHERE name = ?', [name])) throw Object.assign(new Error('Nama regu sudah dipakai.'), { status: 400 });
      const paid = await t.run('UPDATE citizens SET gold = gold - ? WHERE id = ? AND gold >= ?', [UNIT_CREATE_COST_GOLD, locked.id, UNIT_CREATE_COST_GOLD]);
      if (!paid.changes) throw Object.assign(new Error(`Membuat regu butuh ${UNIT_CREATE_COST_GOLD} emas.`), { status: 400 });
      const ins = await t.run('INSERT INTO units (name, leader_id, created_at) VALUES (?,?,?) RETURNING id', [name, locked.id, Date.now()]);
      await t.run("INSERT INTO unit_members (unit_id, citizen_id, role, joined_at) VALUES (?,?,'leader',?)", [ins.id, locked.id, Date.now()]);
      return ins.id;
    });
    res.json({ ok: true, unitId, myUnit: await myUnitSummary(req.citizen.id) });
  }));

  // Gabung regu (gratis; satu warga = satu regu; maks 20 anggota).
  app.post('/api/units/:id/join', authRequired, citizenRequired, r(async (req, res) => {
    const unitId = Number(req.params.id);
    await tx(async (t) => {
      const unit = await t.one('SELECT * FROM units WHERE id = ?', [unitId]);
      if (!unit) throw Object.assign(new Error('Regu tidak ditemukan.'), { status: 404 });
      if (await squadOf(req.citizen.id, t)) throw Object.assign(new Error('Kamu sudah bergabung dengan satu regu.'), { status: 400 });
      const count = await t.one('SELECT COUNT(*) AS n FROM unit_members WHERE unit_id = ?', [unitId]);
      if (Number(count?.n || 0) >= UNIT_MAX_MEMBERS) throw Object.assign(new Error(`Regu sudah penuh (maks ${UNIT_MAX_MEMBERS} anggota).`), { status: 400 });
      await t.run("INSERT INTO unit_members (unit_id, citizen_id, role, joined_at) VALUES (?,?,'member',?)", [unitId, req.citizen.id, Date.now()]);
    });
    res.json({ ok: true, myUnit: await myUnitSummary(req.citizen.id) });
  }));

  // Keluar regu. Pemimpin keluar → anggota tertua jadi pemimpin; anggota
  // terakhir keluar → regu dihapus.
  app.post('/api/units/:id/leave', authRequired, citizenRequired, r(async (req, res) => {
    const unitId = Number(req.params.id);
    const disbanded = await tx(async (t) => {
      const me = await t.one('SELECT * FROM unit_members WHERE unit_id = ? AND citizen_id = ?', [unitId, req.citizen.id]);
      if (!me) throw Object.assign(new Error('Kamu bukan anggota regu ini.'), { status: 400 });
      const members = await t.sql('SELECT citizen_id FROM unit_members WHERE unit_id = ? ORDER BY joined_at ASC', [unitId]);
      const next = members.find((m) => Number(m.citizen_id) !== Number(req.citizen.id));
      if (me.role === 'leader' && next) {
        await t.run('UPDATE units SET leader_id = ? WHERE id = ?', [next.citizen_id, unitId]);
        await t.run("UPDATE unit_members SET role = 'leader' WHERE unit_id = ? AND citizen_id = ?", [unitId, next.citizen_id]);
      }
      await t.run('DELETE FROM unit_members WHERE unit_id = ? AND citizen_id = ?', [unitId, req.citizen.id]);
      if (!next) {
        await t.run('DELETE FROM units WHERE id = ?', [unitId]);
        return true;
      }
      return false;
    });
    res.json({ ok: true, disbanded, myUnit: await myUnitSummary(req.citizen.id) });
  }));

  // Bubarkan regu (hanya pemimpin).
  app.post('/api/units/:id/disband', authRequired, citizenRequired, r(async (req, res) => {
    const unitId = Number(req.params.id);
    await tx(async (t) => {
      const unit = await t.one('SELECT * FROM units WHERE id = ?', [unitId]);
      if (!unit) throw Object.assign(new Error('Regu tidak ditemukan.'), { status: 404 });
      if (Number(unit.leader_id) !== Number(req.citizen.id)) throw Object.assign(new Error('Hanya pemimpin regu yang bisa membubarkannya.'), { status: 403 });
      await t.run('DELETE FROM unit_members WHERE unit_id = ?', [unitId]);
      await t.run('DELETE FROM units WHERE id = ?', [unitId]);
    });
    res.json({ ok: true, myUnit: null });
  }));

  // Bubarkan unit (tanpa pengembalian dana/barang — keputusan permanen).
  app.post('/api/military/disband', authRequired, citizenRequired, r(async (req, res) => {
    const { type, qty } = req.body || {};
    const def = MILITARY_UNITS[type];
    if (!def) return res.status(400).json({ error: 'Jenis unit tidak dikenal.' });
    const q = Math.floor(Number(qty) || 0);
    if (q < 1) return res.status(400).json({ error: 'Jumlah minimal 1 unit.' });
    await tx(async (t) => {
      const row = await t.one(forUpdate('SELECT * FROM military_units WHERE citizen_id = ? AND unit_type = ?'), [req.citizen.id, type]);
      if (!row || row.qty < q) throw Object.assign(new Error(`Kamu hanya punya ${row?.qty || 0}× ${def.name}.`), { status: 400 });
      if (row.qty === q) await t.run('DELETE FROM military_units WHERE id = ?', [row.id]);
      else await t.run('UPDATE military_units SET qty = qty - ? WHERE id = ? AND qty >= ?', [q, row.id, q]);
    });
    const units = await militaryUnitsOf(req.citizen.id);
    const power = militaryPowerFor(units);
    res.json({
      ok: true, units, power,
      mult: Math.round(unitDamageMult(power) * 100) / 100,
      upkeep: unitUpkeepFor(units),
      count: unitCountFor(units),
      cap: unitCapFor(req.citizen.level),
    });
  }));
}
