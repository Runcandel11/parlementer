// Parlementer — regenerasi test/dom-shards.json dari durasi per file.
//
// Alur ukur durasi (sekali per rebalance, dari log CI):
//   1. Ambil 1-2 run hijau terbaru:  gh api repos/Runcandel11/parlementer/actions/runs/<id>/jobs
//   2. Unduh log tiap job DOM shard: gh run view <run> --repo Runcandel11/parlementer --job <job-id> --log
//   3. Durasi per file = selisih timestamp antar baris penanda `=== test/... ===`
//      (rata-ratakan antar run; per-file stabil — delta antar run < 1 dtk pada
//      pengukuran 3 Des 2026, 128 file).
//   4. Simpan sebagai test/dom-shard-timings.json:
//      { "timings_avg_s": { "test/xxx-dom.js": 12.3, ... } }
//   5. Jalankan skrip ini — menulis ulang test/dom-shards.json (timings +
//      pemetaan shard) dengan greedy longest-first: file terlama dulu, selalu
//      ke shard yang bebannya paling ringan. Hasil 3 Des 2026: beban
//      [261.9, 262.2, 263.0, 262.0, 261.7, 261.8] dtk (maks 263,0 vs 323,2).
//
// Penggunaan: node scripts/rebalance-dom-shards.mjs [test/dom-shard-timings.json]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHARD_COUNT = 6;
const timingsPath = process.argv[2] ?? path.join(root, 'test', 'dom-shard-timings.json');

const input = JSON.parse(fs.readFileSync(timingsPath, 'utf8'));
const timings = input.timings_avg_s ?? input;
const files = Object.keys(timings).sort();

// Validasi: semua file timings harus ada di disk.
const onDisk = new Set(
  fs.readdirSync(path.join(root, 'test')).filter((f) => f.endsWith('-dom.js')),
);
const missing = files.filter((f) => !onDisk.has(path.basename(f)));
if (missing.length > 0) {
  console.error(`File timings tidak ada di disk: ${missing.join(', ')}`);
  process.exit(1);
}
const unmeasured = [...onDisk].map((f) => `test/${f}`).filter((f) => !(f in timings));
if (unmeasured.length > 0) {
  console.warn(`PERINGATAN: ${unmeasured.length} file di disk tanpa durasi terukur — dimasukkan dengan durasi median: ${unmeasured.join(', ')}`);
  const sorted = Object.values(timings).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  for (const f of unmeasured) timings[f] = median;
}

const bins = Array.from({ length: SHARD_COUNT }, () => []);
const loads = new Array(SHARD_COUNT).fill(0);
for (const f of Object.keys(timings).sort((a, b) => timings[b] - timings[a])) {
  const bi = loads.indexOf(Math.min(...loads));
  bins[bi].push(f);
  loads[bi] += timings[f];
}
const prevManifest = JSON.parse(fs.readFileSync(path.join(root, 'test', 'dom-shards.json'), 'utf8'));
const prevMax = Math.max(...(prevManifest._meta?.loads_s ?? [0]));

const manifest = {
  _meta: {
    generated: new Date().toISOString().slice(0, 10),
    method: 'Greedy longest-first bin packing dari durasi rata-rata per file (lihat header skrip ini untuk cara ukur).',
    source_runs: input._meta?.source_runs ?? prevManifest._meta?.source_runs ?? [],
    files: Object.keys(timings).length,
    total_suite_s: Math.round(Object.values(timings).reduce((a, b) => a + b, 0) * 10) / 10,
    loads_s: loads.map((x) => Math.round(x * 10) / 10),
    previous_max_s: Math.round(prevMax * 10) / 10,
    note: 'File test/*-dom.js baru yang belum ada di manifest tetap dijalankan oleh scripts/run-dom-shard.mjs (fallback hash nama file -> shard, dengan peringatan).',
  },
  timings_avg_s: Object.fromEntries(Object.entries(timings).sort()),
  shards: Object.fromEntries(bins.map((list, i) => [String(i), [...list].sort()])),
};
fs.writeFileSync(path.join(root, 'test', 'dom-shards.json'), JSON.stringify(manifest, null, 1) + '\n');
console.log(`Manifest ditulis: ${manifest._meta.files} file, beban/shard: ${manifest._meta.loads_s.join(', ')} dtk (maks ${Math.max(...manifest._meta.loads_s)} vs sebelumnya ${manifest._meta.previous_max_s}).`);
