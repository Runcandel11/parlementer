// Parlementer — pembuatan aplikasi Express.
// Dipisah dari listen() agar app yang sama bisa jalan dua cara:
//   - mode server biasa:  node server.js   (Render / lokal)
//   - mode serverless:    api/index.js     (Vercel Serverless Function)
// Route, middleware, dan aturan main TIDAK berubah di antara keduanya.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import compression from 'compression';
import express from 'express';
import { initDb, isPg, one } from './db.js';
import { registerCore } from './api-core.js';
import { registerCivic } from './api-civic.js';
import { registerSocial } from './api-social.js';
import { registerMilitary } from './api-military.js';
import { registerAdmin } from './api-admin.js';
import { registerMod } from './api-mod.js';
import { registerCs } from './api-cs.js';
import { registerAppeals } from './api-appeals.js';
import { registerPasswordReset } from './api-password-reset.js';
import { registerAccount } from './api-account.js';
import { registerLaw } from './api-law.js';
import { registerShares } from './api-shares.js';
import { registerFreelance } from './freelance.js';
import { registerIssues } from './api-issues.js';
import { registerPush } from './api-push.js';
import { registerTransfer } from './api-transfer.js';
import { registerDeposit } from './api-deposit.js';
import { registerBank } from './api-bank.js';
import { registerAntiGanda } from './api-antiganda.js';
import { getUserIdFromReq } from './util.js';
import { getMandatoryVoteForUser } from './api-civic.js';
import { maybeTick, ensureElections } from './tick.js';
import { maybeAutoWork } from './auto-work.js';
import { dbRateLimit } from './rate-limit.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // Di belakang proxy (Render / Vercel) agar req.ip = IP asli pengguna.
  // Penting untuk rate limit auth: tanpa ini semua pengguna terlihat satu IP
  // (IP proxy) dan akan saling memblokir.
  app.set('trust proxy', 1);

  // Kompresi gzip respons (v5.7.3, poles backend): JSON API + aset statis
  // teks (HTML/CSS/JS) yang > 1 KB dikompres bila klien mengirim
  // Accept-Encoding: gzip — hemat bandwidth 60–75% untuk payload besar
  // (mis. /api/world, /api/me, app.js) dan mempercepat load di koneksi
  // lambat. Threshold 1 KB (default paket compression): respons kecil
  // tidak dikompres karena overhead-nya lebih besar dari hematnya.
  // Gambar (PNG/JPG) tidak dikompres — sudah terkompres. Referensi:
  // https://www.neeltech.me/blog/express-compression-middleware-gzip-bundle-speed
  // https://www.lighthouse-aimetrics.com/blog/express-node-ssr-performance
  app.use(compression({ threshold: 1024 }));

  // Pengalihan permanen: siapa pun yang masih membuka lewat Vercel
  // (parlementer.vercel.app) otomatis dipindah ke domain baru
  // https://parlementer.my.id. Hanya aktif bila host berakhiran
  // .vercel.app — di VPS (domain/IP sendiri) tidak berpengaruh.
  // 308 menjaga method + body (aman untuk POST API).
  app.use((req, res, next) => {
    const host = String(req.headers.host || '');
    if (host.endsWith('.vercel.app')) {
      return res.redirect(308, 'https://parlementer.my.id' + req.originalUrl);
    }
    next();
  });

  // Batas body JSON 3 MB (dulu 1 MB): artikel dengan sampul (500 KB) +
  // thumbnail (50 KB) + 3 gambar di isi (3 × 300 KB) bisa mencapai ~2 MB
  // dalam base64 — 1 MB akan menolak artikel bergambar yang sah sebelum
  // sampai ke validasi handler. Batas per-bidang tetap ditegakkan di
  // handler masing-masing (avatar 500 KB, sampul 500 KB, gambar isi 300 KB).
  app.use(express.json({ limit: '3mb' }));

  // Security headers (manual, tanpa dependensi baru). CSP mengizinkan
  // Google Fonts (dipakai UI) dan skrip/gaya dari origin sendiri saja —
  // DITAMBAH 'wasm-unsafe-eval' (v5.7.5): decoder HEIC libheif-js (WASM,
  // lazy-load) butuh kompilasi WebAssembly; token ini HANYA mengizinkan
  // WASM, TIDAK mengizinkan eval() / string skrip JS.
  // DITAMBAH AdinPlay (v4.4.0, iklan berhadiah): library tag dimuat dari
  // api.adinplay.com; video VAST datang dari berbagai CDN iklan (media-src
  // https:), unit VPAID jalan di iframe lintas-origin (frame-src https:),
  // dan piksel pelacak iklan memakai img https:. Ini pelonggaran yang
  // disengaja untuk iklan; skrip tetap hanya dari 'self' + AdinPlay.
  // DITAMBAH Monetag (v6.0.7, banner In-Page Push): tag site-wide dimuat
  // dari nap5k.com (zona 12375708), quge5.com (MultiTag 317348),
  // al5sm.com (OnClick 12375605) dan 5gvci.com (Push 12375573) — TANPA
  // keempat host ini di script-src, CSP menolak tag dan iklan TIDAK PERNAH
  // tampil di browser sungguhan (temuan 29 Nov 2026 — kemungkinan penyebab
  // cek visual 03:25 tidak melihat iklan). connect-src ikut ditambah
  // (tag boleh beacon/fetch ke host-nya sendiri); img-src/media-src/
  // frame-src sudah 'https:' sehingga konten iklan tidak perlu ditambah.
  // DITAMBAH jhnwr.com + my.rtmark.net (fix banner 29 Nov 2026 — CACAT
  // CSP, penyebab iklan #/ads tidak pernah tampil sejak v6.0.7): tag
  // nap5k.com/tag.min.js ternyata BUKAN berdiri sendiri — ia mengambil
  // SDK dari https://jhnwr.com/sdk.js (fetch), meminta feed iklan ke
  // https://jhnwr.com/resolve?ruid=… (fetch) dan mengambil ID perangkat
  // dari https://my.rtmark.net/gid.js (XHR). Ketiga panggilan itu ke host
  // di luar daftar CSP → browser memblokir semuanya → SDK tidak pernah
  // dimuat → tidak ada feed → tidak ada iklan yang dirender (temuan dari
  // bedah tag.min.js asli + verifikasi HTTP 200 jhnwr.com/sdk.js).
  // Tanpa kedua host ini, banner #/ads mustahil tampil apa pun yang
  // dilakukan pemain (LIO, 29 Nov: "itu iklan ko ga muncul").
  // CSP dipisah ke konstanta supaya rute /ads-frame.html bisa memakai
  // varian yang sama dengan frame-ancestors 'self' (bingkai iklan
  // same-origin — tanpa itu iframe anti-bocor tidak bisa dimuat).
  const CSP_VALUE =
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://api.adinplay.com https://nap5k.com https://quge5.com https://al5sm.com https://5gvci.com https://jhnwr.com https://my.rtmark.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
    "font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; media-src 'self' https:; connect-src 'self' https://api.adinplay.com https://nap5k.com https://quge5.com https://al5sm.com https://5gvci.com https://jhnwr.com https://my.rtmark.net; frame-src https:; frame-ancestors 'none'";
  const CSP_ADS_FRAME_VALUE = CSP_VALUE.replace("frame-ancestors 'none'", "frame-ancestors 'self'");
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', CSP_VALUE);
    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // ID korelasi per request API (v8.0.0, poles backend Lane 1): setiap
  // respons /api/* membawa header X-Request-Id — UUID v4 yang digenerate
  // server, atau ID yang dikirim klien bila valid (token aman 1..128
  // karakter: huruf/angka/./_/-). ID yang sama ikut tersimpan di
  // req.requestId (dipakai error handler: tercetak di log server + ikut di
  // badan JSON error) supaya laporan pemain ("saya kena 500") bisa
  // dilacak ke baris log yang tepat tanpa menebak waktu/IP. ID klien yang
  // tidak valid (spasi, karakter kontrol, terlalu panjang) diabaikan dan
  // diganti UUID server — header tidak pernah berisi nilai mentah klien.
  // Hanya /api/*: aset statis + halaman tidak butuh korelasi.
  // Cache-Control: no-store di semua respons API (v8.0.60, poles backend
  // Lane 1): JSON API adalah state game yang berubah tiap detik — tanpa
  // header ini, browser/proxy boleh menerapkan heuristic caching pada
  // GET /api/* (mis. /api/world, /api/me) dan menyajikan state basi
  // (saldo/energi lama) dari cache. no-store memaksa tiap GET API selalu
  // ke server. Hanya /api/*: aset statis + halaman tetap pakai
  // Cache-Control sendiri (public, max-age=0 + stale-while-revalidate).
  // X-Response-Time di semua respons API (v8.0.73, poles backend Lane 1):
  // waktu proses server per request, dalam milidetik — membantu diagnosis
  // laporan pemain ("API lemot") tanpa menebak dari log: header ini
  // menunjukkan berapa lama server mengerjakan request itu (bukan waktu
  // jaringan). Diukur dari middleware /api/ masuk sampai header respons
  // dikirim, lewat pembungkus res.writeHead — Node memanggil writeHead
  // (eksplisit maupun implisit saat flush header) untuk SEMUA respons,
  // jadi header ini ada juga di 404/429/500, bukan hanya 200. Format
  // "<ms>ms" 3 desimal, mengikuti konvensi paket response-time. Hanya
  // /api/*: halaman + aset statis tidak membawa header.
  const REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
  app.use('/api/', (req, res, next) => {
    const supplied = String(req.headers['x-request-id'] || '');
    const id = REQUEST_ID_RE.test(supplied) ? supplied : randomUUID();
    req.requestId = id;
    res.setHeader('X-Request-Id', id);
    res.setHeader('Cache-Control', 'no-store');
    const t0 = process.hrtime.bigint();
    const origWriteHead = res.writeHead.bind(res);
    res.writeHead = (...args) => {
      if (!res.headersSent) {
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        res.setHeader('X-Response-Time', `${ms.toFixed(3)}ms`);
      }
      return origWriteHead(...args);
    };
    next();
  });

  // Rate limit auth berbasis DB (v8.0.0, Lane 14): 30 req/menit per IP
  // untuk SEMUA /api/auth/ (login, register, captcha, forgot-password,
  // me, logout) — kebijakan SAMA seperti limiter in-memory sebelumnya,
  // hanya penyimpanannya pindah ke tabel rate_limits (pola yang sama
  // seperti register 20/IP/hari + forgot-password 10/IP/jam).
  // Alasan: limiter in-memory hilang tiap restart/deploy — dan VPS
  // me-restart server tiap ada merge ke master (auto-pull ~4 menit),
  // jadi penyerang mendapat jatah 30/menit yang segar berkali-kali
  // sehari. Versi DB-backed bertahan melewati restart dan konsisten
  // antar instance (lihat src/rate-limit.js).
  // BUKAN kunci akun: ini batas per IP, bukan per akun — login gagal
  // beruntun dari satu akun TIDAK mengunci akun itu (perintah bos
  // v5.7.17: kunci brute-force login dicabut dan "tidak dipasang ulang,
  // selamanya"); yang dibatasi hanya laju request dari satu IP.
  // Fail-open bila DB error (pola dbRateLimit) — gangguan DB tidak boleh
  // memblokir semua pemain; batas tetap ditegakkan saat DB sehat.
  app.use('/api/auth/', dbRateLimit({
    keyFn: (req) => 'auth:' + (req.ip || 'unknown'),
    max: 30,
    windowMs: 60_000,
    message: 'Terlalu banyak percobaan. Tunggu sebentar.',
  }));

  // Tick harian dicek di setiap request API (jalan saat ada yang membuka game).
  // Ini satu-satunya mekanisme tick di serverless: tidak ada proses yang
  // jalan terus, jadi tidak ada setInterval di sana.
  // Kerja otomatis Premium (v4.5.0) ikut dicek di sini — throttle internal
  // (1× per 5 menit) membuatnya murah; di server biasa interval 10 menit
  // di server.js juga memanggilnya.
  app.use('/api/', (req, res, next) => { maybeTick().catch(() => {}); maybeAutoWork().catch(() => {}); next(); });

  // Penjaga akun banned: akun yang di-ban tidak bisa memakai API game apa
  // pun (klaim, latih, kerja, pasar, chat, dll.) walau sesinya masih hidup.
  // Yang dikecualikan: auth (login/logout/me), /api/me (layar banned butuh
  // status akun), sistem banding, dan /api/world + /api/health +
  // /api/public/announcements (publik). Login akun banned
  // memang diizinkan (lihat api-core.js) agar pemain bisa membuka layar
  // banned dan mengajukan banding — tanpa sesi itu banding tidak mungkin.
  app.use('/api/', async (req, res, next) => {
    const p = req.path;
    if (p.startsWith('/auth/') || p === '/me' || p.startsWith('/appeals') ||
        p.startsWith('/admin/appeals') || p === '/world' || p === '/health' ||
        p === '/public/announcements') return next();
    const uid = getUserIdFromReq(req);
    if (!uid) return next(); // tanpa sesi: authRequired di route yang menolak.
    try {
      const u = await one('SELECT is_banned FROM users WHERE id = ?', [uid]);
      if (u?.is_banned) {
        return res.status(403).json({ error: 'Akun ini dibanned. Ajukan banding untuk memulihkan akses.' });
      }
    } catch { /* DB belum siap — biarkan route yang menangani. */ }
    next();
  });

  // Penjaga pemilu wajib (v7.0.31, perintah pemilik 30 Nov 2026 08:30 WIB):
  // warga yang WAJIB memilih (lihat getMandatoryVote di api-civic.js)
  // tidak bisa melakukan aksi gameplay apa pun sampai ia memilih — lapis
  // server dari route guard klien, supaya pemain tidak bisa lolos dengan
  // memanggil API langsung. Hanya metode MUTASI (POST/PUT/PATCH/DELETE)
  // yang ditolak; membaca data tetap boleh (klien butuh /api/me +
  // /api/elections untuk tahu + melaksanakan kewajibannya). Yang
  // dikecualikan (bukan gameplay): auth (login/logout), sistem banding,
  // semua endpoint pemilu (memilih/nominasi/daftar/petisi), profil
  // (ganti nama/bio/avatar), push (pengaturan perangkat), tanda-baca
  // (notifikasi/pengumuman/chat), blokir chat (pengaturan), kirim chat
  // GLOBAL (pesan aktivasi pertama — BUG #105 double lock: pemain
  // wajib-memilih yang belum terverifikasi harus bisa chat dulu, karena
  // voting sendiri ditolak chat-gate 403 needsChat sampai akun aktif),
  // dan penanda tutorial selesai. Admin + CS dikecualikan di getMandatoryVote.
  // Tanpa sesi: authRequired di route yang menolak.
  app.use('/api/', async (req, res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    const p = req.path;
    if (p.startsWith('/auth/') || p.startsWith('/appeals') || p.startsWith('/admin/appeals') ||
        p.startsWith('/elections') || p.startsWith('/profile') || p.startsWith('/push/') ||
        p === '/notifications/read' || p === '/announcements/read' ||
        p === '/chat/global' || p === '/chat/read' || p === '/chat/block' || p === '/chat/unblock' ||
        p === '/tutorial/done') return next();
    const uid = getUserIdFromReq(req);
    if (!uid) return next();
    try {
      const mv = await getMandatoryVoteForUser(uid);
      if (mv) {
        return res.status(403).json({ error: '🗳️ Pemilu sedang berlangsung — kamu wajib memilih dulu sebelum bisa main. Buka halaman Pemilu untuk memilih.', mustVote: mv });
      }
    } catch { /* DB belum siap — biarkan route yang menangani. */ }
    next();
  });

  // Penjaga chat pertama (v8.0.0, perintah pemilik 4 Des 2026 17:00 WIB;
  // v8.0.0: pemain LAMA juga wajib — grandfathering dicabut):
  // akun belum terdaftar (citizens.chat_verified_at = 0) tidak bisa
  // melakukan aksi game apa pun sampai ia mengirim 1 pesan valid di chat
  // global — lapis server dari banner klien, supaya pemain tidak bisa
  // lolos dengan memanggil API langsung. Pola sama seperti penjaga pemilu
  // wajib di atas: hanya metode MUTASI (POST/PUT/PATCH/DELETE) yang
  // ditolak; membaca data tetap boleh (klien butuh /api/me + /api/chat
  // untuk tahu + melaksanakan kewajibannya). Yang dikecualikan: auth
  // (login/logout/daftar), sistem banding, kirim chat GLOBAL (pesan
  // aktivasi itu sendiri), dan tanda-baca/blokir chat. Admin dikecualikan
  // (akun staf, bukan pemain baru). Pemain LAMA juga kena sejak v8.0.0
  // (perintah pemilik 4 Des 17:31 WIB): migrasi migrateChatVerifiedAll
  // me-reset chat_verified_at = created_at (backfill v8.0.0) ke 0 — mereka
  // wajib chat 1× juga. Yang sudah aktivasi lewat chat sungguhan
  // (chat_verified_at > created_at) tidak ikut di-reset. Tanpa sesi:
  // authRequired di route yang menolak.
  // CHAT_GATE_OFF=1 (hanya tes — disetel test/test-env.js): mematikan
  // gate ini supaya ~150 suite lama yang mendaftar lalu langsung beraksi
  // tetap jalan; perilaku gate yang sebenarnya dibuktikan test/chat-gate-dom.js
  // yang menghapus variabel ini sebelum menyalakan server.
  app.use('/api/', async (req, res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    if (process.env.CHAT_GATE_OFF === '1') return next();
    const p = req.path;
    if (p.startsWith('/auth/') || p.startsWith('/appeals') || p.startsWith('/admin/appeals') ||
        p === '/chat/global' || p === '/chat/read' || p === '/chat/block' || p === '/chat/unblock' ||
        // Foto profil wajib (v8.0.0, anti-bot): upload/hapus foto adalah
        // aksi aktivasi photo-gate — harus bisa dilakukan SEBELUM pesan
        // global pertama, supaya urutan "foto dulu, baru chat" bisa jalan.
        // Tanpa ini, pemain baru terkunci dua arah: photo-gate menolak
        // chat sebelum foto, chat-gate menolak foto sebelum chat.
        p === '/profile/avatar' || p === '/profile/avatar/delete') return next();
    const uid = getUserIdFromReq(req);
    if (!uid) return next();
    try {
      const row = await one('SELECT c.chat_verified_at AS v, u.is_admin AS adm FROM citizens c JOIN users u ON u.id = c.user_id WHERE c.user_id = ?', [uid]);
      if (!row || row.adm || Number(row.v) > 0) return next();
      return res.status(403).json({ error: 'Akunmu belum aktif — kirim 1 pesan di chat global dulu untuk mulai main.', needsChat: true });
    } catch { /* DB belum siap — biarkan route yang menangani. */ }
    next();
  });

  // Penjaga foto profil wajib (v8.0.0, perintah pemilik 5 Des 2026 11:55 WIB —
  // sistem anti-bot baru): SEMUA pemain, lama maupun baru, WAJIB punya foto
  // profil — tanpa foto, akun terkunci di bagian foto profil dan tidak bisa
  // main/mutasi sampai foto dipasang. TIDAK ada grandfathering (berbeda
  // dengan chat-gate v8.0.0 yang sempat me-grandfather pemain lama).
  // Pola sama seperti penjaga chat pertama: hanya metode MUTASI
  // (POST/PUT/PATCH/DELETE) yang ditolak; membaca data tetap boleh (klien
  // butuh /api/me + halaman profil untuk tahu + melaksanakan kewajibannya).
  // Yang dikecualikan: auth (login/logout/daftar), sistem banding, dan aksi
  // aktivasinya sendiri (upload + hapus foto — hapus tetap boleh supaya
  // pemain bisa ganti foto; sesudah hapus, gate langsung berlaku lagi).
  // Urutan: foto DULU, baru chat — penjaga chat mengecualikan /profile,
  // jadi foto bisa dipasang sebelum pesan global pertama; sebaliknya
  // /chat/global TIDAK dikecualikan di sini (chat = main, baru boleh
  // sesudah foto terpasang). Admin dikecualikan (akun staf, bukan pemain).
  // PHOTO_GATE_OFF=1 (hanya tes — disetel test/test-env.js): mematikan
  // gate ini supaya ~150 suite lama yang mendaftar lalu langsung beraksi
  // tetap jalan; perilaku gate yang sebenarnya dibuktikan
  // test/photo-gate-dom.js yang menghapus variabel ini sebelum menyalakan
  // server.
  app.use('/api/', async (req, res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    if (process.env.PHOTO_GATE_OFF === '1') return next();
    const p = req.path;
    if (p.startsWith('/auth/') || p.startsWith('/appeals') || p.startsWith('/admin/appeals') ||
        p === '/profile/avatar' || p === '/profile/avatar/delete') return next();
    const uid = getUserIdFromReq(req);
    if (!uid) return next();
    try {
      const row = await one('SELECT avatar, is_admin AS adm FROM users WHERE id = ?', [uid]);
      if (!row || row.adm || (row.avatar && String(row.avatar).length > 0)) return next();
      return res.status(403).json({ error: 'Wajib pasang foto profil dulu untuk main — buka Profil lalu tekan "Ubah Foto".', needsPhoto: true });
    } catch { /* DB belum siap — biarkan route yang menangani. */ }
    next();
  });

  registerCore(app);
  registerCivic(app);
  registerSocial(app);
  registerMilitary(app);
  registerAdmin(app);
  registerMod(app);
  registerCs(app);
  registerAppeals(app);
  registerPasswordReset(app);
  registerAccount(app);
  registerLaw(app);
  registerShares(app);
  registerFreelance(app);
  registerIssues(app);
  registerPush(app);
  registerTransfer(app);
  registerDeposit(app);
  registerBank(app);
  registerAntiGanda(app);

  // Mode SQLite (tes + lokal): jangan sajikan skrip iklan eksternal ke jsdom.
  // Suite DOM memuat index.html lewat jsdom (resources: 'usable',
  // runScripts: 'dangerously'); tag Monetag (nap5k.com dkk.) melempar
  // uncaught TypeError di jsdom dan membunuh proses node (exit 1) — CI DOM
  // shard merah deterministik sejak tag 12375708 masuk master (29 Nov 2026).
  // Produksi (VPS + Vercel) selalu memakai Postgres (DATABASE_URL terisi)
  // sehingga tidak pernah kena strip ini; file public/index.html TIDAK
  // pernah diubah — yang di-strip hanya salinan yang disajikan ke klien.
  // AdSense: tag-nya TIDAK BOLEH dihapus utuh — app.js membaca client ID
  // dari src tag itu (adsenseClientId()) untuk mengisi slot banner
  // (tanpa tag, data-ad-client kosong + status 'Pustaka AdSense tidak
  // ditemukan'). Sebagai ganti, src eksternal ditulis ulang ke stub lokal
  // /js/adsbygoogle.js (hanya array kosong window.adsbygoogle — tidak ada
  // kode Google yang jalan). Alasan: build show_ads_impl.js AdSense
  // 1 Des 2026 memanggil document.elementFromPoint (tidak ada di jsdom)
  // → uncaught TypeError → proses node mati (exit 1) → CI DOM shard
  // merah di SEMUA shard. gtag tetap tidak di-strip (tidak crash jsdom).
  // Tes penjaga: test/no-ads-in-test-mode.js (sajian tes bersih dari
  // pagead2.googlesyndication.com); test/conversion-dom.js memeriksa tag
  // AdSense di FILE mentah (bukan sajian); test/ads-dom.js memeriksa slot
  // banner terisi client ID dari stub.
  const AD_SCRIPT_HOSTS = ['nap5k.com', 'quge5.com', 'al5sm.com', '5gvci.com'];
  const ADSENSE_SRC_RE = /https:\/\/pagead2\.googlesyndication\.com\/pagead\/js\/adsbygoogle\.js\?client=([^"'\s>]+)/;
  const STRIP_AD_SCRIPTS = !process.env.DATABASE_URL;
  const INDEX_PATH = path.join(__dirname, '..', 'public', 'index.html');
  function stripAdScripts(html) {
    if (!STRIP_AD_SCRIPTS) return html;
    return html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, (m) => {
      if (m.includes('pagead2.googlesyndication.com')) return m.replace(ADSENSE_SRC_RE, '/js/adsbygoogle.js?client=$1');
      return AD_SCRIPT_HOSTS.some((h) => m.includes(h)) ? '' : m;
    });
  }
  function sendIndex(req, res) {
    if (!STRIP_AD_SCRIPTS) return res.sendFile(INDEX_PATH);
    try {
      // Samakan dengan express.static untuk .html: max-age=0 tanpa
      // stale-while-revalidate (pintu masuk aplikasi harus divalidasi).
      // Tanpa ini, mode tes menyajikan / tanpa header Cache-Control.
      res.setHeader('Cache-Control', 'public, max-age=0');
      res.type('html').send(stripAdScripts(fs.readFileSync(INDEX_PATH, 'utf8')));
    } catch { res.sendFile(INDEX_PATH); }
  }

  // Bingkai iklan #/ads (anti-bocor, 29 Nov 2026): tag Monetag hidup di
  // dalam iframe same-origin /ads-frame.html. Halaman ini BOLEH di-frame
  // oleh origin sendiri (SAMEORIGIN + frame-ancestors 'self') — tanpa
  // override ini, header global (DENY + 'none') memblokir iframe.
  // Mode tes (tanpa DATABASE_URL): sajikan stub TANPA tag, supaya jsdom
  // tidak pernah mengunduh/mengeksekusi tag Monetag (tag crash di jsdom).
  const ADS_FRAME_STUB = '<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Iklan</title></head><body><!-- Bingkai iklan (stub mode tes: tanpa tag) --></body></html>';
  app.get('/ads-frame.html', (req, res, next) => {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Content-Security-Policy', CSP_ADS_FRAME_VALUE);
    if (STRIP_AD_SCRIPTS) return res.type('html').send(ADS_FRAME_STUB);
    next();
  });

  // Frontend statis + SPA fallback.
  if (STRIP_AD_SCRIPTS) app.get(['/', '/index.html'], (req, res) => sendIndex(req, res));
  // Performa ringan (ukur dulu, 1 Des 2026): express.static default
  // mengirim `Cache-Control: public, max-age=0`, sehingga TIAP kunjungan
  // memvalidasi ulang semua aset (JS/CSS/gambar) ke server — di koneksi
  // lambat itu 6+ round trip sebelum halaman bisa dipakai. Ditambah
  // `stale-while-revalidate=86400`: browser memakai salinan cache
  // LANGSUNG sambil memvalidasi di latar belakang — kunjungan ulang
  // terasa instan, dan kunjungan berikutnya sudah memakai file baru bila
  // ada deploy. File .html (index.html, ads-frame.html) TETAP max-age=0
  // tanpa SWR: itu pintu masuk aplikasi, harus selalu divalidasi supaya
  // perubahan struktur langsung terlihat. ETag tetap dikirim (bawaan
  // express.static) sehingga validasi latar tetap murah (304).
  app.use(express.static(path.join(__dirname, '..', 'public'), {
    setHeaders(res, filePath) {
      if (/\.html?$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=0');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=0, stale-while-revalidate=86400');
      }
      // Website-ringan fase 1 (1 Des 2026): `mime@1.x` bawaan Express 4
      // tidak mengenal .avif → dikirim application/octet-stream, dan
      // dengan `X-Content-Type-Options: nosniff` browser MENOLAK
      // memakainya sebagai gambar. Paksa image/avif di sini.
      if (/\.avif$/i.test(filePath)) res.setHeader('Content-Type', 'image/avif');
    },
  }));
  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Endpoint tidak ditemukan.' });
    sendIndex(req, res);
  });

  // Error handler: pesan 500 generik ke klien (detail + stack hanya di log
  // server). Pesan 4xx yang disengaja (validasi, otorisasi) tetap apa adanya.
  // ID korelasi (v8.0.0): ikut di log + badan JSON error supaya laporan
  // pemain bisa dilacak ke baris log yang tepat.
  app.use((err, req, res, _next) => {
    console.error('[error]', req.requestId || '-', err);
    const status = err.status || 500;
    const body = { error: status >= 500 ? 'Terjadi kesalahan server.' : (err.message || 'Terjadi kesalahan.') };
    if (req.requestId) body.requestId = req.requestId;
    if (status >= 500) return res.status(status).json(body);
    // 429 yang dilempar route (mis. klaim premium: batas harian / jeda)
    // membawa err.retryAfter (detik) — teruskan sebagai header Retry-After
    // (v8.0.0), sama seperti penolakan limiter di rate-limit.js + app.js.
    if (status === 429 && Number.isFinite(err.retryAfter) && err.retryAfter > 0) {
      res.setHeader('Retry-After', String(Math.ceil(err.retryAfter)));
    }
    res.status(status).json(body);
  });

  return app;
}

export const app = createApp();

// Inisialisasi satu kali: schema + seed + jadwal pemilu.
// Di serverless, cold start pertama menjalankan ini; promise di-cache agar
// request yang datang bersamaan tidak menjalankan init dua kali (seed bisa
// terduplikasi). Bila gagal, cache di-reset agar percobaan berikutnya bisa
// mengulang — bukan gagal selamanya.
let readyPromise = null;
export function ensureReady() {
  if (!readyPromise) {
    readyPromise = (async () => {
      if (process.env.VERCEL && !isPg) {
        throw new Error('DATABASE_URL belum disetel — isi di Vercel Project Settings → Environment Variables (Postgres Neon). SQLite lokal tidak bisa dipakai di Vercel.');
      }
      await initDb();
      await ensureElections();
    })().catch((e) => { readyPromise = null; throw e; });
  }
  return readyPromise;
}

// Default export: handler serverless (req, res).
// Vercel mendeteksi file bernama `app` yang mengimpor express (di root atau
// di src/) sebagai entry aplikasi Express, dan runtime-nya menuntut default
// export berupa function/server — tanpanya deploy gagal dengan
// "Invalid export found in module .../src/app.js. The default export must
// be a function or server" (FUNCTION_INVOCATION_FAILED, exit 1).
// Karena itu handler didefinisikan DI SINI (bukan hanya di api/index.js):
// baik Vercel memuat api/index.js maupun src/app.js langsung sebagai entry,
// keduanya valid dan perilakunya sama (init DB dulu, lalu Express).
// server.js (mode server biasa) tidak memakai export ini.
export default async function handler(req, res) {
  await ensureReady();
  // Tunggu respons Express benar-benar selesai dikirim sebelum fungsi selesai.
  // Kalau hanya `return app(req, res)`, runtime bisa membekukan fungsi saat
  // promise resolve padahal handler async di dalam route belum selesai.
  await new Promise((resolve, reject) => {
    res.once('finish', resolve);
    res.once('close', resolve);
    try {
      app(req, res);
    } catch (err) {
      reject(err);
    }
  });
}
