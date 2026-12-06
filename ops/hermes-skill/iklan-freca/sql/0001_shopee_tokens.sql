-- =====================================================================
-- 0001 — Token Shopee Open Platform (per app x lingkungan x toko)
--
-- Dijalankan Hermes lewat skill "iklan-freca" (perintah: migrate).
-- Aman dijalankan ulang (idempotent).
--
-- Keamanan:
--   * Tabel ads.shopee_tokens TIDAK bisa dibaca/ditulis web (RLS aktif, tanpa policy,
--     hak tabel dicabut dari anon & authenticated). Token tidak pernah sampai ke browser.
--   * Web menyimpan token hanya lewat RPC ads.shopee_save_token (cek editor di database),
--     dipanggil dari API route server /api/shopee/callback/[app].
--   * Daftar koneksi untuk halaman Pengaturan lewat ads.shopee_connections() — tanpa token.
--   * Refresh token dijalankan Hermes di server-freca (perintah: shopee-refresh) langsung ke
--     Postgres lokal stack finance (role postgres), bukan dari web.
-- =====================================================================

create schema if not exists ads;

create table if not exists ads.shopee_tokens (
  app                 text        not null check (app in ('shop', 'ads')),     -- shop = Seller In House System, ads = Ads Service
  env                 text        not null check (env in ('sandbox', 'live')),
  shop_id             bigint      not null,
  shop_name           text,
  region              text,
  access_token        text        not null,
  refresh_token       text        not null,
  access_expires_at   timestamptz not null,                                     -- ±4 jam setelah diterbitkan
  refresh_expires_at  timestamptz not null,                                     -- 30 hari setelah diterbitkan
  status              text        not null default 'ok' check (status in ('ok', 'error')),
  last_error          text,
  connected_by        text,
  connected_at        timestamptz not null default now(),
  refreshed_at        timestamptz,
  primary key (app, env, shop_id)
);

create index if not exists shopee_tokens_access_exp_idx on ads.shopee_tokens (access_expires_at);

alter table ads.shopee_tokens enable row level security;
-- sengaja tanpa policy: anon/authenticated tidak bisa SELECT/INSERT/UPDATE/DELETE
revoke all on ads.shopee_tokens from anon, authenticated;

-- ---------- simpan token hasil otorisasi (dipanggil API route server) ----------
create or replace function ads.shopee_save_token(
  p_app           text,
  p_env           text,
  p_shop_id       bigint,
  p_shop_name     text,
  p_region        text,
  p_access_token  text,
  p_refresh_token text,
  p_expire_in     integer
) returns void
language plpgsql
security definer
set search_path = ads, public, pg_temp
as $$
begin
  if not coalesce(ads.is_settings_editor(), false) then
    raise exception 'Tidak punya akses menghubungkan toko Shopee' using errcode = '42501';
  end if;
  if p_app not in ('shop', 'ads') then
    raise exception 'app harus shop atau ads' using errcode = '22023';
  end if;
  if p_env not in ('sandbox', 'live') then
    raise exception 'env harus sandbox atau live' using errcode = '22023';
  end if;
  if p_shop_id is null or p_shop_id <= 0 then
    raise exception 'shop_id tidak valid' using errcode = '22023';
  end if;
  if coalesce(p_access_token, '') = '' or coalesce(p_refresh_token, '') = '' then
    raise exception 'Token kosong' using errcode = '22023';
  end if;

  insert into ads.shopee_tokens as t (
    app, env, shop_id, shop_name, region, access_token, refresh_token,
    access_expires_at, refresh_expires_at, status, last_error,
    connected_by, connected_at, refreshed_at
  ) values (
    p_app, p_env, p_shop_id, nullif(trim(p_shop_name), ''), nullif(trim(p_region), ''),
    p_access_token, p_refresh_token,
    now() + make_interval(secs => greatest(coalesce(p_expire_in, 14400), 60)),
    now() + interval '30 days', 'ok', null,
    coalesce(auth.jwt() ->> 'email', 'unknown'), now(), now()
  )
  on conflict (app, env, shop_id) do update set
    shop_name          = coalesce(excluded.shop_name, t.shop_name),
    region             = coalesce(excluded.region, t.region),
    access_token       = excluded.access_token,
    refresh_token      = excluded.refresh_token,
    access_expires_at  = excluded.access_expires_at,
    refresh_expires_at = excluded.refresh_expires_at,
    status             = 'ok',
    last_error         = null,
    connected_by       = excluded.connected_by,
    connected_at       = excluded.connected_at,
    refreshed_at       = excluded.refreshed_at;
end;
$$;

-- ---------- daftar koneksi untuk Pengaturan (tanpa token) ----------
create or replace function ads.shopee_connections()
returns table (
  app                text,
  env                text,
  shop_id            bigint,
  shop_name          text,
  region             text,
  status             text,
  last_error         text,
  access_expires_at  timestamptz,
  refresh_expires_at timestamptz,
  connected_by       text,
  connected_at       timestamptz,
  refreshed_at       timestamptz
)
language plpgsql
stable
security definer
set search_path = ads, public, pg_temp
as $$
begin
  if not coalesce(ads.is_settings_editor(), false) then
    raise exception 'Tidak punya akses melihat koneksi Shopee' using errcode = '42501';
  end if;
  return query
    select t.app, t.env, t.shop_id, t.shop_name, t.region, t.status, t.last_error,
           t.access_expires_at, t.refresh_expires_at, t.connected_by, t.connected_at, t.refreshed_at
    from ads.shopee_tokens t
    order by t.env desc, t.app, coalesce(t.shop_name, t.shop_id::text);
end;
$$;

-- ---------- putuskan koneksi (hapus token dari database) ----------
create or replace function ads.shopee_disconnect(p_app text, p_env text, p_shop_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ads, public, pg_temp
as $$
declare
  n integer;
begin
  if not coalesce(ads.is_settings_editor(), false) then
    raise exception 'Tidak punya akses memutus koneksi Shopee' using errcode = '42501';
  end if;
  delete from ads.shopee_tokens where app = p_app and env = p_env and shop_id = p_shop_id;
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

revoke all on function ads.shopee_save_token(text, text, bigint, text, text, text, text, integer) from public, anon;
revoke all on function ads.shopee_connections() from public, anon;
revoke all on function ads.shopee_disconnect(text, text, bigint) from public, anon;
grant execute on function ads.shopee_save_token(text, text, bigint, text, text, text, text, integer) to authenticated;
grant execute on function ads.shopee_connections() to authenticated;
grant execute on function ads.shopee_disconnect(text, text, bigint) to authenticated;
