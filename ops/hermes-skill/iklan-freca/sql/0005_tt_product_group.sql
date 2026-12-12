-- =====================================================================
-- 0005 — Nama produk dashboard (grup produk) di katalog TikTok
--
-- ads.tt_products.product_group = nama produk seperti di public.ads_daily (grup dari config grokbot,
-- mis. "Kasturi Kijang Spray" = 2 item_group_id). Dipakai halaman Campaign untuk menghitung metrik
-- per campaign (GMV, ROAS, Profit, POAS, NPM …) dan menampilkan gambar produk di Detail Brand.
-- Diisi eksekutor server (campaign_rules.py). Aman dijalankan ulang.
-- =====================================================================

alter table ads.tt_products add column if not exists product_group text;

drop function if exists ads.tt_product_list(text);
create function ads.tt_product_list(p_brand text)
returns table (item_group_id text, title text, status text, image_url text, price text, product_group text, updated_at timestamptz)
language sql stable security definer set search_path = ads, public, pg_temp
as $$
  select p.item_group_id, p.title, p.status, p.image_url, p.price, p.product_group, p.updated_at
  from ads.tt_products p
  where auth.role() = 'authenticated' and p.brand = p_brand
  order by p.title;
$$;
revoke all on function ads.tt_product_list(text) from public, anon;
grant execute on function ads.tt_product_list(text) to authenticated;
