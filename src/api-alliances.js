// API Aliansi & Treaty Web + Bank Bersama Parlementer (v6.0.0, Squad I).
// Aliansi = blok bernama berisi beberapa NEGARA (bukan warga): pemimpinnya
// negara pendiri; negara anggota bergabung lewat lamaran/undangan. Satu
// negara hanya boleh di SATU aliansi. Treaty web = perjanjian publik
// antar-negara/antar-aliansi (NAP, pertahanan bersama, protektorat) yang
// terlihat semua orang. Bank bersama = kas aliansi dari iuran sukarela
// warga negara anggota; grant hanya oleh presiden negara pemimpin —
// SETIAP gerakan kas tercatat di alliance_bank_log (transparan, pelajaran
// skandal curi kas eRepublik).
// Modul ini SENGAJA tidak mengimpor api-civic.js (api-civic mengimpor
// treatyBlocksWar dari sini — impor balik akan jadi siklus): helper negara
// + notifikasi yang dibutuhkan ditulis ulang lokal (3–5 baris).
import { sql, one, run, tx, forUpdate } from './db.js';
import { authRequired, citizenRequired, fmtRp } from './util.js';
import {
  ALLIANCE_NAME_MIN, ALLIANCE_NAME_MAX, ALLIANCE_TAG_MIN, ALLIANCE_TAG_MAX,
  ALLIANCE_CREATE_COST_GOLD, ALLIANCE_MAX_MEMBERS, TREATY_KINDS,
  ALLIANCE_BANK_CONTRIBUTE_MIN_GOLD, ALLIANCE_BANK_CONTRIBUTE_MAX_GOLD,
  ALLIANCE_BANK_CONTRIBUTE_MAX_USD, ALLIANCE_BANK_GRANT_NOTE_MAX,
  COUNTRY_NAME_PLACEHOLDER,
} from './game.js';

// --- Helper lokal (tanpa impor api-civic, hindari siklus) ---
async function myCountry(t, citizen) {
  if (!citizen?.home_region_id) return null;
  const reg = await t.one('SELECT country_id FROM regions WHERE id = ?', [citizen.home_region_id]);
  if (!reg?.country_id) return null;
  return (await t.one('SELECT * FROM country WHERE id = ?', [reg.country_id])) || null;
}
function countryName(c) {
  return c?.name || COUNTRY_NAME_PLACEHOLDER;
}
async function notifyCitizen(citizenId, category, title, content = '') {
  if (!citizenId) return;
  await run('INSERT INTO notifications (citizen_id, category, title, content, created_at) VALUES (?,?,?,?,?) RETURNING id',
    [citizenId, category, title, content, Date.now()]);
}
async function presidentOf(t, countryId) {
  const c = await t.one('SELECT president_id FROM country WHERE id = ?', [countryId]);
  return c?.president_id || null;
}
// Baris keanggotaan (apa pun statusnya) untuk satu negara — dipakai
// menegakkan "satu negara hanya di satu aliansi".
async function anyAllianceRow(t, countryId) {
  return t.one('SELECT alliance_id, status, invited FROM alliance_members WHERE country_id = ?', [countryId]);
}
async function memberRow(t, allianceId, countryId) {
  return t.one('SELECT * FROM alliance_members WHERE alliance_id = ? AND country_id = ?', [allianceId, countryId]);
}
// Negara-negara yang dicakup satu pihak treaty: negara = dirinya sendiri;
// aliansi = semua negara anggotanya (status member).
async function partyCountries(t, type, id) {
  if (type === 'country') return new Set([Number(id)]);
  const rows = await t.sql('SELECT country_id FROM alliance_members WHERE alliance_id = ? AND status = ? ', [id, 'member']);
  return new Set(rows.map((r) => Number(r.country_id)));
}
async function partyName(t, type, id) {
  if (type === 'country') {
    const c = await t.one('SELECT name FROM country WHERE id = ?', [id]);
    return c ? countryName(c) : 'Negara #' + id;
  }
  const a = await t.one('SELECT name, tag FROM alliances WHERE id = ?', [id]);
  return a ? `${a.name} [${a.tag}]` : 'Aliansi #' + id;
}
function treatyView(t, row) {
  return {
    id: row.id, kind: row.kind, kindLabel: TREATY_KINDS[row.kind]?.label || row.kind,
    status: row.status,
    a: { type: row.a_type, id: row.a_id },
    b: { type: row.b_type, id: row.b_id },
  };
}
async function treatyViewNamed(t, row) {
  const v = treatyView(t, row);
  v.a.name = await partyName(t, row.a_type, row.a_id);
  v.b.name = await partyName(t, row.b_type, row.b_id);
  return v;
}

// --- Efek perang (dipakai api-civic.js checkWarTarget) ---
// Kembalikan string alasan bila serangan DILARANG, null bila boleh.
// Aturan: (1) negara se-aliansi tidak bisa saling serang; (2) NAP /
// pertahanan bersama AKTIF antara kedua kubu (negara↔negara, aliansi↔
// aliansi, atau silang) melarang serangan; (3) protektorat: target yang
// dilindungi hanya boleh diserang pelindungnya.
export async function treatyBlocksWar(t, attackerCountryId, targetCountryId) {
  const att = Number(attackerCountryId), tgt = Number(targetCountryId);
  if (!att || !tgt || att === tgt) return null;
  const aRows = await t.sql("SELECT alliance_id FROM alliance_members WHERE country_id = ? AND status = 'member'", [att]);
  const bRows = await t.sql("SELECT alliance_id FROM alliance_members WHERE country_id = ? AND status = 'member'", [tgt]);
  const aSet = new Set(aRows.map((r) => Number(r.alliance_id)));
  for (const r of bRows) {
    if (aSet.has(Number(r.alliance_id))) {
      const al = await t.one('SELECT name FROM alliances WHERE id = ?', [r.alliance_id]);
      return `Negaramu dan target satu aliansi (${al?.name || 'Aliansi'}) — negara se-aliansi tidak bisa saling serang.`;
    }
  }
  const treaties = await t.sql("SELECT * FROM alliance_treaties WHERE status = 'active'");
  const coverCache = new Map();
  const cover = async (type, id) => {
    const k = type + ':' + id;
    if (!coverCache.has(k)) coverCache.set(k, await partyCountries(t, type, id));
    return coverCache.get(k);
  };
  for (const tr of treaties) {
    const ca = await cover(tr.a_type, tr.a_id);
    const cb = await cover(tr.b_type, tr.b_id);
    if (tr.kind === 'nap' || tr.kind === 'defense') {
      if ((ca.has(att) && cb.has(tgt)) || (cb.has(att) && ca.has(tgt))) {
        const label = tr.kind === 'nap' ? 'Pakta Non-Agresi' : 'Pertahanan Bersama';
        return `${label} aktif antara kedua kubu — pihak yang terikat perjanjian tidak bisa saling serang.`;
      }
    } else if (tr.kind === 'protectorate') {
      // a melindungi b: target yang dilindungi hanya boleh diserang pelindung.
      if (cb.has(tgt) && !ca.has(att)) {
        return 'Negara target berada di bawah protektorat — hanya pelindungnya yang boleh menyerang.';
      }
    }
  }
  return null;
}

export function registerAlliances(app) {
  const r = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // ---------- DAFTAR ALIANSI (publik untuk warga login) ----------
  app.get('/api/alliances', authRequired, citizenRequired, r(async (req, res) => {
    const rows = await sql('SELECT * FROM alliances ORDER BY created_at ASC');
    const alliances = [];
    for (const a of rows) {
      const members = await sql(
        `SELECT am.country_id, c.name FROM alliance_members am LEFT JOIN country c ON c.id = am.country_id
         WHERE am.alliance_id = ? AND am.status = 'member' ORDER BY am.joined_at ASC`, [a.id]);
      const leader = await one('SELECT name FROM country WHERE id = ?', [a.leader_country_id]);
      const founder = await one('SELECT name FROM country WHERE id = ?', [a.founder_country_id]);
      alliances.push({
        id: a.id, name: a.name, tag: a.tag, description: a.description,
        leaderCountryId: a.leader_country_id, leaderCountryName: countryName(leader),
        founderCountryName: countryName(founder),
        memberCount: members.length,
        members: members.map((m) => ({ countryId: m.country_id, countryName: countryName(m) })),
        createdAt: Number(a.created_at),
      });
    }
    const my = await myCountry({ one }, req.citizen);
    let myAlliance = null;
    let myPending = [];
    if (my) {
      const row = await anyAllianceRow({ one }, my.id);
      if (row) {
        const a = alliances.find((x) => x.id === row.alliance_id);
        if (a) {
          if (row.status === 'member') myAlliance = a;
          else myPending.push({ allianceId: a.id, allianceName: a.name, status: row.status, invited: Number(row.invited) });
        }
      }
    }
    res.json({ alliances, myAlliance, myPending, isPresident: !!my && my.president_id === req.citizen.id, myCountryId: my?.id || null });
  }));

  // ---------- DETAIL ALIANSI (+ kas & log, hanya untuk anggota) ----------
  app.get('/api/alliances/:id', authRequired, citizenRequired, r(async (req, res) => {
    const a = await one('SELECT * FROM alliances WHERE id = ?', [req.params.id]);
    if (!a) return res.status(404).json({ error: 'Aliansi tidak ditemukan.' });
    const memberRows = await sql(
      `SELECT am.*, c.name FROM alliance_members am LEFT JOIN country c ON c.id = am.country_id
       WHERE am.alliance_id = ? ORDER BY am.joined_at ASC`, [a.id]);
    const leader = await one('SELECT name FROM country WHERE id = ?', [a.leader_country_id]);
    const founder = await one('SELECT name FROM country WHERE id = ?', [a.founder_country_id]);
    const treaties = await sql(
      `SELECT * FROM alliance_treaties WHERE (a_type = 'alliance' AND a_id = ?) OR (b_type = 'alliance' AND b_id = ?) ORDER BY created_at DESC`,
      [a.id, a.id]);
    const treatyViews = [];
    for (const tr of treaties) treatyViews.push(await treatyViewNamed({ one, sql }, tr));
    const my = await myCountry({ one }, req.citizen);
    const myRow = my ? await memberRow({ one }, a.id, my.id) : null;
    const isMember = myRow?.status === 'member';
    const isLeader = isMember && Number(a.leader_country_id) === Number(my.id) && my.president_id === req.citizen.id;
    let bank = null;
    let bankLog = [];
    if (isMember) {
      bank = { gold: Number(a.bank_gold), usd: Number(a.bank_usd) };
      const logs = await sql(
        `SELECT l.*, u.username FROM alliance_bank_log l JOIN citizens c ON c.id = l.citizen_id JOIN users u ON u.id = c.user_id
         WHERE l.alliance_id = ? ORDER BY l.created_at DESC, l.id DESC LIMIT 100`, [a.id]);
      bankLog = logs.map((l) => ({
        id: l.id, citizenName: l.username, kind: l.kind,
        amountGold: Number(l.amount_gold), amountUsd: Number(l.amount_usd),
        note: l.note, createdAt: Number(l.created_at),
      }));
    }
    res.json({
      alliance: {
        id: a.id, name: a.name, tag: a.tag, description: a.description,
        leaderCountryId: a.leader_country_id, leaderCountryName: countryName(leader),
        founderCountryId: a.founder_country_id, founderCountryName: countryName(founder),
        createdAt: Number(a.created_at),
      },
      members: memberRows.map((m) => ({
        countryId: m.country_id, countryName: countryName(m), status: m.status,
        invited: Number(m.invited), joinedAt: Number(m.joined_at),
        isLeader: Number(m.country_id) === Number(a.leader_country_id),
      })),
      treaties: treatyViews,
      isMember, isLeader,
      myCountryId: my?.id || null,
      isPresident: !!my && my.president_id === req.citizen.id,
      bank, bankLog,
    });
  }));

  // ---------- BUAT ALIANSI (presiden; 50 emas) ----------
  app.post('/api/alliances', authRequired, citizenRequired, r(async (req, res) => {
    const { name, tag, description } = req.body || {};
    const cleanName = String(name || '').trim();
    const cleanTag = String(tag || '').trim().toUpperCase();
    const cleanDesc = String(description || '').trim().slice(0, 200);
    if (cleanName.length < ALLIANCE_NAME_MIN || cleanName.length > ALLIANCE_NAME_MAX) {
      return res.status(400).json({ error: `Nama aliansi ${ALLIANCE_NAME_MIN}–${ALLIANCE_NAME_MAX} karakter.` });
    }
    if (!/^[A-Z0-9]+$/.test(cleanTag) || cleanTag.length < ALLIANCE_TAG_MIN || cleanTag.length > ALLIANCE_TAG_MAX) {
      return res.status(400).json({ error: `Tag aliansi ${ALLIANCE_TAG_MIN}–${ALLIANCE_TAG_MAX} huruf/angka.` });
    }
    const my = await myCountry({ one }, req.citizen);
    if (!my) return res.status(400).json({ error: 'Kamu belum bernegara.' });
    if (my.president_id !== req.citizen.id) return res.status(403).json({ error: 'Hanya presiden yang bisa mendirikan aliansi.' });
    if (await anyAllianceRow({ one }, my.id)) return res.status(400).json({ error: 'Negaramu sudah tergabung dalam sebuah aliansi.' });
    const dup = await one('SELECT id FROM alliances WHERE LOWER(name) = LOWER(?) OR LOWER(tag) = LOWER(?)', [cleanName, cleanTag]);
    if (dup) return res.status(400).json({ error: 'Nama atau tag aliansi sudah dipakai.' });
    const out = await tx(async (t) => {
      const locked = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      const paid = await t.run('UPDATE citizens SET gold = gold - ? WHERE id = ? AND gold >= ?', [ALLIANCE_CREATE_COST_GOLD, locked.id, ALLIANCE_CREATE_COST_GOLD]);
      if (!paid.changes) throw Object.assign(new Error(`Mendirikan aliansi butuh ${ALLIANCE_CREATE_COST_GOLD} emas.`), { status: 400 });
      const ins = await t.run(
        'INSERT INTO alliances (name, tag, description, founder_country_id, leader_country_id, created_at) VALUES (?,?,?,?,?,?) RETURNING id',
        [cleanName, cleanTag, cleanDesc, my.id, my.id, Date.now()]);
      await t.run("INSERT INTO alliance_members (alliance_id, country_id, status, invited, joined_at) VALUES (?,?, 'member', 0, ?)",
        [ins.id, my.id, Date.now()]);
      return { allianceId: ins.id };
    });
    res.json({ ok: true, ...out });
  }));

  // ---------- LAMAR GABUNG (presiden negara pelamar) ----------
  app.post('/api/alliances/:id/join', authRequired, citizenRequired, r(async (req, res) => {
    const a = await one('SELECT * FROM alliances WHERE id = ?', [req.params.id]);
    if (!a) return res.status(404).json({ error: 'Aliansi tidak ditemukan.' });
    const my = await myCountry({ one }, req.citizen);
    if (!my) return res.status(400).json({ error: 'Kamu belum bernegara.' });
    if (my.president_id !== req.citizen.id) return res.status(403).json({ error: 'Hanya presiden yang bisa melamar gabung aliansi.' });
    if (await anyAllianceRow({ one }, my.id)) return res.status(400).json({ error: 'Negaramu sudah tergabung / sudah melamar ke sebuah aliansi.' });
    const memberCount = Number((await one("SELECT COUNT(*) AS n FROM alliance_members WHERE alliance_id = ? AND status = 'member'", [a.id]))?.n || 0);
    if (memberCount >= ALLIANCE_MAX_MEMBERS) return res.status(400).json({ error: `Aliansi sudah penuh (${ALLIANCE_MAX_MEMBERS} negara).` });
    await run("INSERT INTO alliance_members (alliance_id, country_id, status, invited, joined_at) VALUES (?,?, 'pending', 0, ?)",
      [a.id, my.id, Date.now()]);
    const leaderPres = await presidentOf({ one }, a.leader_country_id);
    await notifyCitizen(leaderPres, 'DIPLOMASI', 'Lamaran gabung aliansi',
      `${countryName(my)} melamar bergabung ke aliansi ${a.name}. Terima atau tolak di halaman Aliansi.`);
    res.json({ ok: true });
  }));

  // ---------- UNDANG NEGARA (presiden negara pemimpin) ----------
  app.post('/api/alliances/:id/invite', authRequired, citizenRequired, r(async (req, res) => {
    const a = await one('SELECT * FROM alliances WHERE id = ?', [req.params.id]);
    if (!a) return res.status(404).json({ error: 'Aliansi tidak ditemukan.' });
    const my = await myCountry({ one }, req.citizen);
    if (!my || my.president_id !== req.citizen.id || Number(a.leader_country_id) !== Number(my.id)) {
      return res.status(403).json({ error: 'Hanya presiden negara pemimpin aliansi yang bisa mengundang.' });
    }
    const targetId = Math.floor(Number(req.body?.country_id) || 0);
    const target = await one('SELECT * FROM country WHERE id = ?', [targetId]);
    if (!target) return res.status(404).json({ error: 'Negara target tidak ditemukan.' });
    if (Number(target.id) === Number(my.id)) return res.status(400).json({ error: 'Negara pemimpin sudah anggota aliansi ini.' });
    if (await anyAllianceRow({ one }, target.id)) return res.status(400).json({ error: 'Negara itu sudah tergabung / sudah melamar ke sebuah aliansi.' });
    await run("INSERT INTO alliance_members (alliance_id, country_id, status, invited, joined_at) VALUES (?,?, 'pending', 1, ?)",
      [a.id, target.id, Date.now()]);
    const targetPres = await presidentOf({ one }, target.id);
    await notifyCitizen(targetPres, 'DIPLOMASI', 'Undangan aliansi',
      `Aliansi ${a.name} mengundang ${countryName(target)} bergabung. Terima atau tolak di halaman Aliansi.`);
    res.json({ ok: true });
  }));

  // ---------- JAWAB LAMARAN / UNDANGAN ----------
  // Lamaran (invited=0): dijawab presiden negara PEMIMPIN aliansi.
  // Undangan (invited=1): dijawab presiden negara yang DIUNDANG.
  app.post('/api/alliances/:id/members/:countryId/respond', authRequired, citizenRequired, r(async (req, res) => {
    const a = await one('SELECT * FROM alliances WHERE id = ?', [req.params.id]);
    if (!a) return res.status(404).json({ error: 'Aliansi tidak ditemukan.' });
    const row = await memberRow({ one }, a.id, req.params.countryId);
    if (!row) return res.status(404).json({ error: 'Negara itu tidak terdaftar di aliansi ini.' });
    if (row.status !== 'pending') return res.status(400).json({ error: 'Lamaran/undangan ini sudah dijawab.' });
    const my = await myCountry({ one }, req.citizen);
    if (!my || my.president_id !== req.citizen.id) return res.status(403).json({ error: 'Hanya presiden yang bisa menjawab.' });
    const accept = req.body?.accept === true || req.body?.accept === 'true';
    if (Number(row.invited) === 1) {
      // Undangan: yang menjawab presiden negara yang diundang.
      if (Number(my.id) !== Number(row.country_id)) return res.status(403).json({ error: 'Undangan ini bukan untuk negaramu.' });
    } else if (Number(a.leader_country_id) !== Number(my.id)) {
      return res.status(403).json({ error: 'Hanya presiden negara pemimpin aliansi yang bisa menjawab lamaran.' });
    }
    const target = await one('SELECT * FROM country WHERE id = ?', [row.country_id]);
    if (accept) {
      const memberCount = Number((await one("SELECT COUNT(*) AS n FROM alliance_members WHERE alliance_id = ? AND status = 'member'", [a.id]))?.n || 0);
      if (memberCount >= ALLIANCE_MAX_MEMBERS) return res.status(400).json({ error: `Aliansi sudah penuh (${ALLIANCE_MAX_MEMBERS} negara).` });
      if (await tx(async (t) => {
        // Negara target tidak boleh sempat masuk aliansi lain selagi menunggu.
        const other = await t.one('SELECT alliance_id FROM alliance_members WHERE country_id = ? AND alliance_id <> ?', [row.country_id, a.id]);
        if (other) return true;
        await t.run("UPDATE alliance_members SET status = 'member', joined_at = ? WHERE alliance_id = ? AND country_id = ? AND status = 'pending'",
          [Date.now(), a.id, row.country_id]);
        return false;
      })) return res.status(400).json({ error: 'Negara itu sudah tergabung ke aliansi lain.' });
      const leaderPres = await presidentOf({ one }, a.leader_country_id);
      const targetPres = await presidentOf({ one }, row.country_id);
      if (Number(row.invited) === 1) {
        await notifyCitizen(leaderPres, 'DIPLOMASI', 'Undangan aliansi diterima', `${countryName(target)} menerima undangan bergabung ke aliansi ${a.name}.`);
      } else {
        await notifyCitizen(targetPres, 'DIPLOMASI', 'Lamaran aliansi diterima', `${countryName(target)} kini anggota aliansi ${a.name}.`);
      }
      res.json({ ok: true, status: 'member' });
    } else {
      await run('DELETE FROM alliance_members WHERE alliance_id = ? AND country_id = ?', [a.id, row.country_id]);
      const otherPres = Number(row.invited) === 1
        ? await presidentOf({ one }, a.leader_country_id)
        : await presidentOf({ one }, row.country_id);
      await notifyCitizen(otherPres, 'DIPLOMASI', 'Lamaran/undangan aliansi ditolak',
        Number(row.invited) === 1
          ? `${countryName(target)} menolak undangan bergabung ke aliansi ${a.name}.`
          : `Aliansi ${a.name} menolak lamaran ${countryName(target)}.`);
      res.json({ ok: true, status: 'rejected' });
    }
  }));

  // ---------- KELUAR ALIANSI (presiden negara anggota; pemimpin tidak bisa keluar) ----------
  app.post('/api/alliances/:id/leave', authRequired, citizenRequired, r(async (req, res) => {
    const a = await one('SELECT * FROM alliances WHERE id = ?', [req.params.id]);
    if (!a) return res.status(404).json({ error: 'Aliansi tidak ditemukan.' });
    const my = await myCountry({ one }, req.citizen);
    if (!my || my.president_id !== req.citizen.id) return res.status(403).json({ error: 'Hanya presiden yang bisa mengeluarkan negaranya dari aliansi.' });
    const row = await memberRow({ one }, a.id, my.id);
    if (!row || row.status !== 'member') return res.status(400).json({ error: 'Negaramu bukan anggota aliansi ini.' });
    if (Number(a.leader_country_id) === Number(my.id)) {
      return res.status(400).json({ error: 'Negara pemimpin tidak bisa keluar — alihkan kepemimpinan atau bubarkan aliansi.' });
    }
    await run('DELETE FROM alliance_members WHERE alliance_id = ? AND country_id = ?', [a.id, my.id]);
    const leaderPres = await presidentOf({ one }, a.leader_country_id);
    await notifyCitizen(leaderPres, 'DIPLOMASI', 'Negara keluar aliansi', `${countryName(my)} keluar dari aliansi ${a.name}.`);
    res.json({ ok: true });
  }));

  // ---------- KICK ANGGOTA (presiden negara pemimpin) ----------
  app.post('/api/alliances/:id/kick', authRequired, citizenRequired, r(async (req, res) => {
    const a = await one('SELECT * FROM alliances WHERE id = ?', [req.params.id]);
    if (!a) return res.status(404).json({ error: 'Aliansi tidak ditemukan.' });
    const my = await myCountry({ one }, req.citizen);
    if (!my || my.president_id !== req.citizen.id || Number(a.leader_country_id) !== Number(my.id)) {
      return res.status(403).json({ error: 'Hanya presiden negara pemimpin aliansi yang bisa mengeluarkan anggota.' });
    }
    const targetId = Math.floor(Number(req.body?.country_id) || 0);
    if (targetId === Number(my.id)) return res.status(400).json({ error: 'Negara pemimpin tidak bisa dikeluarkan — alihkan kepemimpinan dulu.' });
    const row = await memberRow({ one }, a.id, targetId);
    if (!row || row.status !== 'member') return res.status(400).json({ error: 'Negara itu bukan anggota aliansi ini.' });
    await run('DELETE FROM alliance_members WHERE alliance_id = ? AND country_id = ?', [a.id, targetId]);
    const target = await one('SELECT * FROM country WHERE id = ?', [targetId]);
    const targetPres = await presidentOf({ one }, targetId);
    await notifyCitizen(targetPres, 'DIPLOMASI', 'Dikeluarkan dari aliansi', `${countryName(target)} dikeluarkan dari aliansi ${a.name}.`);
    res.json({ ok: true });
  }));

  // ---------- ALIHKAN KEPEMIMPINAN ----------
  app.post('/api/alliances/:id/transfer', authRequired, citizenRequired, r(async (req, res) => {
    const a = await one('SELECT * FROM alliances WHERE id = ?', [req.params.id]);
    if (!a) return res.status(404).json({ error: 'Aliansi tidak ditemukan.' });
    const my = await myCountry({ one }, req.citizen);
    if (!my || my.president_id !== req.citizen.id || Number(a.leader_country_id) !== Number(my.id)) {
      return res.status(403).json({ error: 'Hanya presiden negara pemimpin aliansi yang bisa mengalihkan kepemimpinan.' });
    }
    const targetId = Math.floor(Number(req.body?.country_id) || 0);
    const row = await memberRow({ one }, a.id, targetId);
    if (!row || row.status !== 'member') return res.status(400).json({ error: 'Negara itu bukan anggota aliansi ini.' });
    if (targetId === Number(my.id)) return res.status(400).json({ error: 'Kepemimpinan sudah di negaramu.' });
    await run('UPDATE alliances SET leader_country_id = ? WHERE id = ?', [targetId, a.id]);
    const targetPres = await presidentOf({ one }, targetId);
    await notifyCitizen(targetPres, 'DIPLOMASI', 'Kepemimpinan aliansi dialihkan',
      `${countryName(my)} mengalihkan kepemimpinan aliansi ${a.name} ke negaramu.`);
    res.json({ ok: true });
  }));

  // ---------- BUBARKAN ALIANSI (pemimpin; kas harus kosong dulu) ----------
  app.post('/api/alliances/:id/dissolve', authRequired, citizenRequired, r(async (req, res) => {
    const a = await one('SELECT * FROM alliances WHERE id = ?', [req.params.id]);
    if (!a) return res.status(404).json({ error: 'Aliansi tidak ditemukan.' });
    const my = await myCountry({ one }, req.citizen);
    if (!my || my.president_id !== req.citizen.id || Number(a.leader_country_id) !== Number(my.id)) {
      return res.status(403).json({ error: 'Hanya presiden negara pemimpin aliansi yang bisa membubarkan.' });
    }
    if (Number(a.bank_gold) > 0 || Number(a.bank_usd) > 0) {
      return res.status(400).json({ error: 'Kas aliansi belum kosong — salurkan dulu lewat grant sebelum membubarkan.' });
    }
    const members = await sql("SELECT country_id FROM alliance_members WHERE alliance_id = ? AND status = 'member'", [a.id]);
    await tx(async (t) => {
      await t.run('DELETE FROM alliance_bank_log WHERE alliance_id = ?', [a.id]);
      await t.run('DELETE FROM alliance_members WHERE alliance_id = ?', [a.id]);
      await t.run("DELETE FROM alliance_treaties WHERE (a_type = 'alliance' AND a_id = ?) OR (b_type = 'alliance' AND b_id = ?)", [a.id, a.id]);
      await t.run('DELETE FROM alliances WHERE id = ?', [a.id]);
    });
    for (const m of members) {
      if (Number(m.country_id) === Number(my.id)) continue;
      const pres = await presidentOf({ one }, m.country_id);
      await notifyCitizen(pres, 'DIPLOMASI', 'Aliansi dibubarkan', `Aliansi ${a.name} dibubarkan oleh negara pemimpinnya.`);
    }
    res.json({ ok: true });
  }));

  // ---------- TREATY WEB PUBLIK ----------
  // Semua treaty (pending + aktif) terlihat semua warga yang login —
  // diplomasi di dalam game, bukan cuma Discord.
  app.get('/api/treaties', authRequired, citizenRequired, r(async (req, res) => {
    const rows = await sql('SELECT * FROM alliance_treaties ORDER BY created_at DESC');
    const treaties = [];
    for (const tr of rows) treaties.push(await treatyViewNamed({ one, sql }, tr));
    res.json({ treaties, kinds: TREATY_KINDS });
  }));

  // Usulkan treaty: dari pihak negara (presidennya) atau aliansi (presiden
  // negara pemimpinnya) ke negara/aliansi lain. Protektorat berarah: pihak
  // pengusul (a) melindungi pihak target (b).
  app.post('/api/treaties', authRequired, citizenRequired, r(async (req, res) => {
    const { kind, from_type, from_id, to_type, to_id } = req.body || {};
    if (!TREATY_KINDS[kind]) return res.status(400).json({ error: 'Jenis perjanjian tidak dikenal.' });
    if (from_type !== 'country' && from_type !== 'alliance') return res.status(400).json({ error: 'Pihak pengusul tidak dikenal.' });
    if (to_type !== 'country' && to_type !== 'alliance') return res.status(400).json({ error: 'Pihak target tidak dikenal.' });
    const fromId = Math.floor(Number(from_id) || 0);
    const toId = Math.floor(Number(to_id) || 0);
    if (from_type === to_type && fromId === toId) return res.status(400).json({ error: 'Tidak bisa membuat perjanjian dengan pihak sendiri.' });
    const my = await myCountry({ one }, req.citizen);
    if (!my || my.president_id !== req.citizen.id) return res.status(403).json({ error: 'Hanya presiden yang bisa mengusulkan perjanjian.' });
    // Kewenangan pengusul: presiden negara itu, atau presiden negara
    // pemimpin aliansi itu.
    if (from_type === 'country') {
      if (Number(my.id) !== fromId) return res.status(403).json({ error: 'Kamu hanya bisa mengusulkan atas nama negaramu sendiri.' });
    } else {
      const al = await one('SELECT * FROM alliances WHERE id = ?', [fromId]);
      if (!al) return res.status(404).json({ error: 'Aliansi pengusul tidak ditemukan.' });
      if (Number(al.leader_country_id) !== Number(my.id)) return res.status(403).json({ error: 'Hanya presiden negara pemimpin aliansi yang bisa mengusulkan atas nama aliansi.' });
    }
    // Target harus ada.
    if (to_type === 'country') {
      if (!(await one('SELECT id FROM country WHERE id = ?', [toId]))) return res.status(404).json({ error: 'Negara target tidak ditemukan.' });
    } else if (!(await one('SELECT id FROM alliances WHERE id = ?', [toId]))) {
      return res.status(404).json({ error: 'Aliansi target tidak ditemukan.' });
    }
    // Kedua pihak tidak boleh satu kubu (negara anggota aliansinya sendiri).
    const fromCover = await partyCountries({ sql }, from_type, fromId);
    const toCover = await partyCountries({ sql }, to_type, toId);
    for (const c of fromCover) if (toCover.has(c)) return res.status(400).json({ error: 'Kedua pihak sudah satu kubu — tidak perlu perjanjian.' });
    // Duplikat: NAP/pertahanan = pasangan terurut + jenis sama (dua arah);
    // protektorat = pasangan apa pun arahnya.
    const existing = await sql('SELECT * FROM alliance_treaties WHERE kind = ?', [kind]);
    const key = (t, i) => t + ':' + i;
    for (const e of existing) {
      if (kind === 'protectorate') {
        const samePair = (e.a_type === from_type && Number(e.a_id) === fromId && e.b_type === to_type && Number(e.b_id) === toId)
          || (e.a_type === to_type && Number(e.a_id) === toId && e.b_type === from_type && Number(e.b_id) === fromId);
        if (samePair) return res.status(400).json({ error: 'Sudah ada protektorat antara kedua pihak ini.' });
      } else {
        const ePair = [key(e.a_type, e.a_id), key(e.b_type, e.b_id)].sort().join('|');
        const nPair = [key(from_type, fromId), key(to_type, toId)].sort().join('|');
        if (ePair === nPair) return res.status(400).json({ error: e.status === 'active' ? 'Perjanjian ini sudah aktif.' : 'Sudah ada usulan perjanjian yang menunggu jawaban.' });
      }
    }
    // Simpan pasangan terurut untuk NAP/pertahanan (supaya dedupe dua arah
    // konsisten); protektorat disimpan sesuai arah (a melindungi b).
    let aType = from_type, aId = fromId, bType = to_type, bId = toId;
    if (kind !== 'protectorate' && key(to_type, toId) < key(from_type, fromId)) {
      aType = to_type; aId = toId; bType = from_type; bId = fromId;
    }
    const ins = await run(
      "INSERT INTO alliance_treaties (kind, a_type, a_id, b_type, b_id, status, proposer_id, created_at) VALUES (?,?,?, ?,?, 'pending', ?, ?) RETURNING id",
      [kind, aType, aId, bType, bId, req.citizen.id, Date.now()]);
    // Beri tahu presiden pihak target (negara → presidennya; aliansi →
    // presiden negara pemimpinnya).
    let targetPres = null;
    if (to_type === 'country') targetPres = await presidentOf({ one }, toId);
    else {
      const al = await one('SELECT leader_country_id FROM alliances WHERE id = ?', [toId]);
      if (al) targetPres = await presidentOf({ one }, al.leader_country_id);
    }
    const fromName = await partyName({ one }, from_type, fromId);
    const toName = await partyName({ one }, to_type, toId);
    await notifyCitizen(targetPres, 'DIPLOMASI', 'Usulan perjanjian baru',
      `${fromName} mengusulkan ${TREATY_KINDS[kind].label} dengan ${toName}. Terima atau tolak di halaman Aliansi.`);
    res.json({ ok: true, treatyId: ins.id });
  }));

  // Jawab usulan treaty: hanya presiden pihak TARGET (sisi b saat disimpan;
  // untuk NAP/pertahanan sisi bisa tertukar saat pengurutan — yang berhak
  // menjawab adalah presiden pihak yang BUKAN pengusul).
  app.post('/api/treaties/:id/respond', authRequired, citizenRequired, r(async (req, res) => {
    const tr = await one('SELECT * FROM alliance_treaties WHERE id = ?', [req.params.id]);
    if (!tr) return res.status(404).json({ error: 'Perjanjian tidak ditemukan.' });
    if (tr.status !== 'pending') return res.status(400).json({ error: 'Usulan ini sudah dijawab.' });
    if (Number(tr.proposer_id) === Number(req.citizen.id)) return res.status(400).json({ error: 'Pengusul tidak bisa menjawab usulannya sendiri.' });
    const my = await myCountry({ one }, req.citizen);
    if (!my || my.president_id !== req.citizen.id) return res.status(403).json({ error: 'Hanya presiden yang bisa menjawab usulan perjanjian.' });
    // Pihak yang berhak menjawab = salah satu pihak treaty yang presidennya
    // adalah pemanggil DAN bukan pihak pengusul (pengusul sudah dicegah di atas).
    const myCover = new Set();
    const aCover = await partyCountries({ sql }, tr.a_type, tr.a_id);
    const bCover = await partyCountries({ sql }, tr.b_type, tr.b_id);
    if (tr.a_type === 'alliance') {
      const al = await one('SELECT leader_country_id FROM alliances WHERE id = ?', [tr.a_id]);
      if (al && Number(al.leader_country_id) === Number(my.id)) myCover.add('a');
    } else if (aCover.has(Number(my.id))) myCover.add('a');
    if (tr.b_type === 'alliance') {
      const al = await one('SELECT leader_country_id FROM alliances WHERE id = ?', [tr.b_id]);
      if (al && Number(al.leader_country_id) === Number(my.id)) myCover.add('b');
    } else if (bCover.has(Number(my.id))) myCover.add('b');
    if (myCover.size === 0) return res.status(403).json({ error: 'Usulan ini bukan untuk negaramu.' });
    const accept = req.body?.accept === true || req.body?.accept === 'true';
    const aName = await partyName({ one }, tr.a_type, tr.a_id);
    const bName = await partyName({ one }, tr.b_type, tr.b_id);
    if (accept) {
      await run("UPDATE alliance_treaties SET status = 'active' WHERE id = ?", [tr.id]);
      await notifyCitizen(tr.proposer_id, 'DIPLOMASI', 'Perjanjian disetujui',
        `${TREATY_KINDS[tr.kind].label} antara ${aName} dan ${bName} kini aktif.`);
      res.json({ ok: true, status: 'active' });
    } else {
      await run('DELETE FROM alliance_treaties WHERE id = ?', [tr.id]);
      await notifyCitizen(tr.proposer_id, 'DIPLOMASI', 'Perjanjian ditolak',
        `Usulan ${TREATY_KINDS[tr.kind].label} antara ${aName} dan ${bName} ditolak.`);
      res.json({ ok: true, status: 'rejected' });
    }
  }));

  // Bubarkan treaty: presiden salah satu pihak (negara, atau negara
  // pemimpin bila pihaknya aliansi).
  app.post('/api/treaties/:id/dissolve', authRequired, citizenRequired, r(async (req, res) => {
    const tr = await one('SELECT * FROM alliance_treaties WHERE id = ?', [req.params.id]);
    if (!tr) return res.status(404).json({ error: 'Perjanjian tidak ditemukan.' });
    const my = await myCountry({ one }, req.citizen);
    if (!my || my.president_id !== req.citizen.id) return res.status(403).json({ error: 'Hanya presiden yang bisa membubarkan perjanjian.' });
    const isParty = async (type, id) => {
      if (type === 'country') return Number(id) === Number(my.id);
      const al = await one('SELECT leader_country_id FROM alliances WHERE id = ?', [id]);
      return al && Number(al.leader_country_id) === Number(my.id);
    };
    if (!(await isParty(tr.a_type, tr.a_id)) && !(await isParty(tr.b_type, tr.b_id))) {
      return res.status(403).json({ error: 'Perjanjian ini bukan milik negaramu.' });
    }
    await run('DELETE FROM alliance_treaties WHERE id = ?', [tr.id]);
    const aName = await partyName({ one }, tr.a_type, tr.a_id);
    const bName = await partyName({ one }, tr.b_type, tr.b_id);
    // Beri tahu presiden pihak lain.
    const otherSide = (await isParty(tr.a_type, tr.a_id)) ? { type: tr.b_type, id: tr.b_id } : { type: tr.a_type, id: tr.a_id };
    let otherPres = null;
    if (otherSide.type === 'country') otherPres = await presidentOf({ one }, otherSide.id);
    else {
      const al = await one('SELECT leader_country_id FROM alliances WHERE id = ?', [otherSide.id]);
      if (al) otherPres = await presidentOf({ one }, al.leader_country_id);
    }
    await notifyCitizen(otherPres, 'DIPLOMASI', 'Perjanjian dibubarkan',
      `${TREATY_KINDS[tr.kind].label} antara ${aName} dan ${bName} dibubarkan.`);
    res.json({ ok: true });
  }));

  // ---------- BANK BERSAMA ALIANSI ----------
  // Iuran sukarela: warga negara anggota menyumbang emas/USD dari saldo
  // sendiri ke kas aliansi. Atomik + tercatat di log transparan.
  app.post('/api/alliances/:id/bank/contribute', authRequired, citizenRequired, r(async (req, res) => {
    const a = await one('SELECT * FROM alliances WHERE id = ?', [req.params.id]);
    if (!a) return res.status(404).json({ error: 'Aliansi tidak ditemukan.' });
    const my = await myCountry({ one }, req.citizen);
    if (!my) return res.status(400).json({ error: 'Kamu belum bernegara.' });
    const row = await memberRow({ one }, a.id, my.id);
    if (!row || row.status !== 'member') return res.status(403).json({ error: 'Hanya warga negara anggota aliansi yang bisa iuran.' });
    const gold = Math.floor(Number(req.body?.gold) || 0);
    const usd = Math.floor(Number(req.body?.usd) || 0);
    if (gold < 0 || usd < 0) return res.status(400).json({ error: 'Jumlah iuran tidak boleh negatif.' });
    if (gold < ALLIANCE_BANK_CONTRIBUTE_MIN_GOLD && usd <= 0) return res.status(400).json({ error: `Iuran minimal ${ALLIANCE_BANK_CONTRIBUTE_MIN_GOLD} emas atau sejumlah USD.` });
    if (gold > ALLIANCE_BANK_CONTRIBUTE_MAX_GOLD) return res.status(400).json({ error: `Iuran emas maksimal ${ALLIANCE_BANK_CONTRIBUTE_MAX_GOLD} per transaksi.` });
    if (usd > ALLIANCE_BANK_CONTRIBUTE_MAX_USD) return res.status(400).json({ error: `Iuran USD maksimal ${fmtRp(ALLIANCE_BANK_CONTRIBUTE_MAX_USD)} per transaksi.` });
    if (gold === 0 && usd === 0) return res.status(400).json({ error: 'Masukkan jumlah iuran.' });
    const note = String(req.body?.note || '').trim().slice(0, ALLIANCE_BANK_GRANT_NOTE_MAX);
    await tx(async (t) => {
      const locked = await t.one(forUpdate('SELECT * FROM citizens WHERE id = ?'), [req.citizen.id]);
      if (gold > 0) {
        const paid = await t.run('UPDATE citizens SET gold = gold - ? WHERE id = ? AND gold >= ?', [gold, locked.id, gold]);
        if (!paid.changes) throw Object.assign(new Error(`Emasmu tidak cukup (butuh ${gold} emas).`), { status: 400 });
      }
      if (usd > 0) {
        const paid = await t.run('UPDATE citizens SET usd = usd - ? WHERE id = ? AND usd >= ?', [usd, locked.id, usd]);
        if (!paid.changes) throw Object.assign(new Error(`USD-mu tidak cukup (butuh ${fmtRp(usd)}).`), { status: 400 });
      }
      await t.run('UPDATE alliances SET bank_gold = bank_gold + ?, bank_usd = bank_usd + ? WHERE id = ?', [gold, usd, a.id]);
      await t.run('INSERT INTO alliance_bank_log (alliance_id, citizen_id, kind, amount_gold, amount_usd, note, created_at) VALUES (?,?,?, ?,?,?,?)',
        [a.id, locked.id, 'contribute', gold, usd, note, Date.now()]);
    });
    const fresh = await one('SELECT bank_gold, bank_usd FROM alliances WHERE id = ?', [a.id]);
    res.json({ ok: true, bank: { gold: Number(fresh.bank_gold), usd: Number(fresh.bank_usd) } });
  }));

  // Grant / bantuan perang: hanya presiden negara PEMIMPIN aliansi, ke
  // warga negara anggota mana pun, maksimal sebesar isi kas. Tercatat di log.
  app.post('/api/alliances/:id/bank/grant', authRequired, citizenRequired, r(async (req, res) => {
    const a = await one('SELECT * FROM alliances WHERE id = ?', [req.params.id]);
    if (!a) return res.status(404).json({ error: 'Aliansi tidak ditemukan.' });
    const my = await myCountry({ one }, req.citizen);
    if (!my || my.president_id !== req.citizen.id || Number(a.leader_country_id) !== Number(my.id)) {
      return res.status(403).json({ error: 'Hanya presiden negara pemimpin aliansi yang bisa memberi grant.' });
    }
    const targetIdRaw = req.body?.citizen_id;
    const targetUsername = String(req.body?.username || '').trim();
    let target = null;
    if (targetIdRaw !== undefined && targetIdRaw !== null && targetIdRaw !== '') {
      target = await one('SELECT * FROM citizens WHERE id = ?', [Math.floor(Number(targetIdRaw) || 0)]);
    } else if (targetUsername) {
      target = await one('SELECT c.* FROM citizens c JOIN users u ON u.id = c.user_id WHERE u.username = ?', [targetUsername]);
    }
    if (!target) return res.status(404).json({ error: 'Warga penerima tidak ditemukan.' });
    const targetId = target.id;
    const targetCountry = await myCountry({ one }, target);
    if (!targetCountry) return res.status(400).json({ error: 'Penerima belum bernegara.' });
    const targetRow = await memberRow({ one }, a.id, targetCountry.id);
    if (!targetRow || targetRow.status !== 'member') return res.status(400).json({ error: 'Penerima harus warga negara anggota aliansi ini.' });
    const gold = Math.floor(Number(req.body?.gold) || 0);
    const usd = Math.floor(Number(req.body?.usd) || 0);
    if (gold < 0 || usd < 0) return res.status(400).json({ error: 'Jumlah grant tidak boleh negatif.' });
    if (gold === 0 && usd === 0) return res.status(400).json({ error: 'Masukkan jumlah grant.' });
    if (gold > Number(a.bank_gold) || usd > Number(a.bank_usd)) {
      return res.status(400).json({ error: 'Kas aliansi tidak cukup untuk grant sebesar itu.' });
    }
    const note = String(req.body?.note || '').trim().slice(0, ALLIANCE_BANK_GRANT_NOTE_MAX);
    await tx(async (t) => {
      const bank = await t.one(forUpdate('SELECT * FROM alliances WHERE id = ?'), [a.id]);
      if (gold > Number(bank.bank_gold) || usd > Number(bank.bank_usd)) {
        throw Object.assign(new Error('Kas aliansi tidak cukup untuk grant sebesar itu.'), { status: 400 });
      }
      await t.run('UPDATE alliances SET bank_gold = bank_gold - ?, bank_usd = bank_usd - ? WHERE id = ?', [gold, usd, a.id]);
      await t.run('UPDATE citizens SET gold = gold + ?, usd = usd + ? WHERE id = ?', [gold, usd, targetId]);
      await t.run('INSERT INTO alliance_bank_log (alliance_id, citizen_id, kind, amount_gold, amount_usd, note, created_at) VALUES (?,?,?, ?,?,?,?)',
        [a.id, req.citizen.id, 'grant', gold, usd, note, Date.now()]);
    });
    const fresh = await one('SELECT bank_gold, bank_usd FROM alliances WHERE id = ?', [a.id]);
    const targetUser = await one('SELECT username FROM users WHERE id = ?', [target.user_id]);
    await notifyCitizen(targetId, 'DIPLOMASI', 'Bantuan aliansi diterima',
      `Aliansi ${a.name} memberimu grant ${gold > 0 ? gold + ' emas' : ''}${gold > 0 && usd > 0 ? ' + ' : ''}${usd > 0 ? fmtRp(usd) : ''}${note ? ` — "${note}"` : ''}.`);
    res.json({ ok: true, recipient: targetUser?.username || ('#' + targetId), bank: { gold: Number(fresh.bank_gold), usd: Number(fresh.bank_usd) } });
  }));
}
