// Parlementer — samakan waktu respons login untuk email tak terdaftar
// (v8.0.42, Lane 14 — pelengkap anti-enumerasi v8.0.21).
//
// Latar: v8.0.21 menyamakan PESAN error login (email tak terdaftar dan
// password salah sama-sama 'Email atau kata sandi salah.'), tapi WAKTU
// respons masih bocor: email tak terdaftar dijawab dalam ~1 ms (hanya
// lookup DB), sementara password salah butuh satu verifikasi bcrypt
// cost 10 (~100 ms di VM ini, lihat src/bcrypt-pool.js). Selisih ~100×
// itu cukup bagi penyerang untuk menebak email mana yang punya akun
// hanya dengan mengukur waktu — pesan generik jadi sia-sia.
//
// Perbaikan: jalur email tak terdaftar ikut menjalankan satu verifikasi
// bcrypt atas hash dummy (hasilnya dibuang), sehingga kedua jalur
// membayar biaya bcrypt yang sama. Hash dummy dihitung SEKALI (malas)
// lewat hashPassword yang sama seperti produksi — cost-nya persis sama
// dengan verifikasi password asli, jadi tidak ada yang bisa dibedakan
// dari waktu respons.
//
// BUKAN kunci akun: tidak ada hitungan gagal, tidak ada pemblokiran —
// perintah bos v5.7.17 (seksi [47] test/e2e.js: kunci brute-force login
// dicabut dan "tidak dipasang ulang, selamanya") tetap dipatuhi. Yang
// disamakan hanya WAKTU, bukan nasib akun.
import { hashPassword, verifyPassword } from './bcrypt-pool.js';

let dummyHashPromise = null;

// Verifikasi bcrypt dummy: selalu salah, selalu memakan waktu satu
// verifikasi bcrypt. Gagal verifikasi (apa pun sebabnya) tidak boleh
// merusak login — perlindungan waktu bersifat best-effort.
export async function verifyDummyPassword(password) {
  try {
    if (!dummyHashPromise) dummyHashPromise = hashPassword('parlementer-dummy-tidak-pernah-cocok');
    const hash = await dummyHashPromise;
    await verifyPassword(password, hash);
  } catch { /* hasil dibuang; login tetap dijawab generik oleh pemanggil */ }
}
