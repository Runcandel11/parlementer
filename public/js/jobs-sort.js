// Parlementer — pemilih urutan lowongan (v8.0.35, Lane 11).
// Server sudah lama mendukung ?sort=salary|level di GET /api/jobs, tapi
// klien tidak pernah memakainya (selalu urutan terbaru). Modul ini dimuat
// SEBELUM app.min.js (lihat index.html); app.js memanggil fungsi-fungsi
// di sini dengan guard `typeof ... === 'function'` (pola yang sama
// seperti tutorial.js / photo-gate.js). Pilihan bertahan selama sesi.
let jobsSort = 'new';
function jobsSortQuery() { return jobsSort === 'new' ? '' : '?sort=' + jobsSort; }
function jobsSortHtml() {
  return `<div class="row" style="margin-bottom:8px"><label class="small" style="flex:1">Urutkan lowongan:
    <select id="jobs-sort" style="max-width:220px">
      <option value="new" ${jobsSort === 'new' ? 'selected' : ''}>Terbaru</option>
      <option value="salary" ${jobsSort === 'salary' ? 'selected' : ''}>Gaji tertinggi</option>
      <option value="level" ${jobsSort === 'level' ? 'selected' : ''}>Level terendah</option>
    </select></label></div>`;
}
function wireJobsSort() {
  // Ganti urutan lowongan — muat ulang daftar dari server dengan ?sort=...
  document.querySelector('#jobs-sort')?.addEventListener('change', (e) => { jobsSort = e.target.value; ROUTES.jobs(); });
}
