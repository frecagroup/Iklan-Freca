# Freca Ads Dashboard — panduan untuk Claude Code

Dashboard performa iklan Freca Group (Fahmi, CEO). Live di **https://ads.frecagroup.id**.
Repo `frecagroup/Iklan-Freca` → Vercel deploy otomatis dari push ke `main`.
Bahasa: UI, komentar, commit, PR, dan jawaban ke Fahmi dalam **bahasa Indonesia santai, langsung, terstruktur**, dengan trade-off yang jujur.

## Stack & perintah
- Next.js 16 (app router), React, TypeScript, Tailwind. Data dari Supabase lewat RPC di schema `ads`.
- `npm run dev` · `npx tsc --noEmit -p .` · `npx eslint .` · `npx next build` — ketiganya wajib lolos sebelum push.
- `next dev` membuat file `AGENTS.md` → **hapus sebelum commit**.
- `npm run sync-ops` menyalin `supabase/migrations/*.sql` ke `ops/hermes-skill/iklan-freca/sql/`.

## Struktur penting
| Path | Isi |
|---|---|
| `app/(dash)/` | halaman: beranda, brand/[slug], tren, komparasi, shopee, **campaign**, **saldo**, pengaturan |
| `app/api/campaign/{list,options,action}` | API server TikTok Marketing (token hanya di env Vercel `TIKTOK_ACCESS_TOKEN`) |
| `app/api/creative/toggle` | on/off creative GMV Max |
| `lib/data.ts` | `useQuery`, `useAdsRows`, `useDashboard` |
| `lib/tiktok/server.ts` | server-only: `ttGet/ttPost`, `gmvAccount`, `buildCreateBody`, `identityItem`, `addIdentities`, `setStatus` |
| `lib/tiktok/campaign.ts` | tipe + helper client (renderName, nameDate, validateConfig, sortIdentities, MAX_IDENTITIES=50) |
| `components/campaign/*` | form (Seller-Center-like), daftar campaign + metrik + creative, aturan otomatis, riwayat |
| `components/product-table.tsx` | tabel produk (thumbnail, cari, panel creative) |
| `components/app-shell.tsx` | sidebar; di HP pakai drawer (tombol ☰) |
| `supabase/migrations/000N_*.sql` | migration berurutan |
| `ops/hermes-skill/iklan-freca/` | skill Hermes (SKILL.md + `scripts/iklan_freca_db.py` + `sql/`) |
| `ops/server/campaign_rules.py` | eksekutor aturan campaign di server (cron tiap menit) |
| `ops/server/buat_installer.sh` | membuat `pasang_campaign_rules.sh` (template + .py base64) |

## Infrastruktur (Mac Mini "server-freca")
- Server = Mac Mini M4, host SSH `server` (Tailscale). Kerja di mesin OrbStack `frecagroup` (Ubuntu, TZ Europe/Berlin):
  `ssh server '~/.orbstack/bin/orb -m frecagroup -u root bash -s' < skrip.sh > hasil.txt 2>&1`
  Untuk macOS server sendiri: `ssh server 'bash -s' < skrip.sh`. `ssh vps` **tidak bisa** diberi perintah tambahan (punya RemoteCommand sendiri).
- Di skrip `bash -s`: proses anak wajib diberi `</dev/null`, **kecuali** baris python heredoc (`python3 - <<'PY'`), karena `</dev/null` di situ menimpa heredoc.
- **grokbot** `/root/grokbot-freca`: `sync_dashboard.py` (cron */5) mengisi Supabase; `common.py` (`ads_get`, `shop_call`, `scrub`, `ADS`), `daily_report.BRANDS` (key: brand, prefix, store, ads, groups; nama produk = `groups` lalu `R.name_of(prefix,id)`), psycopg2 ada di `vendor/`, DB di `.env.supabase` (`ADS_DB_URL`, role `ads_writer`).
- **Supabase** self-hosted lokal (stack finance, `host.orb.internal:5441`).
- **Hermes** (agent Telegram, container `hermes`): memegang semua kerja database (migrate). Skill di `/home/admin/hermes/opt-data/.hermes/skills/iklan-freca` (ada 2 lokasi); cron Hermes di `/home/admin/hermes/opt-data/cron/jobs.json`.
- **OpenClaw**: `tiktok_refresh.sh` jam 23.00 WIB me-refresh token TikTok Shop → `/home/admin/.openclaw/secrets/tiktok-shop.env`; `salin_token_openclaw.sh` (cron root menit 10) menyalinnya ke grokbot.

## Alur kerja database (wajib)
1. Tambah migration baru (jangan ubah migration yang sudah jalan). File **harus aman dijalankan ulang**, karena skill menjalankan ulang semua `sql/*.sql`.
2. Uji di PGlite. `npm run sync-ops`, naikkan `version` di SKILL.md, tambah bagian "Update vX.Y" (perintah + hasil yang benar), tambah cek di `cmd_verifikasi`.
3. Zip folder skill → Fahmi kirim ke Hermes dengan pesan:
   `Ini skill "iklan-freca" versi X.Y. Ekstrak ke SEMUA lokasi skill iklan-freca (timpa yang lama, .venv dipertahankan), baca SKILL.md. Jalankan bagian "Update vX.Y". Laporkan hasil tiap langkah utuh. Jangan tulis ulang token/password di chat.`
4. Kalau `ops/server/campaign_rules.py` berubah: `bash ops/server/buat_installer.sh <out>`, lalu jalankan installernya di server. Installer aman dijalankan ulang, mem-backup file lama + crontab, dan tidak menduplikasi cron.

## Aturan keamanan (dari Fahmi — selalu)
- **Jangan pernah mencetak token/secret.** Di prompt/skrip pakai placeholder. Output skrip server disaring (`sed` → `[DISAMARKAN]`).
- **Backup file env sebelum diubah.**
- **Jangan SSH/ubah VPS lama 217.15.167.219.** Jangan redeploy Vercel manual.
- Grok/grokbot **tidak boleh** me-refresh token TikTok Shop; satu-satunya jalur refresh adalah `tiktok_refresh.sh` 23.00 WIB.
- Skrip cek ke server: **read-only** kecuali Fahmi menyetujui perubahan.
- **Merge PR hanya setelah Fahmi bilang OK/merge.** Buat PR via REST: `gh api repos/frecagroup/Iklan-Freca/pulls -f title -f head -f base -F body=@file` (GraphQL diblokir di sebagian lingkungan); merge `gh api -X PUT …/pulls/N/merge -f merge_method=squash`; cek Vercel lewat commit status API.

## TikTok Marketing API v1.3 (fakta yang sudah terbukti)
- Token diotorisasi 117 akun iklan dan ADMIN di 10 BC. **Tidak** punya izin `/store/product/get/` dan `/identity/get/` → katalog produk diambil dari TikTok Shop API (`/product/202309/products/search` + detail untuk gambar) oleh eksekutor.
- Akun GMV Max eksklusif per toko: Ghazal **Fey 0135** (7573542814160650256), Sultan Kasturi **Fey 0137**, Freca **Fey 0001**, Momea **Fey 0002**. Semua milik BC agency → saldo API 0, jadi saldo **diinput manual** (angka Remaining di Budget Manager) lalu server menguranginya dengan spend per jam.
- Sudah terbukti live: create campaign (tanpa akun TikTok), disable campaign (status/update).
- **Akun TikTok (identity_list):** kirim persis seperti `/gmv_max/identity/get/`:
  - `TTS_TT` → `store_id`;
  - `BC_AUTH_TT` → `identity_authorized_bc_id`, dan `identity_authorized_shop_id` **hanya kalau** TikTok mencantumkannya. **Jangan ditebak:** akun BC milik BC toko sendiri ditolak kalau diberi ID toko.
  - `unavailable_reason` OCCUPIED tidak berarti eksklusif; di Seller Center akun itu tetap "Tersedia". Semua akun bisa dicentang, maksimal 50.
  - TikTok menolak seluruh create (40002) kalau ada 1 akun bermasalah, tanpa menyebut akun mana. Karena itu: create tanpa akun, lalu `addIdentities` menambahkan akun via `/campaign/gmv_max/update/` dengan bisection, dan akun yang ditolak dilewati.
- Aturan TikTok: satu produk hanya boleh di satu campaign GMV Max aktif.
- **Zona waktu:** semua 8 akun iklan (Selow 0073/0074/0075/0095, Fey 0135/0137/0001/0002) = `Asia/Jakarta` (dicek via `/advertiser/info/`, 13 Des 2026) → budget & laporan harian reset 00.00 WIB. `schedule_start_time` di API = **UTC+0**, tanpa field zona; Seller Center menampilkan jadwal campaign buatan API dalam UTC+13 (Samoa/Selandia Baru) — itu hanya tampilan, detiknya sama. Dashboard menampilkan jam mulai dalam WIB.
- Pola tim: campaign baru tiap hari ±00.00 WIB bernama `produk DDMM`, campaign kemarin dimatikan. Setelan: CUSTOMIZED_PRODUCTS, budget 10 jt, ROI 5, AUTO_SELECTION, affiliate posts ON.

## Status per 13 Des 2026
- Live: PR #8 (campaign + aturan + saldo), #9 (metrik kartu, creative on/off, thumbnail, cari, sidebar HP), #10–#12 (perbaikan akun TikTok).
- **Belum terbukti live:** penambahan akun lewat `gmv_max/update` (PR #12), ubah budget/ROI, aturan otomatis (belum ada aturan dibuat). Eksekutor di server perlu dipasang ulang dengan installer terbaru sebelum aturan dipakai.
- Metrik di kartu campaign = laporan TikTok **per campaign** (`/gmv_max/report/get/` dimensi campaign_id+stat_time_day, lewat `/api/campaign/stats`); spend dikali pajak TikTok dari `ads_tax_current`; Profit* = pesanan campaign × margin per pesanan produk − spend. Tabel produk di dalam kartu tetap gabungan semua campaign. **Belum terbukti live** (nama dimensi/metrik report).
- Belum ada: pilih video manual, promotion days, auto budget, notifikasi gagal ke Telegram/WA. Tawaran yang belum dijawab Fahmi: retry koneksi di skill Shopee `_http_json` (error DNS sesekali).

## Catatan lain
- `ads.is_creative_editor()` menentukan siapa yang boleh menjalankan aksi campaign dan creative.
- RPC `ads.tt_*` hanya untuk role `authenticated`; `ads_writer` memang tidak bisa memanggilnya.
- Uji visual: Playwright + mock Supabase (cookie `sb-localhost-auth-token`), cek desktop dan lebar HP.
