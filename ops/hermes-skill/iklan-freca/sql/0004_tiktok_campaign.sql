-- =====================================================================
-- 0004 — Campaign TikTok GMV Max (buat / on-off / aturan otomatis) + Saldo akun iklan
--
-- Dijalankan Hermes lewat skill "iklan-freca" (perintah: migrate). Aman dijalankan ulang.
--
-- Siapa menulis apa:
--   * Web (role authenticated) hanya lewat RPC security definer di bawah. Aksi yang mengubah
--     sesuatu wajib ads.is_creative_editor() (orang yang sama yang boleh on/off creative).
--   * Eksekutor aturan di server-freca (/root/grokbot-freca/campaign_rules.py, cron tiap menit,
--     role ads_writer) membaca aturan, menulis log, katalog produk, akun brand & estimasi saldo.
--   * Token TikTok TIDAK disimpan di database.
-- =====================================================================

create schema if not exists ads;

-- ---------- akun iklan per brand (diisi eksekutor dari config grokbot + /gmv_max/store/list/) ----------
create table if not exists ads.tt_brand_accounts (
  advertiser_id           text        primary key,
  brand                   text        not null,
  advertiser_name         text,
  store_id                text,
  store_name              text,
  store_authorized_bc_id  text,
  is_gmv_max              boolean     not null default false,  -- akun eksklusif GMV Max toko ini (satu per toko)
  updated_at              timestamptz not null default now()
);
create index if not exists tt_brand_accounts_brand_idx on ads.tt_brand_accounts (brand);
alter table ads.tt_brand_accounts enable row level security;
revoke all on ads.tt_brand_accounts from anon, authenticated;

-- ---------- katalog produk toko TikTok (diisi eksekutor dari TikTok Shop API) ----------
create table if not exists ads.tt_products (
  brand          text        not null,
  item_group_id  text        not null,         -- = product_id TikTok Shop (SPU)
  title          text,
  status         text,
  image_url      text,
  price          text,
  updated_at     timestamptz not null default now(),
  primary key (brand, item_group_id)
);
alter table ads.tt_products enable row level security;
revoke all on ads.tt_products from anon, authenticated;

-- ---------- aturan otomatis ----------
create table if not exists ads.tt_campaign_rules (
  id             uuid        primary key default gen_random_uuid(),
  brand          text        not null,
  kind           text        not null check (kind in ('create', 'disable')),
  name           text        not null,
  enabled        boolean     not null default true,
  dry_run        boolean     not null default false,   -- uji coba: hanya dicatat, tidak dikirim ke TikTok
  run_time       time        not null,                 -- jam WIB
  days           smallint[],                           -- 1=Senin … 7=Minggu; null = setiap hari
  config         jsonb       not null default '{}'::jsonb,
  last_run_date  date,                                 -- tanggal WIB terakhir dijalankan
  last_run_at    timestamptz,
  last_ok        boolean,
  last_message   text,
  created_by     text,
  updated_by     text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists tt_campaign_rules_brand_idx on ads.tt_campaign_rules (brand);
alter table ads.tt_campaign_rules enable row level security;
revoke all on ads.tt_campaign_rules from anon, authenticated;

-- ---------- log semua aksi campaign (web & aturan) ----------
create table if not exists ads.tt_campaign_log (
  id             bigserial   primary key,
  at             timestamptz not null default now(),
  source         text        not null check (source in ('web', 'aturan')),
  rule_id        uuid,
  user_email     text,
  brand          text,
  advertiser_id  text,
  campaign_id    text,
  campaign_name  text,
  action         text        not null,     -- create / enable / disable / update / rule-skip
  dry_run        boolean     not null default false,
  ok             boolean     not null,
  tiktok_code    text,
  message        text,
  detail         jsonb                      -- isi permintaan (tanpa token)
);
create index if not exists tt_campaign_log_at_idx on ads.tt_campaign_log (at desc);
alter table ads.tt_campaign_log enable row level security;
revoke all on ads.tt_campaign_log from anon, authenticated;

-- ---------- saldo: angka "Remaining" Budget Manager yang diinput tim ----------
create table if not exists ads.tt_saldo_input (
  advertiser_id    text        primary key,
  remaining_input  numeric     not null check (remaining_input >= 0),
  input_at         timestamptz not null default now(),
  input_by         text
);
alter table ads.tt_saldo_input enable row level security;
revoke all on ads.tt_saldo_input from anon, authenticated;

-- ---------- saldo: estimasi terbaru (dihitung eksekutor dari spend GMV Max per jam) ----------
create table if not exists ads.tt_saldo_estimate (
  advertiser_id  text        primary key,
  spend_since    numeric     not null default 0,   -- spend sejak input
  remaining_est  numeric,                          -- remaining_input − spend_since
  spend_24h      numeric,                          -- spend 24 jam terakhir (untuk perkiraan hari)
  spend_today    numeric,
  computed_at    timestamptz not null default now(),
  note           text
);
alter table ads.tt_saldo_estimate enable row level security;
revoke all on ads.tt_saldo_estimate from anon, authenticated;

-- ---------- status eksekutor ----------
create table if not exists ads.tt_executor_status (
  id            smallint    primary key default 1 check (id = 1),
  last_run_at   timestamptz,
  last_ok       boolean,
  note          text
);
alter table ads.tt_executor_status enable row level security;
revoke all on ads.tt_executor_status from anon, authenticated;

-- =====================================================================
-- RPC untuk web
-- =====================================================================

-- akun brand (dipakai API route server untuk tahu advertiser/store; bukan rahasia)
create or replace function ads.tt_accounts()
returns table (
  advertiser_id text, brand text, advertiser_name text, store_id text, store_name text,
  store_authorized_bc_id text, is_gmv_max boolean, updated_at timestamptz
)
language sql stable security definer set search_path = ads, public, pg_temp
as $$
  select a.advertiser_id, a.brand, a.advertiser_name, a.store_id, a.store_name,
         a.store_authorized_bc_id, a.is_gmv_max, a.updated_at
  from ads.tt_brand_accounts a
  where auth.role() = 'authenticated'
  order by a.brand, a.is_gmv_max desc, a.advertiser_name;
$$;

-- di-drop dulu: 0005 menambah kolom product_group (tipe hasil berubah) — supaya file ini tetap aman dijalankan ulang
drop function if exists ads.tt_product_list(text);
create function ads.tt_product_list(p_brand text)
returns table (item_group_id text, title text, status text, image_url text, price text, updated_at timestamptz)
language sql stable security definer set search_path = ads, public, pg_temp
as $$
  select p.item_group_id, p.title, p.status, p.image_url, p.price, p.updated_at
  from ads.tt_products p
  where auth.role() = 'authenticated' and p.brand = p_brand
  order by p.title;
$$;

create or replace function ads.tt_rule_list()
returns setof ads.tt_campaign_rules
language sql stable security definer set search_path = ads, public, pg_temp
as $$
  select r.* from ads.tt_campaign_rules r
  where auth.role() = 'authenticated'
  order by r.brand, r.run_time, r.kind, r.name;
$$;

create or replace function ads.tt_log_list(p_limit integer default 100, p_brand text default null)
returns setof ads.tt_campaign_log
language sql stable security definer set search_path = ads, public, pg_temp
as $$
  select l.* from ads.tt_campaign_log l
  where auth.role() = 'authenticated' and (p_brand is null or l.brand = p_brand)
  order by l.at desc
  limit least(greatest(coalesce(p_limit, 100), 1), 500);
$$;

create or replace function ads.tt_executor_info()
returns table (last_run_at timestamptz, last_ok boolean, note text)
language sql stable security definer set search_path = ads, public, pg_temp
as $$
  select s.last_run_at, s.last_ok, s.note from ads.tt_executor_status s where auth.role() = 'authenticated';
$$;

-- simpan aturan (baru bila p_id null)
create or replace function ads.tt_rule_save(
  p_id uuid, p_brand text, p_kind text, p_name text, p_enabled boolean, p_dry_run boolean,
  p_run_time text, p_days smallint[], p_config jsonb
) returns uuid
language plpgsql security definer set search_path = ads, public, pg_temp
as $$
declare
  v_id uuid;
  v_email text := coalesce(auth.jwt() ->> 'email', 'unknown');
begin
  if not coalesce(ads.is_creative_editor(), false) then
    raise exception 'Tidak punya akses mengatur campaign' using errcode = '42501';
  end if;
  if coalesce(trim(p_brand), '') = '' then raise exception 'Brand wajib diisi' using errcode = '22023'; end if;
  if p_kind not in ('create', 'disable') then raise exception 'Jenis aturan tidak dikenal' using errcode = '22023'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Nama aturan wajib diisi' using errcode = '22023'; end if;
  if p_run_time !~ '^\d{2}:\d{2}$' then raise exception 'Jam harus HH:MM' using errcode = '22023'; end if;
  if p_days is not null and exists (select 1 from unnest(p_days) d where d < 1 or d > 7) then
    raise exception 'Hari harus 1–7' using errcode = '22023';
  end if;
  if p_kind = 'create' then
    if coalesce((p_config ->> 'budget')::numeric, 0) <= 0 then raise exception 'Budget harian wajib > 0' using errcode = '22023'; end if;
    if coalesce((p_config ->> 'roas_bid')::numeric, 0) <= 0 then raise exception 'Target ROI wajib > 0' using errcode = '22023'; end if;
    if coalesce(p_config ->> 'campaign_name', '') = '' then raise exception 'Nama campaign wajib diisi' using errcode = '22023'; end if;
    if coalesce(p_config ->> 'product_specific_type', '') = 'CUSTOMIZED_PRODUCTS'
       and jsonb_array_length(coalesce(p_config -> 'item_group_ids', '[]'::jsonb)) = 0 then
      raise exception 'Pilih minimal 1 produk' using errcode = '22023';
    end if;
  end if;

  if p_id is null then
    insert into ads.tt_campaign_rules (brand, kind, name, enabled, dry_run, run_time, days, config, created_by, updated_by)
    values (trim(p_brand), p_kind, trim(p_name), coalesce(p_enabled, true), coalesce(p_dry_run, false),
            p_run_time::time, nullif(p_days, '{}'), coalesce(p_config, '{}'::jsonb), v_email, v_email)
    returning id into v_id;
  else
    update ads.tt_campaign_rules set
      brand = trim(p_brand), kind = p_kind, name = trim(p_name), enabled = coalesce(p_enabled, true),
      dry_run = coalesce(p_dry_run, false), run_time = p_run_time::time, days = nullif(p_days, '{}'),
      config = coalesce(p_config, '{}'::jsonb), updated_by = v_email, updated_at = now(),
      -- jam diubah ke waktu yang belum lewat hari ini → boleh jalan lagi hari ini
      last_run_date = case when p_run_time::time > (now() at time zone 'Asia/Jakarta')::time then null else last_run_date end
    where id = p_id
    returning id into v_id;
    if v_id is null then raise exception 'Aturan tidak ditemukan' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end;
$$;

create or replace function ads.tt_rule_set_enabled(p_id uuid, p_enabled boolean)
returns void
language plpgsql security definer set search_path = ads, public, pg_temp
as $$
begin
  if not coalesce(ads.is_creative_editor(), false) then
    raise exception 'Tidak punya akses mengatur campaign' using errcode = '42501';
  end if;
  update ads.tt_campaign_rules
     set enabled = coalesce(p_enabled, false), updated_by = coalesce(auth.jwt() ->> 'email', 'unknown'), updated_at = now()
   where id = p_id;
end;
$$;

create or replace function ads.tt_rule_delete(p_id uuid)
returns boolean
language plpgsql security definer set search_path = ads, public, pg_temp
as $$
declare n integer;
begin
  if not coalesce(ads.is_creative_editor(), false) then
    raise exception 'Tidak punya akses mengatur campaign' using errcode = '42501';
  end if;
  delete from ads.tt_campaign_rules where id = p_id;
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

-- matikan / hidupkan SEMUA aturan sekaligus (tombol darurat)
create or replace function ads.tt_rule_set_all(p_enabled boolean)
returns integer
language plpgsql security definer set search_path = ads, public, pg_temp
as $$
declare n integer;
begin
  if not coalesce(ads.is_creative_editor(), false) then
    raise exception 'Tidak punya akses mengatur campaign' using errcode = '42501';
  end if;
  update ads.tt_campaign_rules
     set enabled = coalesce(p_enabled, false), updated_by = coalesce(auth.jwt() ->> 'email', 'unknown'), updated_at = now()
   where enabled is distinct from coalesce(p_enabled, false);
  get diagnostics n = row_count;
  return n;
end;
$$;

-- log aksi dari web (dipanggil API route server setelah memanggil TikTok)
create or replace function ads.tt_log_web_action(
  p_brand text, p_advertiser_id text, p_campaign_id text, p_campaign_name text,
  p_action text, p_ok boolean, p_tiktok_code text, p_message text, p_detail jsonb
) returns void
language plpgsql security definer set search_path = ads, public, pg_temp
as $$
begin
  if not coalesce(ads.is_creative_editor(), false) then
    raise exception 'Tidak punya akses mengatur campaign' using errcode = '42501';
  end if;
  insert into ads.tt_campaign_log (source, user_email, brand, advertiser_id, campaign_id, campaign_name,
                                   action, ok, tiktok_code, message, detail)
  values ('web', coalesce(auth.jwt() ->> 'email', 'unknown'), p_brand, p_advertiser_id, p_campaign_id, p_campaign_name,
          left(coalesce(p_action, '?'), 40), coalesce(p_ok, false), p_tiktok_code, left(p_message, 1000), p_detail);
end;
$$;

-- saldo
create or replace function ads.tt_saldo_list()
returns table (
  advertiser_id text, brand text, advertiser_name text, is_gmv_max boolean,
  remaining_input numeric, input_at timestamptz, input_by text,
  spend_since numeric, remaining_est numeric, spend_24h numeric, spend_today numeric,
  computed_at timestamptz, note text
)
language sql stable security definer set search_path = ads, public, pg_temp
as $$
  select a.advertiser_id, a.brand, a.advertiser_name, a.is_gmv_max,
         i.remaining_input, i.input_at, i.input_by,
         e.spend_since, e.remaining_est, e.spend_24h, e.spend_today, e.computed_at, e.note
  from ads.tt_brand_accounts a
  left join ads.tt_saldo_input i on i.advertiser_id = a.advertiser_id
  left join ads.tt_saldo_estimate e on e.advertiser_id = a.advertiser_id
                                   and (i.input_at is null or e.computed_at >= i.input_at)
  where auth.role() = 'authenticated'
  order by a.brand, a.is_gmv_max desc, a.advertiser_name;
$$;

create or replace function ads.tt_saldo_set(p_advertiser_id text, p_remaining numeric)
returns void
language plpgsql security definer set search_path = ads, public, pg_temp
as $$
begin
  if not coalesce(ads.is_creative_editor(), false) then
    raise exception 'Tidak punya akses mengisi saldo' using errcode = '42501';
  end if;
  if p_remaining is null or p_remaining < 0 then raise exception 'Saldo tidak valid' using errcode = '22023'; end if;
  if not exists (select 1 from ads.tt_brand_accounts where advertiser_id = p_advertiser_id) then
    raise exception 'Akun iklan tidak dikenal' using errcode = '22023';
  end if;
  insert into ads.tt_saldo_input as s (advertiser_id, remaining_input, input_at, input_by)
  values (p_advertiser_id, p_remaining, now(), coalesce(auth.jwt() ->> 'email', 'unknown'))
  on conflict (advertiser_id) do update set
    remaining_input = excluded.remaining_input, input_at = excluded.input_at, input_by = excluded.input_by;
  -- estimasi langsung = angka baru; eksekutor menghitung ulang dalam ≤15 menit
  insert into ads.tt_saldo_estimate as e (advertiser_id, spend_since, remaining_est, computed_at, note)
  values (p_advertiser_id, 0, p_remaining, now(), 'baru diinput')
  on conflict (advertiser_id) do update set
    spend_since = 0, remaining_est = excluded.remaining_est, computed_at = excluded.computed_at, note = excluded.note;
end;
$$;

-- ---------- hak akses fungsi ----------
do $$
declare f text;
begin
  foreach f in array array[
    'ads.tt_accounts()', 'ads.tt_product_list(text)', 'ads.tt_rule_list()', 'ads.tt_log_list(integer,text)',
    'ads.tt_executor_info()',
    'ads.tt_rule_save(uuid,text,text,text,boolean,boolean,text,smallint[],jsonb)',
    'ads.tt_rule_set_enabled(uuid,boolean)', 'ads.tt_rule_delete(uuid)', 'ads.tt_rule_set_all(boolean)',
    'ads.tt_log_web_action(text,text,text,text,text,boolean,text,text,jsonb)',
    'ads.tt_saldo_list()', 'ads.tt_saldo_set(text,numeric)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ---------- hak akses eksekutor di server (role ads_writer, dipakai grokbot) ----------
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'ads_writer') then
    grant usage on schema ads to ads_writer;
    grant select, insert, update, delete on ads.tt_brand_accounts, ads.tt_products, ads.tt_saldo_estimate,
                                            ads.tt_executor_status to ads_writer;
    grant select, update on ads.tt_campaign_rules to ads_writer;
    grant select on ads.tt_saldo_input to ads_writer;
    grant select, insert on ads.tt_campaign_log to ads_writer;
    grant usage, select on sequence ads.tt_campaign_log_id_seq to ads_writer;
    -- RLS aktif di semua tabel → ads_writer butuh policy (web tetap tanpa policy)
    drop policy if exists tt_brand_accounts_writer on ads.tt_brand_accounts;
    create policy tt_brand_accounts_writer on ads.tt_brand_accounts for all to ads_writer using (true) with check (true);
    drop policy if exists tt_products_writer on ads.tt_products;
    create policy tt_products_writer on ads.tt_products for all to ads_writer using (true) with check (true);
    drop policy if exists tt_saldo_estimate_writer on ads.tt_saldo_estimate;
    create policy tt_saldo_estimate_writer on ads.tt_saldo_estimate for all to ads_writer using (true) with check (true);
    drop policy if exists tt_executor_status_writer on ads.tt_executor_status;
    create policy tt_executor_status_writer on ads.tt_executor_status for all to ads_writer using (true) with check (true);
    drop policy if exists tt_campaign_rules_writer on ads.tt_campaign_rules;
    create policy tt_campaign_rules_writer on ads.tt_campaign_rules for all to ads_writer using (true) with check (true);
    drop policy if exists tt_saldo_input_writer on ads.tt_saldo_input;
    create policy tt_saldo_input_writer on ads.tt_saldo_input for select to ads_writer using (true);
    drop policy if exists tt_campaign_log_writer on ads.tt_campaign_log;
    create policy tt_campaign_log_writer on ads.tt_campaign_log for all to ads_writer using (true) with check (true);
  end if;
end $$;
