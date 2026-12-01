// Parlementer — cek migrasi sebar anggota partai terbesar (perintah pemilik 1 Des 2026).
// Dijalankan sebagai proses terpisah oleh test/party-dom.js dengan DATABASE_PATH
// menunjuk file scratch baru:
//   DATABASE_PATH=/tmp/parlementer-party-redistribution-migrate.db node test/migrate-party-redistribution-check.mjs
// Menguji migratePartyRedistribution (src/db.js) persis seperti yang dijalankan
// initDb saat boot: 10% anggota partai terbesar → masing-masing partai open lain
// (floor 10%, min 1, round-robin bila anggota tak cukup), ketua tidak pernah
// pindah, closed/application tidak menerima, notifikasi ke yang dipindah,
// sekali jalan (flag db_meta + penanda skema 62).
// Keluar 0 bila semua cek lolos, 1 bila ada yang gagal.
import { initDb, tx, one, run, sql, migratePartyRedistribution, closeDb } from '../src/db.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

const now = Date.now();
async function mkCitizen(email, username) {
  const u = await run('INSERT INTO users (email, username, pass_hash, created_at) VALUES (?,?,?,?) RETURNING id', [email, username, 'x', now]);
  const c = await run('INSERT INTO citizens (user_id, usd, home_region_id, region_id, created_at) VALUES (?,?,?,?,?) RETURNING id', [u.id, 500, 1, 1, now]);
  return c.id;
}
async function mkParty(name, tag, leaderId, type) {
  const p = await run('INSERT INTO parties (name, tag, ideology, leader_id, region_id, type, seats, created_at) VALUES (?,?,?,?,?,?,0,?) RETURNING id',
    [name, tag, 'Progresif', leaderId, 1, type, now]);
  await run('INSERT INTO party_members (party_id, citizen_id, role, region_id, joined_at) VALUES (?,?,?,?,?)', [p.id, leaderId, 'leader', 1, now]);
  await run('UPDATE citizens SET party_id = ? WHERE id = ?', [p.id, leaderId]);
  return p.id;
}
async function addMember(partyId, citizenId, role = 'member') {
  await run('INSERT INTO party_members (party_id, citizen_id, role, region_id, joined_at) VALUES (?,?,?,?,?)', [partyId, citizenId, role, 1, now]);
  await run('UPDATE citizens SET party_id = ? WHERE id = ?', [partyId, citizenId]);
}
async function partySize(partyId) {
  const r = await one("SELECT COUNT(*) AS n FROM party_members WHERE party_id = ? AND role IN ('leader','secretary','member')", [partyId]);
  return Number(r.n);
}
async function resetParties() {
  await run('DELETE FROM notifications');
  await run('DELETE FROM party_members');
  await run('DELETE FROM parties');
  await run('DELETE FROM citizens');
  await run('DELETE FROM users');
  await run("DELETE FROM db_meta WHERE key = 'party_redistribution_done'");
}

try {
  await initDb();
  const ver = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Skema: schema_version = 62', ver?.value === '62', `value=${ver?.value}`);
  const flag0 = await one("SELECT value FROM db_meta WHERE key = 'party_redistribution_done'");
  check('Flag migrasi sudah ditulis initDb (DB segar, tanpa partai → no-op)', !!flag0, `flag=${flag0?.value}`);

  // ---------- Skenario A: rumus 10% + eksklusi + ketua tetap + notifikasi ----------
  // BIG open 21 anggota (1 ketua + 20) → kuota floor(2,1) = 2 per tujuan.
  // Tujuan open: O2, O3. CLOSED + APPL tidak boleh menerima.
  const bigLeader = await mkCitizen('sebar-big-leader@test.local', 'sebar_big_leader');
  const bigId = await mkParty('Partai Sebar Besar', 'BESAR', bigLeader, 'open');
  for (let i = 0; i < 20; i++) {
    const cid = await mkCitizen(`sebar-big-${i}@test.local`, `sebar_big_${i}`);
    await addMember(bigId, cid);
  }
  const o2Leader = await mkCitizen('sebar-o2-leader@test.local', 'sebar_o2_leader');
  const o2Id = await mkParty('Partai Sebar Dua', 'DUA', o2Leader, 'open');
  const o3Leader = await mkCitizen('sebar-o3-leader@test.local', 'sebar_o3_leader');
  const o3Id = await mkParty('Partai Sebar Tiga', 'TIGA', o3Leader, 'open');
  const clLeader = await mkCitizen('sebar-cl-leader@test.local', 'sebar_cl_leader');
  const clId = await mkParty('Partai Sebar Tutup', 'TUTUP', clLeader, 'closed');
  const apLeader = await mkCitizen('sebar-ap-leader@test.local', 'sebar_ap_leader');
  const apId = await mkParty('Partai Sebar Lamar', 'LAMAR', apLeader, 'application');
  check('Skenario A: BIG 21 anggota, O2/O3/CLOSED/APPL 1 anggota', (await partySize(bigId)) === 21 && (await partySize(o2Id)) === 1 && (await partySize(clId)) === 1 && (await partySize(apId)) === 1);
  // Kontrol negatif: flag masih ada → migrasi dilewati, anggota tetap.
  const rNeg = await tx(async (t) => migratePartyRedistribution(t));
  check('Kontrol negatif: migrasi dilewati bila flag sudah ada', rNeg?.skipped === true, JSON.stringify(rNeg));
  check('Kontrol negatif: anggota tetap (BIG 21, O2 1)', (await partySize(bigId)) === 21 && (await partySize(o2Id)) === 1);
  // Hapus flag supaya migrasi jalan di atas data ini.
  await run("DELETE FROM db_meta WHERE key = 'party_redistribution_done'");
  const rA = await tx(async (t) => migratePartyRedistribution(t));
  check('Migrasi A jalan (tidak dilewati): 4 pindah, kuota 2', rA?.ok === true && rA?.moved === 4 && rA?.quota === 2, JSON.stringify(rA));
  check('Migrasi A: BIG tinggal 17 (21 − 4)', (await partySize(bigId)) === 17, `n=${await partySize(bigId)}`);
  check('Migrasi A: O2 terima 2 (1 → 3)', (await partySize(o2Id)) === 3, `n=${await partySize(o2Id)}`);
  check('Migrasi A: O3 terima 2 (1 → 3)', (await partySize(o3Id)) === 3, `n=${await partySize(o3Id)}`);
  check('Migrasi A: CLOSED tidak menerima (tetap 1)', (await partySize(clId)) === 1, `n=${await partySize(clId)}`);
  check('Migrasi A: APPLICATION tidak menerima (tetap 1)', (await partySize(apId)) === 1, `n=${await partySize(apId)}`);
  const totalA = await one("SELECT COUNT(*) AS n FROM party_members WHERE role IN ('leader','secretary','member')");
  check('Migrasi A: total anggota lestari (25 = 21+1+1+1+1)', Number(totalA.n) === 25, `n=${totalA.n}`);
  const leaderA = await one('SELECT party_id, role FROM party_members WHERE citizen_id = ?', [bigLeader]);
  check('Migrasi A: ketua BIG tidak pindah (tetap leader di BIG)', Number(leaderA?.party_id) === Number(bigId) && leaderA?.role === 'leader', JSON.stringify(leaderA));
  const movedA = await sql('SELECT pm.citizen_id AS cid, pm.role AS role, c.party_id AS pid FROM party_members pm JOIN citizens c ON c.id = pm.citizen_id WHERE pm.party_id IN (?,?) AND pm.citizen_id NOT IN (?,?)', [o2Id, o3Id, o2Leader, o3Leader]);
  check('Migrasi A: 4 yang pindah jadi member biasa + citizens.party_id ikut', movedA.length === 4 && movedA.every((m) => m.role === 'member' && (Number(m.pid) === Number(o2Id) || Number(m.pid) === Number(o3Id))), `n=${movedA.length}`);
  const notifA = await one("SELECT COUNT(*) AS n FROM notifications WHERE category = 'PARTAI' AND title = 'Kamu dipindah ke partai lain'");
  check('Migrasi A: 4 notifikasi PARTAI terkirim ke yang dipindah', Number(notifA.n) === 4, `n=${notifA.n}`);
  const flagA = await one("SELECT value FROM db_meta WHERE key = 'party_redistribution_done'");
  check('Migrasi A: flag ditulis setelah jalan', !!flagA, `flag=${flagA?.value}`);

  // ---------- Skenario B: floor < 1 → min 1 ----------
  // SMALL open 5 anggota (1 ketua + 4) → kuota max(1, floor(0,5)) = 1 per tujuan.
  await resetParties();
  const smLeader = await mkCitizen('sebar-sm-leader@test.local', 'sebar_sm_leader');
  const smId = await mkParty('Partai Sebar Kecil', 'KECIL', smLeader, 'open');
  for (let i = 0; i < 4; i++) {
    const cid = await mkCitizen(`sebar-sm-${i}@test.local`, `sebar_sm_${i}`);
    await addMember(smId, cid);
  }
  const b2Leader = await mkCitizen('sebar-b2-leader@test.local', 'sebar_b2_leader');
  const b2Id = await mkParty('Partai Sebar B2', 'BDUA', b2Leader, 'open');
  const b3Leader = await mkCitizen('sebar-b3-leader@test.local', 'sebar_b3_leader');
  const b3Id = await mkParty('Partai Sebar B3', 'BTIGA', b3Leader, 'open');
  const rB = await tx(async (t) => migratePartyRedistribution(t));
  check('Migrasi B jalan: 2 pindah, kuota 1 (min 1, bukan 0)', rB?.ok === true && rB?.moved === 2 && rB?.quota === 1, JSON.stringify(rB));
  check('Migrasi B: SMALL tinggal 3 (5 − 2), B2/B3 masing-masing 2', (await partySize(smId)) === 3 && (await partySize(b2Id)) === 2 && (await partySize(b3Id)) === 2);
  const leaderB = await one('SELECT party_id FROM party_members WHERE citizen_id = ?', [smLeader]);
  check('Migrasi B: ketua SMALL tidak pindah', Number(leaderB?.party_id) === Number(smId));

  // ---------- Skenario C: round-robin bila anggota tak cukup ----------
  // TINY open 3 anggota (1 ketua + 2) → kuota 1 per tujuan, butuh 3, kolam 2.
  await resetParties();
  const tnLeader = await mkCitizen('sebar-tn-leader@test.local', 'sebar_tn_leader');
  const tnId = await mkParty('Partai Sebar Mungil', 'MUNGIL', tnLeader, 'open');
  for (let i = 0; i < 2; i++) {
    const cid = await mkCitizen(`sebar-tn-${i}@test.local`, `sebar_tn_${i}`);
    await addMember(tnId, cid);
  }
  const cIds = [];
  for (let i = 0; i < 3; i++) {
    const ld = await mkCitizen(`sebar-c${i}-leader@test.local`, `sebar_c${i}_leader`);
    cIds.push(await mkParty(`Partai Sebar C${i}`, `C${i}X`, ld, 'open'));
  }
  const rC = await tx(async (t) => migratePartyRedistribution(t));
  check('Migrasi C jalan: 2 pindah (kolam habis, bukan 3)', rC?.ok === true && rC?.moved === 2 && rC?.quota === 1, JSON.stringify(rC));
  const sizesC = [];
  for (const id of cIds) sizesC.push(await partySize(id));
  check('Migrasi C: TINY tinggal ketua saja (1)', (await partySize(tnId)) === 1, `n=${await partySize(tnId)}`);
  check('Migrasi C: tiap tujuan terima ≤ 1, total terima 2', sizesC.every((n) => n <= 2) && sizesC.reduce((a, b) => a + b, 0) === 5, `sizes=${sizesC.join(',')}`);
  const leaderC = await one('SELECT party_id FROM party_members WHERE citizen_id = ?', [tnLeader]);
  check('Migrasi C: ketua TINY tidak pindah', Number(leaderC?.party_id) === Number(tnId));

  // ---------- Skenario D: sekali jalan (flag + initDb ulang) ----------
  const beforeD = await sql("SELECT party_id, COUNT(*) AS n FROM party_members WHERE role IN ('leader','secretary','member') GROUP BY party_id ORDER BY party_id");
  const rD1 = await tx(async (t) => migratePartyRedistribution(t));
  check('Migrasi D: jalan kedua dilewati (flag sudah ada)', rD1?.skipped === true, JSON.stringify(rD1));
  const afterD1 = await sql("SELECT party_id, COUNT(*) AS n FROM party_members WHERE role IN ('leader','secretary','member') GROUP BY party_id ORDER BY party_id");
  check('Migrasi D: anggota tidak berubah di jalan kedua', JSON.stringify(beforeD) === JSON.stringify(afterD1));
  // Mundurkan penanda versi ke 61 (tanpa menghapus flag) → initDb
  // menjalankan ulang rantai migrasi, tapi fungsi ini tetap dilewati.
  await run("UPDATE db_meta SET value = '61' WHERE key = 'schema_version'");
  await initDb();
  const verD = await one("SELECT value FROM db_meta WHERE key = 'schema_version'");
  check('Migrasi D: initDb ulang menulis kembali skema 62', verD?.value === '62', `value=${verD?.value}`);
  const afterD2 = await sql("SELECT party_id, COUNT(*) AS n FROM party_members WHERE role IN ('leader','secretary','member') GROUP BY party_id ORDER BY party_id");
  check('Migrasi D: initDb ulang tidak memindah siapa pun (flag menahan)', JSON.stringify(beforeD) === JSON.stringify(afterD2));
} catch (e) {
  console.error('[migrate-party-redistribution-check] ERROR:', e);
  failed++;
} finally {
  try { await closeDb(); } catch {}
}

console.log(`\n[migrate-party-redistribution-check] SELESAI: ${passed} lolos, ${failed} gagal`);
process.exit(failed ? 1 : 0);
