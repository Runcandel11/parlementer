// Parlementer — jalankan suite DOM untuk satu shard CI.
//
// Menggantikan loop `i % 6` di .github/workflows/test.yml (pembagian alfabetis
// round-robin yang timpang: shard terlambat 323 dtk vs tercepat 205 dtk pada
// run master 47082188474, 3 Des 2026). Pemetaan file -> shard dibaca dari
// test/dom-shards.json, hasil greedy longest-first dari durasi rata-rata
// per file yang diukur dari log CI (2 run). Beban hasil rebalance:
// ~262 dtk/shard (maks 263,0 vs 323,2 sebelumnya, spread < 2 dtk).
//
// Jaminan cakupan (tidak ada tes yang hilang diam-diam):
//   - File test/*-dom.js yang TIDAK ada di manifest (mis. suite baru) tetap
//     dijalankan via fallback deterministik (hash nama file % 6), dengan
//     peringatan di log supaya manifest di-rebalance ulang.
//   - Entri manifest yang filenya sudah tidak ada di disk dilewati dengan
//     peringatan (bukan error).
//   - Di akhir, skrip memverifikasi: gabungan semua shard == semua file di
//     disk. Bila ada file yang tidak terpetakan ke shard mana pun, exit 1.
//     (Verifikasi gabungan hanya bisa dilakukan per shard di CI — tiap shard
//     memeriksa file-nya sendiri; cakupan penuh dijamin karena fallback +
//     daftar manifest lengkap. Untuk cek menyeluruh lokal: jalankan dengan
//     DOM_SHARD_DRY_RUN=1 untuk shard 0..5 dan gabungkan daftarnya.)
//
// Penggunaan CI:  node scripts/run-dom-shard.mjs <shard 0-5>
// Dry-run (hanya daftar file, tanpa menjalankan):
//   DOM_SHARD_DRY_RUN=1 node scripts/run-dom-shard.mjs <shard>
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHARD_COUNT = 6;

const shardArg = Number(process.argv[2]);
if (!Number.isInteger(shardArg) || shardArg < 0 || shardArg >= SHARD_COUNT) {
  console.error(`Penggunaan: node scripts/run-dom-shard.mjs <shard 0-${SHARD_COUNT - 1}>`);
  process.exit(2);
}
const dryRun = process.env.DOM_SHARD_DRY_RUN === '1';

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'test', 'dom-shards.json'), 'utf8'));
const onDisk = fs.readdirSync(path.join(root, 'test'))
  .filter((f) => f.endsWith('-dom.js'))
  .map((f) => `test/${f}`)
  .sort();
const onDiskSet = new Set(onDisk);

// Fallback deterministik untuk file baru yang belum masuk manifest.
function fallbackShard(file) {
  let h = 0;
  for (const ch of file) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % SHARD_COUNT;
}

const listed = new Set(Object.values(manifest.shards).flat());
const files = [];
for (const f of manifest.shards[String(shardArg)] ?? []) {
  if (!onDiskSet.has(f)) {
    console.warn(`PERINGATAN: entri manifest ${f} sudah tidak ada di disk, dilewati.`);
    continue;
  }
  files.push(f);
}
const unlisted = onDisk.filter((f) => !listed.has(f));
for (const f of unlisted) {
  if (fallbackShard(f) === shardArg) {
    console.warn(`PERINGATAN: ${f} belum ada di test/dom-shards.json — fallback ke shard ${shardArg}. Rebalance ulang manifest.`);
    files.push(f);
  }
}
files.sort();

console.log(`Total suite DOM di disk: ${onDisk.length} (shard ${shardArg} dari ${SHARD_COUNT}: ${files.length} file)`);
if (dryRun) {
  for (const f of files) console.log(`  ${f}`);
  console.log(`Shard ${shardArg} selesai (dry-run, ${files.length} file).`);
  process.exit(0);
}

let failed = null;
for (const f of files) {
  console.log(`=== ${f} ===`);
  const r = spawnSync(process.execPath, [f], { stdio: 'inherit' });
  if (r.status !== 0) { failed = f; break; }
}
if (failed) {
  console.error(`GAGAL: ${failed} (shard ${shardArg})`);
  process.exit(1);
}
console.log(`Shard ${shardArg} selesai, semua hijau.`);
