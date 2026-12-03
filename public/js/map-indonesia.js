// ---------- PETA INDONESIA ASLI (Natural Earth, domain publik) ----------
// Bentuk provinsi asli untuk peta besar (#/map), menggantikan poligon
// stilasi MAP_SHAPES di app.js (v2.5.0).
//
// SUMBER + LISENSI (wajib dicatat — aset gratis, bukan bajakan):
//   Natural Earth — ne_10m_admin_1_states_provinces v5.1.1
//   https://www.naturalearthdata.com/ (diunduh 3 Des 2026)
//   "Natural Earth data is in the public domain."
//   File: public/data/indonesia-provinces.geojson (33 provinsi, disederhanakan
//   mapshaper Visvalingam 8% keep-shapes: 961 KB -> 93 KB; sumber + lisensi
//   juga tercatat di properti top-level file GeoJSON itu).
//
// PEMETAAN wilayah game (17, src/db.js REGIONS) -> provinsi Natural Earth:
//   15 wilayah 1:1 (nama sama persis). Pengecualian (3):
//   - Jakarta        -> "Jakarta Raya" (nama di NE 5.1.1).
//   - Papua          -> "Papua" + "Papua Barat" DIGABUNG (NE 5.1.1 belum
//     memecah Papua jadi 6 provinsi baru — batas lamanya dipakai).
//   - Kalimantan Timur di NE 5.1.1 masih mencakup area Kalimantan Utara
//     (belum ada provinsi "Kalimantan Utara" di data ini).
//   16 provinsi lain (Aceh, Riau, Jambi, Bengkulu, Lampung, Bangka-Belitung,
//   Banten, Yogyakarta, Kalimantan Tengah, Sulawesi Tengah, Sulawesi Tenggara,
//   Sulawesi Barat, Gorontalo, Maluku, Maluku Utara) jadi LATAR non-interaktif
//   supaya peta menampilkan bentuk Indonesia utuh — seperti MAP_BG_LAND lama
//   (Malaya, Borneo utara, Papua Nugini, Mindanao tetap dari MAP_BG_LAND).
//
// CARA KERJA: loadIndonesiaMapShapes() fetch GeoJSON sekali (cache), lalu
// membangun bentuk per wilayah game: { polys, poly, extra, sats, label }.
// - polys: semua ring pulau di atas ambang (terbesar dulu, maks 12/wilayah).
// - poly/extra: ring ke-1/ke-2 (kompatibel dengan renderer lama).
// - label: centroid ring terbesar [lon, lat] — dipakai bila coords server
//   jatuh di laut (Kepulauan Riau + Sumatera Barat; coords server 15/17
//   wilayah lain sudah di dalam poligon aslinya — dicek 3 Des 2026).
// - sats: [] (pulau kecil kini poligon asli, bukan lingkaran).
// GAGAL APA PUN (fetch gagal, data rusak, satu wilayah hilang) ->
// kembalikan null dan renderer memakai MAP_SHAPES lama. Peta tidak pernah
// pecah karena aset ini.
//
// GAYA (panduan brand TanMalaka §06): garis tepi utama Oxblood #7D1C1B,
// detail teknis Ink #191410, variasi Ochre #CC9F5F / Clay #A68260 /
// Shadow #C49B73 — diterapkan di CSS (.map-region dkk.), bukan di sini.

// Nama provinsi Natural Earth per wilayah game (dipakai sebagai cek
// kelengkapan — semua 17 harus ada, kalau tidak fallback total).
const INDONESIA_REGION_PROVINCES = {
  'Kepulauan Riau': ['Kepulauan Riau'],
  'Jakarta': ['Jakarta Raya'],
  'Jawa Barat': ['Jawa Barat'],
  'Jawa Tengah': ['Jawa Tengah'],
  'Jawa Timur': ['Jawa Timur'],
  'Sumatera Utara': ['Sumatera Utara'],
  'Sumatera Barat': ['Sumatera Barat'],
  'Sumatera Selatan': ['Sumatera Selatan'],
  'Kalimantan Barat': ['Kalimantan Barat'],
  'Kalimantan Timur': ['Kalimantan Timur'],
  'Kalimantan Selatan': ['Kalimantan Selatan'],
  'Sulawesi Selatan': ['Sulawesi Selatan'],
  'Sulawesi Utara': ['Sulawesi Utara'],
  'Bali': ['Bali'],
  'Nusa Tenggara Barat': ['Nusa Tenggara Barat'],
  'Nusa Tenggara Timur': ['Nusa Tenggara Timur'],
  'Papua': ['Papua', 'Papua Barat'],
};

// Luas ring (shoelace, derajat^2) — untuk mengurutkan pulau & ambang.
function indonesiaRingArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  }
  return a / 2;
}

// Centroid ring (rata-rata titik — sama dengan centroid() di app.js).
function indonesiaRingCentroid(ring) {
  let x = 0, y = 0;
  for (const [lo, la] of ring) { x += lo; y += la; }
  return [x / ring.length, y / ring.length];
}

// Titik di dalam ring? (ray casting; ring = [[lon, lat], ...]).
function indonesiaPointInRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if (((yi > lat) !== (yj > lat)) && (lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

// Jangkar label [lon, lat]: coords server ([lat, lon]) bila jatuh di dalam
// poligon asli; kalau tidak, centroid pulau TERDEKAT dari coords itu (bukan
// pulau terbesar — Kepulauan Riau: pulau terbesarnya Natuna di utara, label
// harus tetap di dekat Batam/Bintan tempat coords servernya). Bila tidak ada
// bentuk/coords, kembalikan coords apa adanya (atau null).
function indonesiaLabelAnchor(shape, coordsLatLon) {
  if (shape && coordsLatLon && shape.polys.some((pg) => indonesiaPointInRing(coordsLatLon[1], coordsLatLon[0], pg))) {
    return [coordsLatLon[1], coordsLatLon[0]];
  }
  if (shape?.label) {
    if (!coordsLatLon) return shape.label;
    let best = shape.label, bestD = Infinity;
    for (const pg of shape.polys) {
      const c = indonesiaRingCentroid(pg);
      const d = (c[0] - coordsLatLon[1]) ** 2 + (c[1] - coordsLatLon[0]) ** 2;
      if (d < bestD) { bestD = d; best = c; }
    }
    return best;
  }
  if (coordsLatLon) return [coordsLatLon[1], coordsLatLon[0]];
  return null;
}

// Ambang pulau: ring < 0.002 derajat^2 (~1px di viewBox 1000x360) dibuang —
// bintik yang tidak kelihatan. Maks 12 poligon per wilayah.
const INDONESIA_MIN_RING_AREA = 0.002;
const INDONESIA_MAX_POLYS = 12;

let _indonesiaShapesCache = null;
let _indonesiaShapesTried = false;

async function loadIndonesiaMapShapes() {
  if (_indonesiaShapesCache) return _indonesiaShapesCache;
  if (_indonesiaShapesTried) return null;
  _indonesiaShapesTried = true;
  try {
    const res = await fetch('/data/indonesia-provinces.geojson');
    if (!res.ok) return null;
    const gj = await res.json();
    if (!gj || !Array.isArray(gj.features)) return null;
    const shapes = {};
    const bg = [];
    for (const f of gj.features) {
      const game = f.properties?.game_region || null;
      const geom = f.geometry;
      if (!geom) continue;
      const parts = geom.type === 'Polygon' ? [geom.coordinates]
        : geom.type === 'MultiPolygon' ? geom.coordinates : [];
      const rings = [];
      for (const poly of parts) {
        for (const ring of poly) {
          const a = Math.abs(indonesiaRingArea(ring));
          if (a < INDONESIA_MIN_RING_AREA) continue;
          rings.push({ ring, area: a });
        }
      }
      rings.sort((a, b) => b.area - a.area);
      const polys = rings.slice(0, INDONESIA_MAX_POLYS).map((x) => x.ring);
      if (!polys.length) continue;
      if (game) {
        const cur = shapes[game] || { polys: [] };
        cur.polys.push(...polys);
        shapes[game] = cur;
      } else {
        bg.push(...polys);
      }
    }
    for (const key of Object.keys(shapes)) {
      const s = shapes[key];
      s.polys.sort((a, b) => Math.abs(indonesiaRingArea(b)) - Math.abs(indonesiaRingArea(a)));
      s.polys = s.polys.slice(0, INDONESIA_MAX_POLYS);
      s.poly = s.polys[0];
      s.extra = s.polys[1] || null;
      s.sats = [];
      s.label = indonesiaRingCentroid(s.polys[0]);
    }
    // Kelengkapan: semua 17 wilayah game harus ada — kalau tidak, fallback.
    const missing = Object.keys(INDONESIA_REGION_PROVINCES).filter((k) => !shapes[k]);
    if (missing.length) return null;
    _indonesiaShapesCache = { shapes, bg };
    return _indonesiaShapesCache;
  } catch { return null; }
}
