# Freca Ads Dashboard

Dashboard performa iklan Freca Group — **Next.js (App Router) + TypeScript + Tailwind v4 + Supabase**.
Tampilan disamakan dengan web Absensi Freca (warna, font Inter, sidebar navy, kartu, tab bawah di HP).
Bisa dipasang sebagai aplikasi (PWA, "Add to Home Screen") dengan nama **Freca Ads** dan ikon F merah.

Data di Supabase diisi otomatis oleh VPS setiap 5 menit. Web hanya membaca, kecuali aksi editor lewat RPC `ads.*` dan on/off creative lewat API route server.

## Fitur

| Halaman | Isi |
|---|---|
| **Ringkasan** (`/`) | Pilih periode (Hari ini berjalan, Kemarin, 7 hari, 30 hari, atau kalender rentang). Kartu Grand Total: GMV, Spend, ROAS, Profit, POAS, NPM, Order, CPR. Daftar produk "Perlu dicek". Satu kartu per brand. |
| **Detail Brand** (`/brand/ghazal`, `/brand/sultan-kasturi`, `/brand/freca`, `/brand/momea`) | Tabel per produk: Produk, GMV, Pesanan, Spend Iklan, CPR, ROAS, Profit, POAS, NPM + baris **Summary** tebal. Klik judul kolom untuk mengurutkan. Klik baris produk untuk membuka **Video GMV Max** produk itu: ID Post (tautan TikTok; judul video muncul saat kursor diarahkan), akun, status, Spend, GMV, Pesanan, CPR (+ badge "CPR di atas target"), ROAS, saklar On/Off; filter Berbiaya / Aktif / Dimatikan / Semua; pagination server 5/10/20 (default 10); **Target CPR** per produk (angka > 0); "Terakhir update: HH:MM WIB" di atas tabel dan di tiap panel. |
| **Tren** (`/tren`) | Grafik garis harian 30 hari (GMV, Spend, Profit) dan grafik NPM, per brand atau semua, plus tabel harian. |
| **Komparasi** (`/komparasi`, tab HP "Banding") | **Toko vs Toko** (satu periode, dua toko) atau **Periode vs Periode** (satu toko, dua periode), level **Per produk** / **Per toko**. Kartu ringkasan A vs B + perubahan (hijau membaik, merah memburuk; Spend & CPR naik = memburuk), tabel A \| B \| Δ \| % per metrik (desktop) / kartu accordion (HP), baris Summary. Toko vs Toko per produk juga menampilkan tabel produk tiap toko berdampingan. Pilihan tersimpan di URL (`?mode=periode&brand=Ghazal&a=2026-11-12_2026-11-13&b=2026-11-15_2026-11-16&level=product`) sehingga bisa dibagikan. Data dari RPC `ads.compare` & `ads.period_summary`. |
| **Pengaturan** (`/pengaturan`, tab HP "Setting") | Tab **HPP**: HPP berlaku hari ini per SKU (filter brand, cari, sembunyikan nonaktif), Ubah / Tambah SKU dengan tanggal berlaku (tidak boleh mundur), riwayat versi per SKU (hapus versi terjadwal), **Export** `.xlsx` (satu sheet per section, format Master HPP Freca) / `.csv`, **Import** `.xlsx`/`.csv` dengan pratinjau HPP lama vs baru. Tab **Pajak Spend**: persen TikTok & Shopee PPN + riwayat. **Hanya untuk editor** (`ads.is_settings_editor()`): menu tidak tampil untuk user lain dan membuka `/pengaturan` langsung diarahkan ke Ringkasan. |

| **Pengaturan → Shopee** | Hubungkan toko Shopee ke 2 app Shopee Open Platform: **Order & Produk** (Freca Shopee App, Seller In House System) dan **Iklan Shopee** (Freca Shopee Ads, Ads Service). Daftar toko terhubung, status token, masa berlaku, tombol Putuskan. Hanya editor. |
| **Campaign** (`/campaign`, hanya TikTok Shop) | Per brand: daftar campaign Product GMV Max langsung dari TikTok (aktif / semua, budget, target ROI, jumlah produk, tanda "tanggal lama"), **Buat campaign** dengan isian seperti Seller Center (nama, produk tertentu / semua produk + tanda produk yang sedang dipakai campaign aktif, target ROI & budget harian + rekomendasi TikTok, jadwal, video affiliate, percepat uji video baru, akun TikTok), Ubah budget/ROI, Nyalakan/Matikan, Duplikat. Tab **Aturan otomatis**: aturan harian per jam WIB (pilih hari) — *Buat campaign* (nama boleh `{ddmm}` dll.) atau *Matikan campaign* (nama berisi tanggal sebelum hari ini / semua aktif / berisi teks), mode **Uji coba**, tombol **Matikan semua aturan**, status eksekutor server. Tab **Riwayat**: semua aksi web & aturan. Aksi hanya untuk `ads.is_creative_editor()`. |
| **Saldo Iklan** (`/saldo`) | Saldo per brand & akun iklan = angka **Remaining** Budget Manager (Ads Manager → Billing → Payment) yang diisi tim saat top-up, dikurangi otomatis dengan spend GMV Max per jam sejak diisi (tiap 15 menit) + perkiraan cukup berapa hari. Akun Selow/Fey milik BC agency sehingga saldo tidak bisa dibaca API. |

- Badge merah untuk produk dengan **NPM < 10%** atau **profit negatif**.
- "Update terakhir: HH:MM WIB" dari tabel `sync_status`; titik hijau berubah merah bila status bukan `ok` atau data lebih dari 15 menit (3× jadwal sync 5 menit) tidak diperbarui.
- Auto-refresh tiap 5 menit + tombol Refresh (juga refresh saat aplikasi dibuka lagi dari background).
- Format Rupiah Indonesia (`Rp1.234.567`, desimal pakai koma), semua tanggal di zona **Asia/Jakarta**.
- Pemilih tanggal: satu kalender rentang dalam satu popup — klik tanggal awal lalu tanggal akhir (klik tanggal yang sama dua kali = 1 hari), preset cepat Hari ini / Kemarin / 7 hari / 30 hari / Bulan ini, tanggal setelah hari ini (WIB) tidak bisa dipilih. Desktop 2 bulan, HP 1 bulan (bottom sheet).
- Mode gelap (tombol 🌙), sama seperti Absensi.

### Creative GMV Max (on/off video)

- Data video dari view `ads_gmv_max_creative_daily` lewat RPC `ads.creative_period_summary` (agregasi rentang tanggal + pagination di server), target dari `ads_cpr_target`, kampanye aktif dari `ads_gmv_max_campaign_current`.
- **On** = video ikut kampanye (ADD), **Off** = dikeluarkan dari kampanye Product GMV Max yang sedang ENABLE (REMOVE). Kartu produk (`item_id = -1` / `PRODUCT_CARD`) tidak bisa di-on/off dan tidak ditautkan ke TikTok.
- Toggle & ubah target CPR hanya untuk `ads.is_creative_editor()` (terpisah dari editor HPP). User lain melihat angka & status saja.
- Toggle dikirim ke `POST /api/creative/toggle` (server): cek sesi → `ads.is_creative_editor()` → validasi → kampanye ENABLE dari DB → TikTok `campaign/gmv_max/creative/update` → `ads.record_creative_action` (log + preferensi On/Off, juga saat gagal). Token TikTok tidak pernah sampai ke browser.
- Status di laporan TikTok bisa tertunda ±20 menit; baris menampilkan "Menunggu sync" sampai status & preferensi selaras.

### Campaign TikTok & aturan otomatis

- Aksi web lewat `POST /api/campaign/action` (server, token `TIKTOK_ACCESS_TOKEN` hanya di Vercel): `campaign/gmv_max/create`, `campaign/status/update` (cadangan `campaign/gmv_max/update`), `campaign/gmv_max/update` (budget/ROI). Semua hasil dicatat ke `ads.tt_campaign_log`.
- Daftar & isian form: `GET /api/campaign/list`, `GET /api/campaign/options` (akun TikTok `gmv_max/identity/get`, `gmv_max/store/shop_ad_usage_check`, rekomendasi `gmv_max/bid/recommend`, katalog produk dari `ads.tt_products`).
- **Eksekutor aturan** di server-freca (mesin OrbStack `frecagroup`): `/root/grokbot-freca/campaign_rules.py` (sumber: `ops/server/campaign_rules.py`), cron root tiap menit. Aturan jalan sekali per hari dalam 90 menit setelah jamnya; aturan *matikan* didahulukan dari *buat* (satu produk hanya boleh di satu campaign aktif). Tiap 15 menit sync akun iklan per brand (dari config grokbot + `gmv_max/store/list`), katalog produk (TikTok Shop API) dan estimasi saldo. Pasang/perbarui: `bash ops/server/buat_installer.sh` → jalankan hasilnya di mesin frecagroup.

### Versi HPP & pajak

Setiap perubahan HPP/pajak disimpan sebagai **versi baru** dengan `berlaku_mulai` (hari ini atau tanggal ke depan). Profit hari-hari sebelumnya tidak berubah; profit hari ini dihitung ulang oleh VPS pada sinkron berikutnya (≤15 menit). Semua tulisan lewat RPC di schema `ads` — web tidak menulis tabel langsung.

**Syarat:** schema `ads` harus ditambahkan di Supabase → Project Settings → Data API → **Exposed schemas**. Kalau belum, halaman Komparasi/Pengaturan menampilkan "Schema ads belum di-expose di Supabase (Settings → Data API)". Pembacaan HPP/pajak memakai view read-only di schema `public` (`ads_hpp_current`, `ads_hpp_versions`, `ads_tax_current`, `ads_tax_versions`).

### Cara angka dihitung

Untuk periode lebih dari 1 hari dan baris Summary, rasio **dihitung ulang dari total**, bukan rata-rata kolom rasio:

- ROAS = GMV ÷ Spend
- POAS = Profit ÷ Spend
- NPM = Profit ÷ GMV × 100
- CPR = Spend ÷ Order

Spend sudah termasuk pajak 2%. **Profit = estimasi** (fee settlement riil, cancel/RTS 30 hari, HPP master).

## Keamanan

- Semua halaman wajib login (Supabase Auth email + password). Cek sesi dilakukan di server (`proxy.ts`) sebelum halaman dirender.
- Hanya user yang sudah terdaftar yang bisa masuk — **tidak ada halaman daftar**. Matikan juga pendaftaran publik di Supabase (lihat langkah 2).
- Frontend hanya memakai **anon key**. **Service role key jangan pernah** dimasukkan ke env Vercel / kode web — hanya dipakai di VPS.
- RLS aktif: `SELECT` hanya untuk role `authenticated`; tidak ada policy insert/update/delete untuk web.
- `TIKTOK_ACCESS_TOKEN` hanya env **server** (tanpa `NEXT_PUBLIC_`), dibaca di `app/api/creative/toggle/route.ts`, tidak pernah dikirim ke klien atau di-log. API route memakai anon key + cookie sesi user (bukan service role) dan menolak user tanpa sesi (401), non-editor creative (403), serta request dari origin lain.
- On/off creative & target CPR hanya untuk email yang lolos `ads.is_creative_editor()`; ini terpisah dari editor HPP.
- **Menu Pengaturan hanya untuk email di `ads.settings_editors`; user lain hanya bisa melihat.** Status editor diambil dari RPC `ads.is_settings_editor()` sekali per sesi (diulang saat refresh atau user berganti). User view-only tidak melihat menu Pengaturan, dan membuka `/pengaturan` langsung diarahkan ke Ringkasan; bila cek gagal, user diperlakukan sebagai bukan editor. Ringkasan, Detail Brand, Tren, dan Komparasi tetap bisa dibuka semua user yang login. Penolakan sebenarnya tetap di database: semua RPC tulis (`ads.set_hpp`, `ads.import_hpp`, `ads.set_tax`, `ads.delete_future_version`) menolak non-editor.

### Halaman Shopee (`/shopee`)

- Menu khusus **Shopee**: Total, Per Toko (klik kartu → filter produk & harian), Per Produk, Harian. Halaman TikTok (Ringkasan, Detail Brand, Tren, Komparasi) tidak memakai data Shopee. Rencana berikutnya (setelah data Shopee dipastikan benar): satu halaman dengan tab Semua / TikTok / Shopee.
- Data dari `public.shopee_daily` (per tanggal WIB × toko × produk), diisi Hermes (`shopee-sync`, tiap 30 menit, 3 hari terakhir) dari Shopee Open API: order (`get_order_list`/`get_order_detail`) dan iklan (`get_all_cpc_ads_daily_performance`, kampanye produk). Pajak spend dari Pengaturan → Pajak Spend → Shopee PPN. Profit Shopee belum dihitung.

### Shopee Open Platform (koneksi toko)

- **Hubungkan toko** → `GET /api/shopee/connect/[app]` (cek sesi + `ads.is_settings_editor()`, cookie state httpOnly 15 menit) → halaman otorisasi Shopee → `GET /api/shopee/callback/[app]?code&shop_id` → tukar code jadi token (server) → `ads.shopee_save_token` → kembali ke Pengaturan → Shopee.
- Token disimpan di `ads.shopee_tokens` (RLS tanpa policy, hak tabel dicabut dari anon/authenticated → **web tidak bisa membaca token**). Web hanya melihat `ads.shopee_connections()` (tanpa token) dan memutus lewat `ads.shopee_disconnect`.
- Partner ID/Key hanya env server (`SHOPEE_*`, tanpa `NEXT_PUBLIC_`). `SHOPEE_ENV=sandbox|live`.
- Access token Shopee habis 4 jam, refresh token 30 hari: di-refresh **Hermes** (server-freca) tiap jam lewat skill `ops/hermes-skill/iklan-freca` (`shopee-refresh`), langsung ke Postgres lokal stack `finance` (`host.orb.internal:5441`) — bukan Supabase cloud (beku). Migration di `supabase/migrations/`, salinan untuk Hermes via `npm run sync-ops`.
- Redirect URL Domain di console Shopee = `https://ads.frecagroup.id` (atau set `SHOPEE_REDIRECT_BASE`).

## Deploy

### 1. Siapkan database

Supabase → **SQL Editor** → New query → paste isi [`supabase/schema.sql`](supabase/schema.sql) → **Run**.
Membuat tabel `ads_daily` + `sync_status`, index, dan RLS. Aman dijalankan ulang.

> Kalau tabel sudah dibuat oleh VPS, file ini tetap aman: `create table if not exists` tidak mengubah tabel yang ada, lalu RLS & policy diterapkan.
> Pastikan `ads_daily` punya unique key `(date, brand, product)` supaya upsert dari VPS tidak menggandakan baris.

### 2. Atur Auth

Supabase → **Authentication**:

1. **Sign In / Providers → Email**: aktif. Matikan **Allow new users to sign up** (supaya tidak ada yang bisa daftar sendiri).
2. **Users → Add user → Create new user**: isi email + password untuk tiap orang yang boleh melihat dashboard (centang *Auto Confirm User*).
3. **URL Configuration → Site URL**: isi URL Vercel (mis. `https://iklan-freca.vercel.app`).

### 3. Deploy ke Vercel

1. Vercel → **Add New… → Project** → Import repo GitHub `frecagroup/iklan-freca`.
2. Framework: **Next.js** (terdeteksi otomatis). Build command & output biarkan default.
3. **Environment Variables** (Production + Preview):

   | Nama | Nilai |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API → Project URL |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase → Project Settings → API → `anon` `public` key |
   | `TIKTOK_ACCESS_TOKEN` | Access token TikTok Business API — **server only** (jangan diberi `NEXT_PUBLIC_`). Dipakai on/off creative GMV Max. |
   | `SHOPEE_ENV` | `sandbox` (Test Partner ID/Key) atau `live` (setelah Go-Live) — server only |
   | `SHOPEE_SHOP_PARTNER_ID` / `SHOPEE_SHOP_PARTNER_KEY` | app **Freca Shopee App** — server only |
   | `SHOPEE_ADS_PARTNER_ID` / `SHOPEE_ADS_PARTNER_KEY` | app **Freca Shopee Ads** — server only |

4. **Deploy**. Setelah env diubah, lakukan **Redeploy** (env `NEXT_PUBLIC_*` dibaca saat build).

Setiap push ke `main` akan otomatis deploy ulang.

### 4. Pasang di HP

- **Android (Chrome)**: buka URL → menu ⋮ → **Tambahkan ke layar utama / Install app**.
- **iPhone (Safari)**: buka URL → tombol Share → **Add to Home Screen**.

## Jalankan lokal

```bash
cp .env.example .env.local   # isi URL & anon key
npm install
npm run dev                  # http://localhost:3000
npm run lint && npm run build # cek sebelum push
```

Butuh Node.js ≥ 20.9.

## Struktur

```
app/
  (dash)/layout.tsx        # shell: sidebar (desktop) + header & tab bawah (HP)
  (dash)/page.tsx          # Ringkasan
  (dash)/brand/[slug]/     # Detail per brand
  (dash)/tren/             # Grafik tren
  (dash)/komparasi/        # Komparasi toko vs toko / periode vs periode
  (dash)/pengaturan/       # Setting HPP & Pajak Spend
  api/creative/toggle/     # POST on/off creative GMV Max (server, panggil TikTok)
  login/                   # Halaman login
  globals.css              # token warna & tema dari web Absensi
components/                # UI (ui.tsx & toast.tsx disalin dari Absensi), tabel, grafik, filter periode
  creative-panel.tsx       # panel Video GMV Max di Detail Brand (filter, sort, pagination, target CPR, toggle)
  date-range-picker.tsx    # kalender rentang satu popup (dipakai Ringkasan, Detail Brand, Tren, Komparasi)
  form.tsx                 # input Rupiah/persen/tanggal, drawer, tab pill
  compare/                 # kartu ringkasan & tabel komparasi
  settings/                # tab HPP (edit, riwayat, import) & tab Pajak
lib/
  data.tsx                 # periode, auto-refresh, useQuery, query Supabase (paginasi 1000 baris)
  settings.ts              # view HPP/pajak + RPC ads.set_hpp / import_hpp / set_tax / delete_future_version
  hpp-file.ts              # export/import Master HPP (.xlsx via exceljs, .csv)
  compare.ts               # RPC ads.compare & ads.period_summary + format Δ/%
  metrics.ts               # agregasi & aturan peringatan
  format.ts                # format Rupiah / tanggal WIB
  supabase/client.ts       # browser client (anon key)
  supabase/server.ts       # server client untuk API route (anon key + cookie sesi)
  creative.ts              # RPC/view creative GMV Max, label status, panggil /api/creative/toggle
proxy.ts                   # wajib login di semua halaman (Next.js 16 "proxy", pengganti middleware)
public/
  manifest.json, sw.js     # PWA
  icon-*.png, apple-touch-icon.png   # ikon F Freca latar merah
supabase/schema.sql        # tabel + RLS
scripts/make_icons.py      # generate ulang ikon (Pillow)
```

## Catatan

- Brand yang dikenali: Ghazal, Sultan Kasturi, Freca, Momea (`lib/metrics.ts` → `BRANDS`). Brand baru dari VPS tetap muncul di Ringkasan; tambahkan ke `BRANDS` agar punya tab & halaman detail.
- Batas NPM peringatan: `NPM_THRESHOLD = 10` di `lib/metrics.ts`.
- Kolom `npm` diasumsikan dalam persen (12,5 = 12,5%). Dashboard sendiri menghitung NPM dari profit ÷ GMV.
