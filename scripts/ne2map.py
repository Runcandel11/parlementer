# Konversi Natural Earth 50m admin_1 (domain publik) -> MAP_SHAPES game.
# - 33 provinsi Indonesia dipetakan ke 17 wilayah game (lihat MAP_PROVINSI).
# - Hanya cincin luar; koordinat dibulatkan 1 desimal (presisi peta game).
# - Pulau kecil (< ambang) dibuang kecuali cincin terbesar tiap wilayah.
# - Daratan sekitar (Malaya, Borneo utara, Papua Nugini, Mindanao) ikut
#   diganti dari data yang sama (bukan gambar tangan lagi).
# Jalankan: python3 /tmp/ne2map.py > /tmp/map-shapes.js
# Konversi Natural Earth 50m admin_1 (domain publik) -> blok MAP_SHAPES
# untuk public/js/app.js. Jalankan: python3 scripts/ne2map.py
# (mengunduh ne_50m_admin_1_states_provinces.geojson ~2,3 MB bila belum
# ada di folder yang sama, lalu mencetak blok MAP_SHAPES ke stdout).
# Tempel hasilnya menggantikan blok MAP_SHAPES di app.js (jaga app.js
# < 10.375 baris — satu wilayah per baris, tanpa komentar per wilayah).
import json, math, os, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
GEOJSON = os.path.join(HERE, 'ne_50m_admin_1_states_provinces.geojson')
if not os.path.exists(GEOJSON):
    print('# mengunduh Natural Earth 50m admin_1 ...')
    urllib.request.urlretrieve(
        'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_1_states_provinces.geojson',
        GEOJSON)
ne = json.load(open(GEOJSON))
feats = ne['features']

MAP_PROVINSI = {
    'Aceh': 'Sumatera Utara', 'Sumatera Utara': 'Sumatera Utara',
    'Riau': 'Sumatera Utara',
    'Sumatera Barat': 'Sumatera Barat',
    'Jambi': 'Sumatera Selatan', 'Sumatera Selatan': 'Sumatera Selatan',
    'Bengkulu': 'Sumatera Selatan', 'Lampung': 'Sumatera Selatan',
    'Bangka-Belitung': 'Sumatera Selatan',
    'Banten': 'Jawa Barat', 'Jawa Barat': 'Jawa Barat',
    'Jakarta Raya': 'Jakarta',
    'Yogyakarta': 'Jawa Tengah', 'Jawa Tengah': 'Jawa Tengah',
    'Jawa Timur': 'Jawa Timur', 'Bali': 'Bali',
    'Nusa Tenggara Barat': 'Nusa Tenggara Barat',
    'Nusa Tenggara Timur': 'Nusa Tenggara Timur',
    'Kalimantan Barat': 'Kalimantan Barat',
    'Kalimantan Tengah': 'Kalimantan Timur',
    'Kalimantan Timur': 'Kalimantan Timur',
    'Kalimantan Selatan': 'Kalimantan Selatan',
    'Sulawesi Utara': 'Sulawesi Utara', 'Gorontalo': 'Sulawesi Utara',
    'Sulawesi Tengah': 'Sulawesi Utara', 'Maluku Utara': 'Sulawesi Utara',
    'Sulawesi Barat': 'Sulawesi Selatan',
    'Sulawesi Selatan': 'Sulawesi Selatan',
    'Sulawesi Tenggara': 'Sulawesi Selatan',
    'Maluku': 'Papua', 'Papua Barat': 'Papua', 'Papua': 'Papua',
    'Kepulauan Riau': 'Kepulauan Riau',
}

def rings_of(geom):
    # -> daftar cincin luar saja, tiap cincin = daftar [lon, lat]
    out = []
    if geom['type'] == 'Polygon':
        out.append(geom['coordinates'][0])
    elif geom['type'] == 'MultiPolygon':
        for poly in geom['coordinates']:
            out.append(poly[0])
    return out

def area(ring):
    s = 0.0
    for i in range(len(ring) - 1):
        x1, y1 = ring[i]; x2, y2 = ring[i + 1]
        s += x1 * y2 - x2 * y1
    return abs(s) / 2

def bbox(ring):
    xs = [p[0] for p in ring]; ys = [p[1] for p in ring]
    return max(xs) - min(xs), max(ys) - min(ys)

def clean(ring):
    # bulatkan 1 desimal + buang titik duplikat berurutan
    pts = []
    for lon, lat in ring:
        p = [round(lon, 1), round(lat, 1)]
        if not pts or pts[-1] != p:
            pts.append(p)
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts.pop()
    return pts

REGION_COORDS = {  # [lat, lon] dari src/game.js
    'Kepulauan Riau': [0.92, 104.45], 'Jakarta': [-6.21, 106.85],
    'Jawa Barat': [-6.91, 107.61], 'Jawa Tengah': [-6.97, 110.42],
    'Jawa Timur': [-7.26, 112.75], 'Sumatera Utara': [3.59, 98.67],
    'Sumatera Barat': [-0.95, 100.35], 'Sumatera Selatan': [-2.99, 104.76],
    'Kalimantan Barat': [-0.03, 109.32], 'Kalimantan Timur': [-0.50, 117.15],
    'Kalimantan Selatan': [-3.32, 114.59], 'Sulawesi Selatan': [-5.15, 119.43],
    'Sulawesi Utara': [1.47, 124.85], 'Bali': [-8.67, 115.22],
    'Nusa Tenggara Barat': [-8.58, 116.12],
    'Nusa Tenggara Timur': [-10.18, 123.58], 'Papua': [-2.53, 140.72],
}

regions = {}
for f in feats:
    p = f['properties']
    if p.get('iso_a2') != 'ID':
        continue
    name = p.get('name')
    game = MAP_PROVINSI.get(name)
    if not game:
        print(f'// PERINGATAN: provinsi tanpa pemetaan: {name}')
        continue
    for ring in rings_of(f['geometry']):
        r = clean(ring)
        if len(r) < 3:
            continue
        a = area(r)
        w, h = bbox(r)
        regions.setdefault(game, []).append((a, w, h, r))

print('// Bentuk wilayah dari Natural Earth 50m admin_1 (domain publik,')
print('// naturalearth.s3.amazonaws.com/50m_cultural/ne_50m_admin_1_states_provinces.zip).')
print('// 33 provinsi digabung ke 17 wilayah game (lihat MAP_PROVINSI di skrip konversi).')
print('// Koordinat dibulatkan 1 desimal; pulau sangat kecil dibuang.')
print('const MAP_SHAPES = {')
total_pts = 0
for game in ['Kepulauan Riau', 'Jakarta', 'Jawa Barat', 'Jawa Tengah', 'Jawa Timur',
             'Sumatera Utara', 'Sumatera Barat', 'Sumatera Selatan',
             'Kalimantan Barat', 'Kalimantan Timur', 'Kalimantan Selatan',
             'Sulawesi Selatan', 'Sulawesi Utara', 'Bali',
             'Nusa Tenggara Barat', 'Nusa Tenggara Timur', 'Papua']:
    rings = regions.get(game, [])
    # Poligon UTAMA = cincin yang titik tengahnya paling dekat dengan
    # koordinat DB wilayah (supaya tanda "?" + label tetap di tempatnya,
    # mis. Kepri: Bintan/Batam, bukan Natuna yang jauh di utara).
    lat, lon = REGION_COORDS[game]
    def centroid(t):
        r = t[3]
        return (sum(p[0] for p in r) / len(r), sum(p[1] for p in r) / len(r))
    def dist(t):
        cx, cy = centroid(t)
        return (cx - lon) ** 2 + (cy - lat) ** 2
    # Utama = cincin TERBESAR di antara yang dekat koordinat DB (<=2.5
    # derajat); kalau tidak ada, cincin terbesar keseluruhan. Ini
    # mencegah poligon utama jadi pulau kecil yang kebetulan tepat di
    # titik koordinat (mis. Kepri).
    near = [t for t in rings if dist(t) <= 2.5 ** 2]
    pool = near if near else rings
    main_t = max(pool, key=lambda t: t[0])
    main = main_t[3]
    rest = sorted([t for t in rings if t[3] is not main], key=lambda t: -t[0])
    kept = [main]
    for (a, w, h, r) in rest:
        if a >= 0.02 or max(w, h) >= 0.15:
            kept.append(r)
    total_pts += sum(len(r) for r in kept)
    poly = kept[0]
    extras = kept[1:]
    line = f"  '{game}': {{ poly: {json.dumps(poly, separators=(',', ':'))}"
    if extras:
        line += f", extras: {json.dumps(extras, separators=(',', ':'))}"
    line += ' },'
    print(line)
    print(f'  // ^ {game}: {len(kept)} poligon, {sum(len(r) for r in kept)} titik')
print('};')
print(f'// TOTAL titik: {total_pts}', file=__import__('sys').stderr)

