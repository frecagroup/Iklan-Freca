-- =====================================================================
-- 0002 — Data harian Shopee untuk dashboard (platform Shopee)
--
-- Diisi Hermes (skill iklan-freca, perintah: shopee-sync) langsung ke Postgres lokal.
-- Web hanya BACA (role authenticated), sama seperti public.ads_daily (TikTok).
-- Aman dijalankan ulang (idempotent).
-- =====================================================================

-- ---------- toko Shopee → brand dashboard ----------
create table if not exists ads.shopee_shops (
  shop_id         bigint      primary key,
  shop_name       text,
  brand           text,                       -- Ghazal / Sultan Kasturi / Freca / Momea (tebakan dari nama toko, bisa diubah)
  last_sync_at    timestamptz,
  last_sync_ok    boolean,
  last_sync_note  text,
  created_at      timestamptz not null default now()
);
alter table ads.shopee_shops enable row level security;
revoke all on ads.shopee_shops from anon, authenticated;

-- ---------- shopee_daily: satu baris per tanggal (WIB) x toko x produk ----------
-- Kolom inti sama dengan public.ads_daily supaya dashboard bisa memakai rumus yang sama.
create table if not exists public.shopee_daily (
  date              date        not null,
  shop_id           bigint      not null,
  shop_name         text,
  brand             text        not null,
  product           text        not null,          -- nama produk Shopee (item_name) / nama iklan / "(Iklan lainnya)"
  orders            integer     not null default 0, -- pesanan (bukan CANCELLED / UNPAID / IN_CANCEL) yang memuat produk ini
  units             integer     not null default 0,
  gmv               numeric     not null default 0, -- harga setelah diskon x qty
  spend             numeric     not null default 0, -- biaya iklan Shopee + pajak (Pengaturan → Pajak Spend → Shopee PPN)
  expense_raw       numeric     not null default 0, -- biaya iklan Shopee sebelum pajak
  ad_gmv            numeric     not null default 0, -- broad GMV iklan
  ad_orders         integer     not null default 0, -- broad order iklan
  impressions       bigint      not null default 0,
  clicks            bigint      not null default 0,
  cpr               numeric,
  roas              numeric,
  profit            numeric,                        -- belum dihitung (tahap berikutnya)
  poas              numeric,
  npm               numeric,
  margin_per_order  numeric,
  fee_pct           numeric,
  cancel_pct        numeric,
  rts_pct           numeric,
  updated_at        timestamptz not null default now(),
  primary key (date, shop_id, product)
);

create index if not exists shopee_daily_date_idx       on public.shopee_daily (date);
create index if not exists shopee_daily_brand_date_idx on public.shopee_daily (brand, date);

alter table public.shopee_daily enable row level security;
drop policy if exists "shopee_daily_select_authenticated" on public.shopee_daily;
create policy "shopee_daily_select_authenticated"
  on public.shopee_daily for select
  to authenticated
  using (true);

revoke insert, update, delete, truncate on public.shopee_daily from anon, authenticated;
revoke select on public.shopee_daily from anon;
grant  select on public.shopee_daily to authenticated;
