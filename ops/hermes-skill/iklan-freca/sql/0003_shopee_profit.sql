-- =====================================================================
-- 0003 — Profit Shopee (HPP master + biaya Shopee asli dari escrow)
-- Aman dijalankan ulang (idempotent).
-- =====================================================================

-- kolom profit di data harian Shopee
alter table public.shopee_daily add column if not exists net_revenue       numeric;            -- GMV setelah potongan Shopee (estimasi dari rasio escrow toko)
alter table public.shopee_daily add column if not exists hpp_total         numeric not null default 0;
alter table public.shopee_daily add column if not exists hpp_missing_units integer not null default 0; -- unit tanpa HPP (profit belum lengkap)
alter table public.shopee_daily add column if not exists sku               text;               -- SKU penjual Shopee (item_sku / model_sku)

-- rincian dana (escrow) per pesanan SELESAI — sumber rasio potongan Shopee per toko
create table if not exists ads.shopee_order_fee (
  order_sn        text        primary key,
  shop_id         bigint      not null,
  order_date      date        not null,          -- tanggal pesanan dibuat (WIB)
  gmv             numeric     not null,          -- harga setelah diskon x qty (definisi dashboard)
  escrow_amount   numeric     not null,          -- uang yang diterima penjual dari Shopee
  commission_fee  numeric,
  service_fee     numeric,
  transaction_fee numeric,
  shipping_net    numeric,                       -- ongkir yang ditanggung penjual (bila ada)
  raw             jsonb,                         -- order_income lengkap (angka saja, tanpa data pembeli)
  fetched_at      timestamptz not null default now()
);
create index if not exists shopee_order_fee_shop_date_idx on ads.shopee_order_fee (shop_id, order_date);
alter table ads.shopee_order_fee enable row level security;
revoke all on ads.shopee_order_fee from anon, authenticated;
