---
name: iklan-freca
description: Database Freca Ads Dashboard (ads.frecagroup.id) — migrasi Supabase, koneksi & refresh token Shopee Open Platform untuk toko-toko Freca. Pakai saat Fahmi minta update database iklan-freca, cek/refresh token Shopee, atau pasang jadwal refresh.
version: 1.1.0
---

# iklan-freca — database dashboard iklan + token Shopee

Web: **ads.frecagroup.id** (repo `frecagroup/iklan-freca`, Next.js di Vercel).
Database: **Supabase SELF-HOSTED lokal stack `finance`** di server-freca (sejak 28 Nov 2026) — dari container Hermes `host.orb.internal:5441`.
**Supabase cloud `rosigdyaecxavbevwdzl` = cadangan BEKU, jangan ditulis.** Jangan pakai PAT / helper cloud lama di `~/.config/freca` untuk skill ini. Script menolak host `*.supabase.co` / pooler cloud.
Tugas kamu (Hermes): semua kerjaan database & jadwal di Mac Mini. Kode web dikerjakan Claude.

Semua perintah:

```
python3 ~/.hermes/skills/iklan-freca/scripts/iklan_freca_db.py <perintah>
```

## Kredensial

Satu file khusus project ini: `~/.hermes/secrets/iklan-freca.env` (wajib `chmod 600`).
Bagian database ditulis otomatis oleh script `hermes_iklan_lokal.sh` yang dijalankan Fahmi (password Postgres diambil dari `~/server/supabase/finance/.env` di Mac Mini).

```
DB_HOST=host.orb.internal
DB_PORT=5441
DB_USER=postgres
DB_NAME=postgres
DB_PASSWORD=...                      # diisi otomatis, jangan diketik ulang di chat
SHOPEE_ENV=sandbox                   # sandbox sekarang; ganti live setelah Go-Live
SHOPEE_SHOP_PARTNER_ID=1257558       # app "Freca Shopee App" (Seller In House System)
SHOPEE_SHOP_PARTNER_KEY=...          # dari Fahmi: Test API Partner Key app itu
SHOPEE_ADS_PARTNER_ID=1257559        # app "Freca Shopee Ads" (Ads Service)
SHOPEE_ADS_PARTNER_KEY=...           # dari Fahmi: Test API Partner Key app itu
```

Aturan:
- Tidak ada `SUPABASE_ACCESS_TOKEN` / `SUPABASE_PROJECT_REF` di skill ini (itu jalur cloud — sudah tidak dipakai).
- Partner Key dari Fahmi: **tambahkan** 2 baris `SHOPEE_*_PARTNER_KEY` ke file, jangan timpa baris DB.
- Nilai di file ini selalu menang atas environment. Jangan `export` kredensial secara global.
- Jangan pernah menulis ulang password / partner key di chat atau log.
- Script menolak jalan kalau database tidak punya `public.ads_daily` + `ads.is_settings_editor()` (= bukan database Freca Ads).
- Driver Postgres dipilih otomatis: asyncpg → psycopg2 → psycopg → psql (paksa dengan `DB_DRIVER=...` kalau perlu).

## Status awal (v1.1)

- Tabel `ads.shopee_tokens` belum ada → perlu `migrate`.
- Belum ada toko Shopee terhubung. Toko dihubungkan Fahmi lewat web: Pengaturan → tab **Shopee** → **Hubungkan toko**.
- Access token Shopee habis tiap **4 jam**, refresh token **30 hari**. Kalau tidak di-refresh, toko harus dihubungkan ulang.

## Update v1.1 — Shopee Open Platform (token toko) ke database LOKAL

v1.0 memakai jalur cloud (Management API) — **jangan dipakai**, belum pernah dijalankan. v1.1 menggantikannya.

1. Pastikan `~/.hermes/secrets/iklan-freca.env` sudah ada (dibuat script `hermes_iklan_lokal.sh` Fahmi) dan berisi baris `DB_*`. Tambahkan 2 Partner Key dari Fahmi (`SHOPEE_SHOP_PARTNER_KEY`, `SHOPEE_ADS_PARTNER_KEY`). `chmod 600`.
2. `cek` → harus berakhir `HASIL: CEK OK`, baris "Database: host.orb.internal:5441/postgres sebagai postgres", "Database Freca Ads dikenali", dan kedua app "Partner ID/Key terisi".
3. `migrate` → harus berakhir `HASIL: SEMUA OK` (8 baris OK) dan ada baris "PostgREST diminta memuat ulang schema".
4. Pasang jadwal refresh tiap jam:
   - `pasang-jadwal` (crontab, menit 17 tiap jam) → `HASIL: SEMUA OK`.
   - Kalau muncul "perintah crontab tidak ada" (mis. kamu jalan di dalam container), pakai fitur jadwal/cron milik Hermes sendiri: jalankan `shopee-refresh` **tiap 1 jam**, dan laporkan ke Fahmi hanya kalau hasilnya `GAGAL`.
5. Laporan ke Fahmi: "Database iklan-freca (lokal) sudah siap untuk Shopee (migrate OK, jadwal refresh token tiap jam aktif). Silakan hubungkan toko dari Pengaturan → Shopee di ads.frecagroup.id."

Setelah Fahmi menghubungkan toko: jalankan `shopee-status` dan laporkan daftar tokonya.

## Perintah

| Perintah | Fungsi | Hasil benar |
|---|---|---|
| `cek` | cek koneksi database lokal, tabel, kredensial Shopee | `HASIL: CEK OK` |
| `migrate` | jalankan semua `sql/*.sql` (idempoten, satu transaksi per file) + verifikasi | `HASIL: SEMUA OK` |
| `verifikasi` | cek tabel, RLS, fungsi, hak akses | `HASIL: SEMUA OK` |
| `shopee-status` | daftar toko terhubung, status, masa berlaku (tanpa token) | daftar / "Belum ada toko" |
| `shopee-refresh` | perbarui token yang habis dalam 90 menit | `HASIL: SEMUA OK` |
| `shopee-refresh --semua` | perbarui semua token (mis. setelah Mac Mini mati lama) | `HASIL: SEMUA OK` |
| `pasang-jadwal` / `hapus-jadwal` | pasang / hapus crontab refresh tiap jam | `HASIL: SEMUA OK` |

Log jadwal: `~/.hermes/logs/iklan-freca-shopee.log`.

## Ganti ke Live (setelah Go-Live disetujui Shopee)

1. Fahmi kirim **Live** Partner ID/Key kedua app → ganti 4 baris `SHOPEE_*_PARTNER_*` dan `SHOPEE_ENV=live` di file kredensial (baris `DB_*` jangan diubah).
2. `cek` → `HASIL: CEK OK`.
3. Ingatkan Fahmi: env Vercel juga harus diganti (Live ID/Key + `SHOPEE_ENV=live`) lalu Redeploy, kemudian hubungkan ulang semua toko asli dari web.
Token sandbox lama tetap tersimpan tapi tidak di-refresh lagi (refresh hanya untuk `SHOPEE_ENV` yang aktif).

## Batasan

- Jangan ubah / hapus isi `ads.shopee_tokens` dengan SQL manual kecuali Fahmi minta. Putus koneksi lewat web (tombol **Putuskan**).
- Jangan menyentuh tabel lain (`ads_daily`, HPP, pajak, creative) lewat skill ini.
- Jangan membuat file SQL sendiri. Migration baru selalu datang dari Claude lewat zip skill versi baru.

## Kalau gagal

| Pesan | Artinya | Yang dilakukan |
|---|---|---|
| `Tidak bisa konek ke database host.orb.internal:5441` | stack Supabase `finance` mati / password berubah | lapor Fahmi; minta jalankan ulang `hermes_iklan_lokal.sh` |
| `DB_HOST menunjuk Supabase CLOUD` | file kredensial berisi alamat cloud | jalankan ulang `hermes_iklan_lokal.sh` (Fahmi) |
| `BUKAN database Freca Ads` | port / database salah | pastikan `DB_PORT=5441`, `DB_NAME=postgres` |
| `Tidak ada driver Postgres` | asyncpg/psycopg2/psql tidak ada | lapor Fahmi |
| `SQL gagal ... ` saat migrate | file gagal, transaksi dibatalkan (tidak ada perubahan setengah jadi) | kirim pesan error persis ke Fahmi |
| `Shopee: error_auth — Invalid refresh_token` | refresh token kedaluwarsa / toko mencabut izin | minta Fahmi **Hubungkan toko** ulang dari web untuk toko itu |
| `Shopee: error_sign` | Partner Key salah / tertukar sandbox-live | cek 4 baris SHOPEE_* dan SHOPEE_ENV |
| `Partner ID/KEY belum diisi` | kredensial Shopee kosong | minta Partner ID/Key dari Fahmi |
| `perintah crontab tidak ada` | mesin tanpa crontab | pakai fitur jadwal Hermes (lihat Update v1.0 langkah 4) |
