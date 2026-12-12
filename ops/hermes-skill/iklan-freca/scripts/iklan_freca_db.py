#!/usr/bin/env python3
"""
iklan_freca_db.py — perintah database & token Shopee untuk Freca Ads Dashboard (ads.frecagroup.id).

Dijalankan Hermes di server-freca. Database Freca Ads = Supabase SELF-HOSTED lokal stack "finance"
(sejak 28 Nov 2026). Cloud rosigdyaecxavbevwdzl = cadangan beku → DITOLAK oleh script ini.

Koneksi langsung ke Postgres lokal (default host.orb.internal:5441, user postgres).
Driver: asyncpg → psycopg2 → psycopg (v3) → psql, mana yang ada.

Kredensial: ~/.hermes/secrets/iklan-freca.env (chmod 600). File ini MENANG atas environment.
Password / token / key tidak pernah dicetak.

Perintah:
  cek               cek koneksi database, kredensial Shopee
  migrate           jalankan semua sql/*.sql (idempoten, satu transaksi per file) lalu verifikasi
  verifikasi        cek tabel, RLS, fungsi & hak akses Shopee
  shopee-status     daftar toko Shopee yang terhubung (tanpa token)
  shopee-refresh    perbarui access token yang habis dalam 90 menit (--semua: semua token)
  shopee-sync       tarik order + iklan + HPP + potongan Shopee semua toko ke public.shopee_daily
                    (default 14 hari; --hari N, maks 90) — termasuk profit, POAS, NPM
  shopee-probe      tampilkan BENTUK respons API Shopee (tanpa nilai/token) untuk debug
  shopee-cek-profit bahan profit: HPP master, varian Shopee terjual 14 hari, rincian biaya (escrow) 3 order selesai
  pasang-jadwal     pasang crontab: shopee-refresh tiap jam (menit 17)
  hapus-jadwal      hapus crontab shopee-refresh
"""

import asyncio
import datetime as dt
import hashlib
import hmac
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

PROJECT = "iklan-freca"
SECRETS = Path(os.path.expanduser(f"~/.hermes/secrets/{PROJECT}.env"))
HERE = Path(__file__).resolve().parent
SQL_DIR = HERE.parent / "sql"
LOG_DIR = Path(os.path.expanduser("~/.hermes/logs"))

# Supabase cloud lama Freca Ads — sudah beku, tidak boleh ditulis lagi
CLOUD_BEKU = "rosigdyaecxavbevwdzl"

SHOPEE_HOSTS = {
    "sandbox": "https://openplatform.sandbox.test-stable.shopee.sg",
    "live": "https://partner.shopeemobile.com",
}
APP_LABEL = {"shop": "Order & Produk (Freca Shopee App)", "ads": "Iklan (Freca Shopee Ads)"}
REFRESH_WINDOW_MIN = 90
CRON_TAG = "# hermes:iklan-freca:shopee-refresh"
SECRET_KEYS = ("DB_PASSWORD", "SHOPEE_SHOP_PARTNER_KEY", "SHOPEE_ADS_PARTNER_KEY")


class Gagal(Exception):
    pass


# ---------------------------------------------------------------- kredensial

def muat_kredensial():
    if not SECRETS.exists():
        raise Gagal(f"File kredensial {SECRETS} belum ada. Lihat SKILL.md bagian Kredensial.")
    if SECRETS.stat().st_mode & (stat.S_IRWXG | stat.S_IRWXO):
        print(f"catatan: {SECRETS} bisa dibaca user lain — jalankan: chmod 600 {SECRETS}")
    for raw in SECRETS.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip().removeprefix("export ").strip()
        v = v.strip().strip('"').strip("'")
        if k in os.environ and os.environ[k] != v and k in SECRET_KEYS:
            print(f"catatan: {k} dari environment diabaikan, memakai nilai di {SECRETS.name}")
        os.environ[k] = v  # file menang atas environment
    cfg = {
        "host": os.environ.get("DB_HOST", "host.orb.internal").strip(),
        "port": int(os.environ.get("DB_PORT", "5441").strip() or 5441),
        "user": os.environ.get("DB_USER", "postgres").strip(),
        "password": os.environ.get("DB_PASSWORD", ""),
        "database": os.environ.get("DB_NAME", "postgres").strip(),
    }
    if not cfg["password"]:
        raise Gagal(f"DB_PASSWORD kosong di {SECRETS.name}")
    alamat = f"{cfg['host']} {cfg['user']}"
    if CLOUD_BEKU in alamat or "supabase.co" in cfg["host"] or "pooler.supabase.com" in cfg["host"]:
        raise Gagal("DB_HOST menunjuk Supabase CLOUD. Database Freca Ads sekarang LOKAL (host.orb.internal:5441). Cloud beku, jangan ditulis.")
    return cfg


# ---------------------------------------------------------------- database (driver apa pun yang ada)

def _pakai_dollar_ke_persen(query, params=()):
    """$1,$2,... → %s untuk psycopg; parameter diurutkan ulang sesuai urutan kemunculan $n"""
    urutan = [int(m) - 1 for m in re.findall(r"\$(\d+)", query)]
    q = re.sub(r"\$\d+", "%s", query.replace("%", "%%"))
    return q, tuple(params[i] for i in urutan)


class DB:
    def __init__(self, cfg):
        self.cfg = cfg
        self.driver = None
        paksa = os.environ.get("DB_DRIVER", "").strip()  # opsional: asyncpg | psycopg2 | psycopg | psql
        for nama in ((paksa,) if paksa and paksa != "psql" else ("asyncpg", "psycopg2", "psycopg") if not paksa else ()):
            try:
                __import__(nama)
                self.driver = nama
                break
            except ImportError:
                continue
        if not self.driver:
            if shutil.which("psql"):
                self.driver = "psql"
            else:
                raise Gagal("Tidak ada driver Postgres (asyncpg/psycopg2/psycopg) maupun psql di mesin ini")
        self._conn = None

    # --- koneksi
    def _connect(self):
        c = self.cfg
        try:
            if self.driver == "asyncpg":
                import asyncpg
                self._loop = asyncio.new_event_loop()
                self._conn = self._loop.run_until_complete(asyncpg.connect(
                    host=c["host"], port=c["port"], user=c["user"], password=c["password"],
                    database=c["database"], timeout=15, ssl=False))
            elif self.driver == "psycopg2":
                import psycopg2
                self._conn = psycopg2.connect(host=c["host"], port=c["port"], user=c["user"], password=c["password"],
                                              dbname=c["database"], connect_timeout=15, sslmode="disable")
                self._conn.autocommit = True
            elif self.driver == "psycopg":
                import psycopg
                self._conn = psycopg.connect(host=c["host"], port=c["port"], user=c["user"], password=c["password"],
                                             dbname=c["database"], connect_timeout=15, sslmode="disable", autocommit=True)
        except Exception as e:  # noqa: BLE001 — pesan driver bisa beragam
            pesan = str(e).replace(c["password"], "***") if c["password"] else str(e)
            raise Gagal(f"Tidak bisa konek ke database {c['host']}:{c['port']} sebagai {c['user']}: {pesan}")

    def conn(self):
        if self._conn is None and self.driver != "psql":
            self._connect()
        return self._conn

    def close(self):
        if self._conn is None:
            return
        try:
            if self.driver == "asyncpg":
                self._loop.run_until_complete(self._conn.close())
                self._loop.close()
            else:
                self._conn.close()
        finally:
            self._conn = None

    # --- psql
    def _psql(self, args, stdin=None):
        c = self.cfg
        env = dict(os.environ, PGPASSWORD=c["password"], PGCONNECT_TIMEOUT="15", PGSSLMODE="disable")
        cmd = ["psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-h", c["host"], "-p", str(c["port"]), "-U", c["user"], "-d", c["database"]] + args
        r = subprocess.run(cmd, input=stdin, capture_output=True, text=True, env=env)
        if r.returncode != 0:
            raise Gagal((r.stderr or r.stdout).strip().replace(c["password"], "***")[:500])
        return r.stdout

    @staticmethod
    def _literal(v):
        if v is None:
            return "null"
        if isinstance(v, bool):
            return "true" if v else "false"
        if isinstance(v, (int, float)):
            return str(v)
        return "'" + str(v).replace("'", "''") + "'"

    # --- API
    def rows(self, query, *params):
        """satu query → list[dict]"""
        try:
            if self.driver == "asyncpg":
                conn = self.conn()
                return [dict(r) for r in self._loop.run_until_complete(conn.fetch(query, *params))]
            if self.driver in ("psycopg2", "psycopg"):
                cur = self.conn().cursor()
                cur.execute(*_pakai_dollar_ke_persen(query, params))
                if cur.description is None:
                    return []
                cols = [d[0] for d in cur.description]
                return [dict(zip(cols, r)) for r in cur.fetchall()]
            # psql: substitusi literal lalu bungkus json
            q = re.sub(r"\$(\d+)", lambda m: self._literal(params[int(m.group(1)) - 1]), query)
            if re.match(r"\s*(select|with)\b", q, re.I):
                out = self._psql(["-t", "-A", "-c", f"select coalesce(json_agg(t), '[]'::json) from ({q}) t"])
                return json.loads(out.strip() or "[]")
            self._psql(["-c", q])
            return []
        except Gagal:
            raise
        except Exception as e:  # noqa: BLE001
            raise Gagal(f"SQL gagal: {str(e).strip()}")

    def script(self, body):
        """banyak statement dalam SATU transaksi (gagal → rollback semua)"""
        try:
            if self.driver == "asyncpg":
                async def jalan(conn):
                    async with conn.transaction():
                        await conn.execute(body)
                self._loop.run_until_complete(jalan(self.conn()))
            elif self.driver in ("psycopg2", "psycopg"):
                conn = self.conn()
                conn.autocommit = False
                try:
                    with conn.cursor() as cur:
                        cur.execute(body)
                    conn.commit()
                except Exception:
                    conn.rollback()
                    raise
                finally:
                    conn.autocommit = True
            else:
                try:
                    self._psql(["-1", "-f", "-"], stdin=body)
                except Gagal as e:
                    raise Gagal(f"SQL gagal (dibatalkan, tidak ada perubahan): {e}")
        except Gagal:
            raise
        except Exception as e:  # noqa: BLE001
            raise Gagal(f"SQL gagal (dibatalkan, tidak ada perubahan): {str(e).strip()}")

    def transaksi(self, perintah):
        """daftar (sql, params) dalam SATU transaksi (gagal → rollback semua)"""
        try:
            if self.driver == "asyncpg":
                async def jalan(conn):
                    async with conn.transaction():
                        for q, p in perintah:
                            await conn.execute(q, *p)
                self._loop.run_until_complete(jalan(self.conn()))
            elif self.driver in ("psycopg2", "psycopg"):
                conn = self.conn()
                conn.autocommit = False
                try:
                    with conn.cursor() as cur:
                        for q, p in perintah:
                            cur.execute(*_pakai_dollar_ke_persen(q, p))
                    conn.commit()
                except Exception:
                    conn.rollback()
                    raise
                finally:
                    conn.autocommit = True
            else:
                body = ";\n".join(
                    re.sub(r"\$(\d+)", lambda m, p=p: self._literal(p[int(m.group(1)) - 1]), q) for q, p in perintah)
                self._psql(["-1", "-f", "-"], stdin=body + ";\n")
        except Gagal as e:
            raise Gagal(f"SQL gagal (dibatalkan, tidak ada perubahan): {e}")
        except Exception as e:  # noqa: BLE001
            raise Gagal(f"SQL gagal (dibatalkan, tidak ada perubahan): {str(e).strip()}")


def cek_tanda_tangan(db):
    r = db.rows("""
        select
          to_regclass('public.ads_daily') is not null as ads_daily,
          exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'ads' and p.proname = 'is_settings_editor') as is_editor_fn,
          current_user as pengguna
    """)[0]
    if not (r.get("ads_daily") and r.get("is_editor_fn")):
        raise Gagal("Database ini tidak punya public.ads_daily + ads.is_settings_editor() — BUKAN database Freca Ads. Berhenti.")
    return r


# ---------------------------------------------------------------- perintah DB

def cmd_cek(db):
    c = db.cfg
    r = cek_tanda_tangan(db)
    print(f"Database: {c['host']}:{c['port']}/{c['database']} sebagai {r['pengguna']} (driver {db.driver})")
    print("Database Freca Ads dikenali (public.ads_daily + ads.is_settings_editor ada).")
    ada = db.rows("select to_regclass('ads.shopee_tokens') is not null as ada")[0]["ada"]
    print("Tabel ads.shopee_tokens:", "ADA" if ada else "BELUM (jalankan migrate)")
    print(f"Shopee lingkungan: {shopee_env()}")
    for app in ("shop", "ads"):
        print(f"  {APP_LABEL[app]}: Partner ID/Key", "terisi" if shopee_creds(app) else "BELUM diisi")
    print("HASIL: CEK OK")


def cmd_migrate(db):
    cek_tanda_tangan(db)
    files = sorted(SQL_DIR.glob("*.sql"))
    if not files:
        raise Gagal(f"Tidak ada file SQL di {SQL_DIR}")
    for f in files:
        print(f"migrate {f.name} ...", end=" ", flush=True)
        try:
            db.script(f.read_text(encoding="utf-8"))
        except Gagal:
            print("GAGAL")
            raise
        print("ok")
    db.rows("select pg_notify('pgrst', 'reload schema')")  # PostgREST (API web) langsung kenal fungsi baru
    print("PostgREST diminta memuat ulang schema.")
    cmd_verifikasi(db)


def cmd_verifikasi(db):
    r = db.rows("""
        select
          to_regclass('ads.shopee_tokens') is not null                                       as tabel,
          coalesce((select relrowsecurity from pg_class where oid = to_regclass('ads.shopee_tokens')), false) as rls,
          (select count(*) from pg_policies where schemaname = 'ads' and tablename = 'shopee_tokens')::int as policy,
          to_regprocedure('ads.shopee_save_token(text,text,bigint,text,text,text,text,integer)') is not null as fn_save,
          to_regprocedure('ads.shopee_connections()') is not null                            as fn_list,
          to_regprocedure('ads.shopee_disconnect(text,text,bigint)') is not null              as fn_disconnect,
          case when to_regclass('ads.shopee_tokens') is null then true
               else not has_table_privilege('authenticated', 'ads.shopee_tokens', 'select') end as web_tidak_baca,
          case when to_regprocedure('ads.shopee_connections()') is null then false
               else has_function_privilege('authenticated', 'ads.shopee_connections()', 'execute') end as web_rpc,
          to_regclass('public.shopee_daily') is not null                                     as daily,
          case when to_regclass('public.shopee_daily') is null then false
               else has_table_privilege('authenticated', 'public.shopee_daily', 'select')
                    and not has_table_privilege('authenticated', 'public.shopee_daily', 'insert') end as daily_baca_saja,
          to_regclass('ads.shopee_shops') is not null                                        as shops,
          case when to_regclass('ads.shopee_shops') is null then false
               else not has_table_privilege('authenticated', 'ads.shopee_shops', 'select') end as shops_tertutup,
          (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'shopee_daily'
             and column_name in ('net_revenue', 'hpp_total', 'hpp_missing_units', 'sku'))::int        as kolom_profit,
          to_regclass('ads.shopee_order_fee') is not null                                    as order_fee,
          case when to_regclass('ads.shopee_order_fee') is null then false
               else not has_table_privilege('authenticated', 'ads.shopee_order_fee', 'select') end as order_fee_tertutup,
          (select count(*) from unnest(array['ads.tt_brand_accounts','ads.tt_products','ads.tt_campaign_rules',
             'ads.tt_campaign_log','ads.tt_saldo_input','ads.tt_saldo_estimate','ads.tt_executor_status']) t(n)
             where to_regclass(n) is not null
               and not has_table_privilege('authenticated', n, 'select'))::int                   as tt_tabel,
          (select count(*) from unnest(array['ads.tt_accounts()','ads.tt_product_list(text)','ads.tt_rule_list()',
             'ads.tt_log_list(integer,text)','ads.tt_executor_info()',
             'ads.tt_rule_save(uuid,text,text,text,boolean,boolean,text,smallint[],jsonb)',
             'ads.tt_rule_set_enabled(uuid,boolean)','ads.tt_rule_delete(uuid)','ads.tt_rule_set_all(boolean)',
             'ads.tt_log_web_action(text,text,text,text,text,boolean,text,text,jsonb)',
             'ads.tt_saldo_list()','ads.tt_saldo_set(text,numeric)']) f(n)
             where to_regprocedure(n) is not null
               and has_function_privilege('authenticated', n, 'execute')
               and not has_function_privilege('anon', n, 'execute'))::int                        as tt_rpc,
          case when not exists (select 1 from pg_roles where rolname = 'ads_writer') then null
               when to_regclass('ads.tt_campaign_rules') is null then false
               else has_table_privilege('ads_writer', 'ads.tt_campaign_rules', 'update')
                    and has_table_privilege('ads_writer', 'ads.tt_campaign_log', 'insert')
                    and has_table_privilege('ads_writer', 'ads.tt_products', 'insert')
                    and has_table_privilege('ads_writer', 'ads.tt_saldo_estimate', 'insert') end as tt_writer,
          exists (select 1 from information_schema.columns where table_schema = 'ads' and table_name = 'tt_products'
                    and column_name = 'product_group')                                      as tt_group
    """)[0]
    cek = [
        ("tabel ads.shopee_tokens ada", r["tabel"]),
        ("RLS aktif", r["rls"]),
        ("tanpa policy (web tidak bisa baca token)", r["policy"] == 0),
        ("fungsi ads.shopee_save_token", r["fn_save"]),
        ("fungsi ads.shopee_connections", r["fn_list"]),
        ("fungsi ads.shopee_disconnect", r["fn_disconnect"]),
        ("authenticated TIDAK bisa SELECT token", r["web_tidak_baca"]),
        ("authenticated bisa panggil RPC koneksi", r["web_rpc"]),
        ("tabel public.shopee_daily ada", r["daily"]),
        ("web hanya bisa BACA shopee_daily", r["daily_baca_saja"]),
        ("tabel ads.shopee_shops ada (tertutup untuk web)", r["shops"] and r["shops_tertutup"]),
        ("kolom profit Shopee (net_revenue, hpp_total, hpp_missing_units, sku)", r["kolom_profit"] == 4),
        ("tabel ads.shopee_order_fee ada (tertutup untuk web)", r["order_fee"] and r["order_fee_tertutup"]),
        ("7 tabel campaign TikTok ada (tertutup untuk web)", r["tt_tabel"] == 7),
        ("12 fungsi campaign TikTok bisa dipanggil web (bukan anon)", r["tt_rpc"] == 12),
        ("eksekutor server (role ads_writer) boleh baca/tulis tabel campaign"
         + (" — role ads_writer TIDAK ADA" if r["tt_writer"] is None else ""), r["tt_writer"] is True),
        ("kolom ads.tt_products.product_group (nama produk dashboard)", r["tt_group"]),
    ]
    gagal = 0
    for label, ok in cek:
        print(("OK    " if ok else "GAGAL ") + label)
        gagal += 0 if ok else 1
    if gagal:
        raise Gagal(f"{gagal} pemeriksaan gagal")
    print("HASIL: SEMUA OK")


# ---------------------------------------------------------------- Shopee

def shopee_env():
    return "live" if os.environ.get("SHOPEE_ENV", "").strip().lower() == "live" else "sandbox"


def shopee_host():
    return (os.environ.get("SHOPEE_HOST", "").strip() or SHOPEE_HOSTS[shopee_env()]).rstrip("/")


def shopee_creds(app):
    pre = "SHOPEE_SHOP" if app == "shop" else "SHOPEE_ADS"
    pid = os.environ.get(f"{pre}_PARTNER_ID", "").strip()
    key = os.environ.get(f"{pre}_PARTNER_KEY", "").strip()
    if not pid.isdigit() or not key:
        return None
    return int(pid), key


def _http_json(method, url, body=None, timeout=30):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    req.add_header("User-Agent", "hermes-iklan-freca/1.1")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode() or "null")
    except urllib.error.HTTPError as e:
        txt = e.read().decode(errors="replace")
        try:
            return e.code, json.loads(txt)
        except ValueError:
            return e.code, {"message": txt[:300]}
    except (urllib.error.URLError, TimeoutError) as e:
        raise Gagal(f"Tidak bisa menghubungi Shopee: {getattr(e, 'reason', e)}")


def shopee_refresh_call(app, shop_id, refresh_token):
    creds = shopee_creds(app)
    if not creds:
        raise Gagal(f"SHOPEE_{'SHOP' if app == 'shop' else 'ADS'}_PARTNER_ID/KEY belum diisi di {SECRETS.name}")
    pid, key = creds
    path = "/api/v2/auth/access_token/get"
    ts = int(time.time())
    sign = hmac.new(key.encode(), f"{pid}{path}{ts}".encode(), hashlib.sha256).hexdigest()
    url = f"{shopee_host()}{path}?partner_id={pid}&timestamp={ts}&sign={sign}"
    code, js = _http_json("POST", url, {"refresh_token": refresh_token, "partner_id": pid, "shop_id": int(shop_id)})
    if not isinstance(js, dict):
        raise Gagal(f"Shopee merespons HTTP {code} tanpa JSON")
    if js.get("error"):
        raise Gagal(f"Shopee: {js.get('error')} — {js.get('message', '')}".strip(" —"))
    if code >= 300 or not js.get("access_token") or not js.get("refresh_token"):
        raise Gagal(f"Shopee tidak mengirim token (HTTP {code})")
    exp = js.get("expire_in")
    exp = int(exp) if isinstance(exp, (int, float)) and exp > 0 else 14400
    return js["access_token"], js["refresh_token"], exp


def cmd_shopee_status(db):
    rows = db.rows("""
        select app, env, shop_id, shop_name, status, last_error,
               to_char(access_expires_at at time zone 'Asia/Jakarta', 'DD Mon HH24:MI')  as akses_sd,
               to_char(refresh_expires_at at time zone 'Asia/Jakarta', 'DD Mon YYYY')    as hubungkan_ulang_sblm,
               to_char(refreshed_at at time zone 'Asia/Jakarta', 'DD Mon HH24:MI')       as refresh_terakhir
        from ads.shopee_tokens order by env desc, app, shop_name
    """)
    if not rows:
        print("Belum ada toko Shopee yang terhubung.")
        return
    for r in rows:
        nama = r.get("shop_name") or f"shop_id {r['shop_id']}"
        print(f"- [{r['env']}] {APP_LABEL.get(r['app'], r['app'])} · {nama} (shop_id {r['shop_id']}) · status {r['status']}"
              f" · token s/d {r['akses_sd']} WIB · refresh terakhir {r.get('refresh_terakhir') or '-'}"
              f" · hubungkan ulang sebelum {r['hubungkan_ulang_sblm']}")
        if r.get("last_error"):
            print(f"    error: {r['last_error']}")
    print(f"Total {len(rows)} koneksi.")


def cmd_shopee_refresh(db, semua=False, diam=False):
    env = shopee_env()
    rows = db.rows(f"""
        select app, shop_id, shop_name, refresh_token
        from ads.shopee_tokens
        where env = $1 and refresh_expires_at > now()
          and ($2 or access_expires_at < now() + interval '{REFRESH_WINDOW_MIN} minutes')
        order by app, shop_id
    """, env, bool(semua))
    stamp = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    if not rows:
        if not diam:
            print(f"[{stamp}] Tidak ada token {env} yang perlu diperbarui.")
            print("HASIL: SEMUA OK")
        return
    gagal = 0
    for r in rows:
        nama = r.get("shop_name") or f"shop_id {r['shop_id']}"
        try:
            access, refresh, exp = shopee_refresh_call(r["app"], r["shop_id"], r["refresh_token"])
            # refresh_token = lama → tidak menimpa token baru dari "Hubungkan toko" yang terjadi bersamaan
            db.rows("""
                update ads.shopee_tokens set
                  access_token = $1, refresh_token = $2,
                  access_expires_at = now() + make_interval(secs => $3),
                  refresh_expires_at = now() + interval '30 days',
                  status = 'ok', last_error = null, refreshed_at = now()
                where app = $4 and env = $5 and shop_id = $6 and refresh_token = $7
            """, access, refresh, int(exp), r["app"], env, int(r["shop_id"]), r["refresh_token"])
            print(f"[{stamp}] OK    {APP_LABEL[r['app']]} · {nama}")
        except Gagal as e:
            gagal += 1
            pesan = str(e)[:300]
            db.rows("""
                update ads.shopee_tokens set status = 'error', last_error = $1
                where app = $2 and env = $3 and shop_id = $4
            """, pesan, r["app"], env, int(r["shop_id"]))
            print(f"[{stamp}] GAGAL {APP_LABEL[r['app']]} · {nama}: {pesan}")
    if gagal:
        raise Gagal(f"{gagal} dari {len(rows)} token gagal diperbarui")
    if not diam:
        print("HASIL: SEMUA OK")


# ---------------------------------------------------------------- Shopee: tarik data (order + iklan) → public.shopee_daily

WIB = dt.timezone(dt.timedelta(hours=7))
ORDER_DIKECUALIKAN = {"CANCELLED", "IN_CANCEL", "UNPAID"}
PRODUK_IKLAN_LAIN = "(Iklan Shopee lainnya)"


def tebak_brand(nama_toko):
    n = (nama_toko or "").lower()
    if "ghazal" in n:
        return "Ghazal"
    if "sultan" in n or "sulkas" in n or "kasturi" in n:
        return "Sultan Kasturi"
    if "momea" in n:
        return "Momea"
    if "freca" in n:
        return "Freca"
    return (nama_toko or "").strip() or "Shopee"


def _norm(s):
    return re.sub(r"\s+", " ", (s or "").strip().lower())


def _num(v):
    try:
        x = float(v)
        return x if x == x else 0.0  # NaN → 0
    except (TypeError, ValueError):
        return 0.0


def _tgl_shopee(v):
    """'dd-mm-yyyy' / 'yyyy-mm-dd' / unix → date"""
    if isinstance(v, (int, float)):
        return dt.datetime.fromtimestamp(int(v), WIB).date()
    s = str(v or "").strip()
    for f in ("%d-%m-%Y", "%Y-%m-%d", "%d/%m/%Y"):
        try:
            return dt.datetime.strptime(s, f).date()
        except ValueError:
            continue
    return None


def shopee_api(app, path, shop_id, access_token, params, method="GET", body=None):
    """panggil API shop-level Shopee v2; kembalikan isi 'response'"""
    creds = shopee_creds(app)
    if not creds:
        raise Gagal(f"Partner ID/Key app {app} belum diisi")
    pid, key = creds
    ts = int(time.time())
    sign = hmac.new(key.encode(), f"{pid}{path}{ts}{access_token}{shop_id}".encode(), hashlib.sha256).hexdigest()
    q = {"partner_id": pid, "timestamp": ts, "access_token": access_token, "shop_id": shop_id, "sign": sign}
    q.update({k: v for k, v in params.items() if v is not None})
    url = f"{shopee_host()}{path}?{urllib.parse.urlencode(q)}"
    for coba in range(3):
        code, js = _http_json(method, url, body)
        if isinstance(js, dict) and js.get("error") in ("error_server", "error_busy", "error_too_many_request") and coba < 2:
            time.sleep(2 + coba * 3)
            continue
        break
    if not isinstance(js, dict):
        raise Gagal(f"{path}: HTTP {code} tanpa JSON")
    if js.get("error"):
        raise Gagal(f"{path}: {js.get('error')} — {js.get('message', '')}".strip(" —"))
    if code >= 300:
        raise Gagal(f"{path}: HTTP {code}")
    return js.get("response")


def _jendela(mulai, akhir, maks_hari):
    """potong [mulai, akhir] (date) jadi potongan ≤ maks_hari"""
    a = mulai
    while a <= akhir:
        b = min(akhir, a + dt.timedelta(days=maks_hari - 1))
        yield a, b
        a = b + dt.timedelta(days=1)


class PetaHpp:
    """HPP master (public.ads_hpp_current) → HPP per unit untuk item Shopee.
    Urutan cocok: SKU penjual Shopee (model_sku / item_sku) = kolom varian HPP master → nama varian Shopee
    → awalan nama produk (nama di HPP master bisa terpotong). Semua di dalam brand toko dulu, baru brand lain
    kalau hasilnya tunggal."""

    ABAIKAN = ("draft", "nonaktif", "non aktif", "tidak aktif", "hapus", "arsip", "lama")

    def __init__(self, rows):
        self.per_brand = {}
        for r in rows:
            hpp = _num(r.get("hpp"))
            if hpp <= 0:
                continue
            b = _norm(r.get("brand"))
            catatan = _norm(r.get("catatan"))
            aktif = not any(k in catatan for k in self.ABAIKAN)
            self.per_brand.setdefault(b, []).append((_norm(r.get("variant")), _norm(r.get("product_name")), hpp, aktif))

    @staticmethod
    def _pilih(nilai):
        """nilai: [(hpp, aktif)] → satu HPP: utamakan baris aktif, lalu yang paling sering, seri → terbesar"""
        if not nilai:
            return None
        aktif = [h for h, a in nilai if a] or [h for h, _ in nilai]
        hit = {}
        for h in aktif:
            hit[h] = hit.get(h, 0) + 1
        return max(hit, key=lambda h: (hit[h], h))

    def _cari_di(self, rows, kunci, nama, varian_shopee):
        for k in kunci:
            nilai = [(h, a) for v, _, h, a in rows if v and v == k]
            if nilai:
                return self._pilih(nilai)
        if len(nama) >= 12:
            cocok = [(v, h, a) for v, pn, h, a in rows if len(pn) >= 12 and (nama.startswith(pn) or pn.startswith(nama))]
            if varian_shopee:
                cocok = [x for x in cocok if x[0] == varian_shopee] or cocok
            if cocok and len({h for _, h, _ in cocok}) == 1:
                return cocok[0][1]
        return None

    def cari(self, brand, item_name, model_name, item_sku, model_sku):
        kunci = [k for k in (_norm(model_sku), _norm(item_sku), _norm(model_name)) if k]
        nama, varian = _norm(item_name), _norm(model_name)
        b = _norm(brand)
        h = self._cari_di(self.per_brand.get(b, []), kunci, nama, varian)
        if h is not None:
            return h
        # brand lain: hanya kalau SKU-nya cocok dan HPP-nya tunggal
        nilai = {hh for bb, rows in self.per_brand.items() if bb != b for v, _, hh, _ in rows if v and v in kunci}
        return nilai.pop() if len(nilai) == 1 else None


def muat_hpp(db):
    try:
        return PetaHpp(db.rows("select brand, product_name, variant, hpp, catatan from public.ads_hpp_current"))
    except Gagal as e:
        print(f"catatan: HPP master tidak terbaca ({str(e)[:120]}) — profit dihitung tanpa HPP")
        return PetaHpp([])


def tarik_order(shop_id, token, mulai, akhir, brand=None, hpp=None):
    """order yang dibuat di [mulai, akhir] WIB →
       agg {(tanggal, item_name): {orders, units, gmv, hpp_total, hpp_missing_units, sku}},
       selesai {order_sn: (tanggal, gmv)} untuk order COMPLETED, jumlah order"""
    hpp = hpp or PetaHpp([])
    sns = []
    for a, b in _jendela(mulai, akhir, 14):
        t_from = int(dt.datetime.combine(a, dt.time.min, WIB).timestamp())
        t_to = min(int(dt.datetime.combine(b, dt.time.max, WIB).timestamp()), int(time.time()))
        cursor = ""
        for _ in range(500):
            r = shopee_api("shop", "/api/v2/order/get_order_list", shop_id, token, {
                "time_range_field": "create_time", "time_from": t_from, "time_to": t_to,
                "page_size": 100, "cursor": cursor, "response_optional_fields": "order_status"}) or {}
            for o in r.get("order_list") or []:
                if o.get("order_sn") and o.get("order_status") not in ORDER_DIKECUALIKAN:
                    sns.append(o["order_sn"])
            if not r.get("more"):
                break
            cursor = r.get("next_cursor") or ""
    agg, selesai = {}, {}
    for i in range(0, len(sns), 50):
        r = shopee_api("shop", "/api/v2/order/get_order_detail", shop_id, token, {
            "order_sn_list": ",".join(sns[i:i + 50]),
            "response_optional_fields": "item_list,order_status,create_time"}) or {}
        for o in r.get("order_list") or []:
            if o.get("order_status") in ORDER_DIKECUALIKAN:
                continue
            tgl = _tgl_shopee(o.get("create_time"))
            if not tgl:
                continue
            per_produk = {}
            gmv_order = 0.0
            for it in o.get("item_list") or []:
                nama = (it.get("item_name") or f"item {it.get('item_id')}").strip()
                # batal sebagian (cancelled_qty) tidak dihitung terjual
                qty = max(0, int(_num(it.get("model_quantity_purchased"))) - int(_num(it.get("cancelled_qty"))))
                if qty <= 0:
                    continue
                harga = _num(it.get("model_discounted_price")) or _num(it.get("model_original_price"))
                h = hpp.cari(brand, it.get("item_name"), it.get("model_name"), it.get("item_sku"), it.get("model_sku"))
                d = per_produk.setdefault(nama, {"units": 0, "gmv": 0.0, "hpp_total": 0.0, "hpp_missing_units": 0,
                                                 "sku": (it.get("model_sku") or it.get("item_sku") or "").strip() or None})
                d["units"] += qty
                d["gmv"] += harga * qty
                if h is None:
                    d["hpp_missing_units"] += qty
                else:
                    d["hpp_total"] += h * qty
                gmv_order += harga * qty
            for nama, d in per_produk.items():
                a = agg.setdefault((tgl, nama), {"orders": 0, "units": 0, "gmv": 0.0, "hpp_total": 0.0,
                                                  "hpp_missing_units": 0, "sku": d["sku"]})
                a["orders"] += 1
                for k in ("units", "gmv", "hpp_total", "hpp_missing_units"):
                    a[k] += d[k]
                a["sku"] = a["sku"] or d["sku"]
            if o.get("order_status") == "COMPLETED" and gmv_order > 0:
                selesai[o["order_sn"]] = (tgl, gmv_order)
    return agg, selesai, len(sns)


# ---------------------------------------------------------------- Shopee: potongan (fee) asli dari escrow

ESCROW_MAKS_PER_TOKO = 200      # panggilan get_escrow_detail per toko per sync (sisanya di sync berikutnya)
FEE_JENDELA_HARI = 45           # rasio potongan dihitung dari order selesai 45 hari terakhir
FEE_MIN_SAMPEL = 5


def _fee_default_pct():
    try:
        return max(0.0, min(60.0, float(os.environ.get("SHOPEE_FEE_DEFAULT_PCT", "20"))))
    except ValueError:
        return 20.0


def simpan_escrow(db, shop_id, token, selesai):
    """ambil rincian dana order COMPLETED yang belum tersimpan → ads.shopee_order_fee. → (baru, gagal)"""
    if not selesai:
        return 0, 0
    tgl_min = min(t for t, _ in selesai.values())
    sudah = {r["order_sn"] for r in db.rows(
        "select order_sn from ads.shopee_order_fee where shop_id = $1 and order_date >= $2", shop_id, tgl_min)}
    antre = sorted((sn for sn in selesai if sn not in sudah), key=lambda sn: selesai[sn][0], reverse=True)
    baru = gagal = 0
    for sn in antre[:ESCROW_MAKS_PER_TOKO]:
        try:
            r = shopee_api("shop", "/api/v2/payment/get_escrow_detail", shop_id, token, {"order_sn": sn}) or {}
        except Gagal:
            gagal += 1
            if gagal >= 5:
                break
            continue
        inc = r.get("order_income") or {}
        if inc.get("escrow_amount") is None:
            continue
        angka = {k: v for k, v in inc.items() if isinstance(v, (int, float)) and not isinstance(v, bool)}
        tgl, gmv = selesai[sn]
        ongkir = _num(inc.get("actual_shipping_fee")) - _num(inc.get("shopee_shipping_rebate")) \
            - _num(inc.get("buyer_paid_shipping_fee"))
        db.rows("""
            insert into ads.shopee_order_fee (order_sn, shop_id, order_date, gmv, escrow_amount, commission_fee,
                                              service_fee, transaction_fee, shipping_net, raw, fetched_at)
            values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, now())
            on conflict (order_sn) do update set escrow_amount = excluded.escrow_amount, gmv = excluded.gmv,
                commission_fee = excluded.commission_fee, service_fee = excluded.service_fee,
                transaction_fee = excluded.transaction_fee, shipping_net = excluded.shipping_net,
                raw = excluded.raw, fetched_at = now()
        """, str(sn), shop_id, tgl, round(gmv, 2), _num(inc.get("escrow_amount")),
                _num(inc.get("commission_fee")), _num(inc.get("service_fee")),
                _num(inc.get("seller_transaction_fee")) or _num(inc.get("credit_card_transaction_fee")),
                round(ongkir, 2), json.dumps(angka))
        baru += 1
    return baru, gagal


def rasio_fee(db, shop_id):
    """→ (rasio potongan 0–0.7, keterangan). rasio = 1 − Σ uang diterima (escrow) / Σ GMV order selesai"""
    batas = dt.datetime.now(WIB).date() - dt.timedelta(days=FEE_JENDELA_HARI)
    for q, p, label in (
        ("where shop_id = $1 and order_date >= $2 and gmv > 0", (shop_id, batas), f"{FEE_JENDELA_HARI} hari"),
        ("where shop_id = $1 and gmv > 0", (shop_id,), "semua data"),
    ):
        r = db.rows(f"select count(*)::int n, coalesce(sum(gmv),0) g, coalesce(sum(escrow_amount),0) e "
                    f"from ads.shopee_order_fee {q}", *p)[0]
        if int(r["n"]) >= FEE_MIN_SAMPEL and _num(r["g"]) > 0:
            rasio = max(0.0, min(0.7, 1 - _num(r["e"]) / _num(r["g"])))
            return rasio, f"potongan Shopee {rasio * 100:.1f}% dari {r['n']} order selesai ({label})"
    d = _fee_default_pct()
    return d / 100, f"potongan Shopee pakai perkiraan {d:.0f}% (data escrow belum cukup)"


def _metrik_iklan(m):
    return {
        "expense": _num(m.get("expense")),
        "ad_gmv": _num(m.get("broad_gmv")),
        "ad_orders": int(_num(m.get("broad_order"))),
        "impressions": int(_num(m.get("impression"))),
        "clicks": int(_num(m.get("clicks"))),
    }


def tarik_iklan(shop_id, token, mulai, akhir):
    """→ (per_toko {tanggal: metrik}, per_iklan {(tanggal, ad_name): metrik}, catatan)"""
    catatan = []
    # API iklan Shopee: tanggal mulai ≠ tanggal akhir, rentang ≤ 1 bulan, akhir ≤ hari ini
    if mulai == akhir:
        mulai = mulai - dt.timedelta(days=1)
    per_toko = {}
    for a, b in _jendela(mulai, akhir, 28):
        if a == b:
            a = a - dt.timedelta(days=1)
        r = shopee_api("ads", "/api/v2/ads/get_all_cpc_ads_daily_performance", shop_id, token,
                       {"start_date": a.strftime("%d-%m-%Y"), "end_date": b.strftime("%d-%m-%Y")})
        daftar = r if isinstance(r, list) else (r or {}).get("metrics_list") or (r or {}).get("list") or []
        for m in daftar:
            tgl = _tgl_shopee(m.get("date"))
            if tgl and mulai <= tgl <= akhir:
                per_toko[tgl] = _metrik_iklan(m)

    per_iklan = {}
    try:
        ids, offset = [], 0
        for _ in range(50):
            r = shopee_api("ads", "/api/v2/ads/get_product_level_campaign_id_list", shop_id, token,
                           {"ad_type": "all", "offset": offset, "limit": 100}) or {}
            r = r[0] if isinstance(r, list) and r else r
            lst = r.get("campaign_list") or []
            ids += [str(c.get("campaign_id")) for c in lst if c.get("campaign_id")]
            if not r.get("has_next_page") or not lst:
                break
            offset += len(lst)
        for i in range(0, len(ids), 100):
            for a, b in _jendela(mulai, akhir, 28):
                if a == b:
                    a = a - dt.timedelta(days=1)
                r = shopee_api("ads", "/api/v2/ads/get_product_campaign_daily_performance", shop_id, token, {
                    "start_date": a.strftime("%d-%m-%Y"), "end_date": b.strftime("%d-%m-%Y"),
                    "campaign_id_list": ",".join(ids[i:i + 100])})
                blok = r if isinstance(r, list) else [r or {}]
                for bl in blok:
                    for c in (bl or {}).get("campaign_list") or []:
                        nama = (c.get("ad_name") or f"Iklan {c.get('campaign_id')}").strip()
                        for m in c.get("metrics_list") or c.get("metrics") or []:
                            tgl = _tgl_shopee(m.get("date"))
                            if not tgl or not (mulai <= tgl <= akhir):
                                continue
                            x = _metrik_iklan(m)
                            d = per_iklan.setdefault((tgl, nama), {k: 0 for k in x})
                            for k, v in x.items():
                                d[k] += v
        catatan.append(f"{len(ids)} kampanye iklan produk")
    except Gagal as e:
        catatan.append(f"rincian iklan per produk tidak tersedia ({str(e)[:120]}) — spend dicatat per toko")
        per_iklan = {}
    return per_toko, per_iklan, catatan


def _pajak_shopee(db):
    """[(berlaku_mulai, pct)] menaik — dari Pengaturan → Pajak Spend → Shopee PPN"""
    try:
        rows = db.rows("select berlaku_mulai, pct from public.ads_tax_versions where platform = 'shopee' order by berlaku_mulai")
    except Gagal:
        return []
    return [(r["berlaku_mulai"], _num(r["pct"])) for r in rows if r.get("berlaku_mulai") is not None]


def _pct_pada(pajak, tgl):
    pct = 0.0
    for mulai, p in pajak:
        if isinstance(mulai, str):
            mulai = dt.date.fromisoformat(mulai[:10])
        if mulai <= tgl:
            pct = p
    return pct


def _token_aktif(db, env):
    rows = db.rows("""
        select app, shop_id, shop_name, access_token from ads.shopee_tokens
        where env = $1 and access_expires_at > now() + interval '2 minutes'
    """, env)
    tok = {}
    for r in rows:
        t = tok.setdefault(int(r["shop_id"]), {"shop_name": r.get("shop_name")})
        t[r["app"]] = r["access_token"]
        t["shop_name"] = t.get("shop_name") or r.get("shop_name")
    return tok


def sync_satu_toko(db, shop_id, info, mulai, akhir, pajak, hpp=None):
    nama_toko = info.get("shop_name") or f"shop {shop_id}"
    toko = db.rows("select brand from ads.shopee_shops where shop_id = $1", shop_id)
    if toko and toko[0].get("brand"):
        brand = toko[0]["brand"]
    else:
        brand = tebak_brand(nama_toko)
        db.rows("""insert into ads.shopee_shops (shop_id, shop_name, brand) values ($1, $2, $3)
                   on conflict (shop_id) do update set shop_name = excluded.shop_name""", shop_id, nama_toko, brand)

    catatan = []
    if not info.get("shop"):
        raise Gagal("token app Order & Produk tidak aktif — hubungkan ulang toko ini")
    orders, selesai, n_order = tarik_order(shop_id, info["shop"], mulai, akhir, brand, hpp)
    catatan.append(f"{n_order} order")

    # potongan Shopee asli dari rincian dana order selesai
    try:
        baru, gagal_esc = simpan_escrow(db, shop_id, info["shop"], selesai)
        if baru or gagal_esc:
            catatan.append(f"escrow +{baru}" + (f" ({gagal_esc} gagal)" if gagal_esc else ""))
    except Gagal as e:
        catatan.append(f"escrow tidak terbaca ({str(e)[:100]})")
    fee, ket_fee = rasio_fee(db, shop_id)
    catatan.append(ket_fee)

    per_toko, per_iklan = {}, {}
    if info.get("ads"):
        per_toko, per_iklan, c = tarik_iklan(shop_id, info["ads"], mulai, akhir)
        catatan += c
    else:
        catatan.append("app Iklan belum terhubung — spend 0")

    # nama iklan → nama produk (sama persis, abaikan huruf besar/spasi)
    nama_produk = {_norm(n): n for (_, n) in orders}
    for r in db.rows("select distinct product from public.shopee_daily where shop_id = $1", shop_id):
        nama_produk.setdefault(_norm(r["product"]), r["product"])

    baris = {}

    def ambil(tgl, produk):
        return baris.setdefault((tgl, produk), {"orders": 0, "units": 0, "gmv": 0.0, "expense": 0.0, "ad_gmv": 0.0,
                                               "ad_orders": 0, "impressions": 0, "clicks": 0, "hpp_total": 0.0,
                                               "hpp_missing_units": 0, "sku": None})

    for (tgl, produk), o in orders.items():
        b = ambil(tgl, produk)
        for k in ("orders", "units", "gmv", "hpp_total", "hpp_missing_units"):
            b[k] += o[k]
        b["sku"] = b["sku"] or o.get("sku")
    iklan_per_tgl = {}
    for (tgl, ad_name), m in per_iklan.items():
        b = ambil(tgl, nama_produk.get(_norm(ad_name), ad_name))
        for k in ("expense", "ad_gmv", "ad_orders", "impressions", "clicks"):
            b[k] += m[k]
        iklan_per_tgl[tgl] = iklan_per_tgl.get(tgl, 0.0) + m["expense"]
    # sisa biaya iklan toko yang tidak terpetakan ke kampanye produk
    for tgl, m in per_toko.items():
        sisa = m["expense"] - iklan_per_tgl.get(tgl, 0.0)
        if sisa > 1:
            b = ambil(tgl, PRODUK_IKLAN_LAIN)
            b["expense"] += sisa
            if not per_iklan:
                for k in ("ad_gmv", "ad_orders", "impressions", "clicks"):
                    b[k] += m[k]

    perintah = [("delete from public.shopee_daily where shop_id = $1 and date between $2 and $3", (shop_id, mulai, akhir))]
    tot = {"gmv": 0.0, "spend": 0.0, "profit": 0.0}
    hpp_hilang = {}
    for (tgl, produk), b in sorted(baris.items()):
        spend = round(b["expense"] * (1 + _pct_pada(pajak, tgl) / 100), 2)
        gmv = round(b["gmv"], 2)
        net = round(gmv * (1 - fee), 2)
        profit = round(net - b["hpp_total"] - spend, 2)
        tot["gmv"] += gmv
        tot["spend"] += spend
        tot["profit"] += profit
        if b["hpp_missing_units"]:
            hpp_hilang[produk] = hpp_hilang.get(produk, 0) + b["hpp_missing_units"]
        perintah.append(("""
            insert into public.shopee_daily (date, shop_id, shop_name, brand, product, sku, orders, units, gmv, spend,
                                             expense_raw, ad_gmv, ad_orders, impressions, clicks, cpr, roas,
                                             net_revenue, hpp_total, hpp_missing_units, profit, poas, npm,
                                             margin_per_order, fee_pct, updated_at)
            values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
                    $18, $19, $20, $21, $22, $23, $24, $25, now())
        """, (tgl, shop_id, nama_toko, brand, produk[:300], b["sku"], int(b["orders"]), int(b["units"]), gmv, spend,
              round(b["expense"], 2), round(b["ad_gmv"], 2), int(b["ad_orders"]), int(b["impressions"]), int(b["clicks"]),
              round(spend / b["orders"], 2) if b["orders"] and spend > 0 else None,
              round(gmv / spend, 4) if spend > 0 else None,
              net, round(b["hpp_total"], 2), int(b["hpp_missing_units"]), profit,
              round(profit / spend, 4) if spend > 0 else None,
              round(profit / gmv * 100, 4) if gmv > 0 else None,
              round(profit / b["orders"], 2) if b["orders"] else None,
              round(fee * 100, 2))))
    if hpp_hilang:
        top = sorted(hpp_hilang.items(), key=lambda x: -x[1])[:5]
        catatan.append("HPP belum ketemu: " + ", ".join(f"{p[:40]} ({u} unit)" for p, u in top))
    perintah.append(("""update ads.shopee_shops set last_sync_at = now(), last_sync_ok = true, last_sync_note = $2,
                               shop_name = $3 where shop_id = $1""", (shop_id, "; ".join(catatan)[:500], nama_toko)))
    db.transaksi(perintah)
    return brand, nama_toko, len(baris), tot, catatan


def cmd_shopee_sync(db, hari=14):
    env = shopee_env()
    # perbarui dulu token yang hampir habis (diam kalau tidak ada)
    try:
        cmd_shopee_refresh(db, diam=True)
    except Gagal as e:
        print(f"catatan refresh: {e}")
    akhir = dt.datetime.now(WIB).date()
    mulai = akhir - dt.timedelta(days=max(1, hari) - 1)
    tok = _token_aktif(db, env)
    if not tok:
        print(f"Tidak ada toko Shopee ({env}) dengan token aktif.")
        print("HASIL: SEMUA OK")
        return
    pajak = _pajak_shopee(db)
    hpp = muat_hpp(db)
    gagal = 0
    print(f"Sync Shopee {env}: {mulai} s/d {akhir} (WIB), {len(tok)} toko")
    for shop_id, info in sorted(tok.items()):
        try:
            brand, nama, n, t, cat = sync_satu_toko(db, shop_id, info, mulai, akhir, pajak, hpp)
            roas = f"{t['gmv'] / t['spend']:.2f}" if t["spend"] else "-"
            poas = f"{t['profit'] / t['spend']:.2f}" if t["spend"] else "-"
            npm = f"{t['profit'] / t['gmv'] * 100:.1f}%" if t["gmv"] else "-"
            print(f"OK    {nama} → {brand}: {n} baris | GMV {t['gmv']:,.0f} | spend {t['spend']:,.0f} | "
                  f"profit {t['profit']:,.0f} | ROAS {roas} | POAS {poas} | NPM {npm}")
            for c in cat:
                print(f"      - {c}")
        except Gagal as e:
            gagal += 1
            pesan = str(e)[:300]
            try:
                db.rows("""insert into ads.shopee_shops (shop_id, shop_name, brand, last_sync_at, last_sync_ok, last_sync_note)
                           values ($1, $2, $3, now(), false, $4)
                           on conflict (shop_id) do update set last_sync_at = now(), last_sync_ok = false,
                                                              last_sync_note = excluded.last_sync_note""",
                        shop_id, info.get("shop_name"), tebak_brand(info.get("shop_name")), pesan)
            except Gagal:
                pass
            print(f"GAGAL {info.get('shop_name') or shop_id}: {pesan}")
    if gagal:
        raise Gagal(f"{gagal} dari {len(tok)} toko gagal disinkron")
    print("HASIL: SEMUA OK")


def _bentuk(v, d=0):
    """ringkas struktur JSON (kunci & tipe) tanpa isi nilai — aman untuk dibagikan"""
    if d > 7:
        return "…"
    if isinstance(v, dict):
        return {k: _bentuk(x, d + 1) for k, x in list(v.items())[:40]}
    if isinstance(v, list):
        return [f"{len(v)} item", _bentuk(v[0], d + 1)] if v else "[]"
    return type(v).__name__


def cmd_shopee_probe(db):
    """tampilkan BENTUK respons API Shopee (tanpa nilai/token) untuk toko pertama — bahan debug"""
    tok = _token_aktif(db, shopee_env())
    if not tok:
        print("Tidak ada toko dengan token aktif.")
        return
    shop_id, info = sorted(tok.items())[0]
    hari_ini = dt.datetime.now(WIB).date()
    kemarin = hari_ini - dt.timedelta(days=1)
    t_from = int(dt.datetime.combine(kemarin, dt.time.min, WIB).timestamp())
    uji = []
    if info.get("shop"):
        uji.append(("shop", "/api/v2/order/get_order_list", {"time_range_field": "create_time", "time_from": t_from,
                                                            "time_to": int(time.time()), "page_size": 5,
                                                            "response_optional_fields": "order_status"}))
    if info.get("ads"):
        d = {"start_date": kemarin.strftime("%d-%m-%Y"), "end_date": hari_ini.strftime("%d-%m-%Y")}
        uji += [("ads", "/api/v2/ads/get_all_cpc_ads_daily_performance", d),
                ("ads", "/api/v2/ads/get_product_level_campaign_id_list", {"ad_type": "all", "offset": 0, "limit": 5})]
    print(f"Toko: {info.get('shop_name')} (shop_id {shop_id})")
    for app, path, params in uji:
        try:
            r = shopee_api(app, path, shop_id, info[app], params)
            print(f"\n{path}:\n{json.dumps(_bentuk(r), ensure_ascii=False, indent=1)}")
            if path.endswith("get_order_list"):
                sns = [o.get("order_sn") for o in (r or {}).get("order_list") or [] if o.get("order_sn")][:2]
                if sns:
                    d = shopee_api("shop", "/api/v2/order/get_order_detail", shop_id, info["shop"], {
                        "order_sn_list": ",".join(sns), "response_optional_fields": "item_list,order_status,create_time"})
                    print(f"\n/api/v2/order/get_order_detail:\n{json.dumps(_bentuk(d), ensure_ascii=False, indent=1)}")
        except Gagal as e:
            print(f"\n{path}: GAGAL {e}")


def cmd_shopee_cek_profit(db, hari=14):
    """Bahan desain profit Shopee: HPP master, varian Shopee yang terjual, dan rincian biaya (escrow) beberapa order selesai.
    Tidak mencetak token / data pembeli."""
    tok = _token_aktif(db, shopee_env())
    if not tok:
        print("Tidak ada toko dengan token aktif.")
        return
    akhir = dt.datetime.now(WIB).date()
    mulai = akhir - dt.timedelta(days=hari - 1)
    for shop_id, info in sorted(tok.items()):
        nama_toko = info.get("shop_name") or shop_id
        brand_r = db.rows("select brand from ads.shopee_shops where shop_id = $1", shop_id)
        brand = brand_r[0]["brand"] if brand_r else tebak_brand(info.get("shop_name"))
        print(f"\n==================== {nama_toko} (shop_id {shop_id}) → brand {brand}")

        # 1) HPP master untuk brand ini
        try:
            hpp = db.rows("""select sku_id, product_id, product_name, variant, harga_jual, hpp, catatan
                             from public.ads_hpp_current where brand = $1 order by product_name, variant""", brand)
        except Gagal as e:
            hpp = []
            print(f"HPP master tidak terbaca: {e}")
        print(f"\n--- HPP master brand {brand}: {len(hpp)} SKU")
        print("sku_id | product_id | produk | varian | harga_jual | hpp | catatan")
        for r in hpp:
            print(" | ".join(str(r.get(k) if r.get(k) is not None else "") for k in
                             ("sku_id", "product_id", "product_name", "variant", "harga_jual", "hpp", "catatan")))

        if not info.get("shop"):
            print("token Order & Produk tidak aktif — lewati")
            continue

        # 2) varian Shopee yang terjual
        sns, selesai = [], []
        t_from = int(dt.datetime.combine(mulai, dt.time.min, WIB).timestamp())
        t_to = int(time.time())
        cursor = ""
        for _ in range(200):
            r = shopee_api("shop", "/api/v2/order/get_order_list", shop_id, info["shop"], {
                "time_range_field": "create_time", "time_from": t_from, "time_to": t_to,
                "page_size": 100, "cursor": cursor, "response_optional_fields": "order_status"}) or {}
            for o in r.get("order_list") or []:
                if o.get("order_sn"):
                    sns.append(o["order_sn"])
                    if o.get("order_status") == "COMPLETED":
                        selesai.append(o["order_sn"])
            if not r.get("more"):
                break
            cursor = r.get("next_cursor") or ""
        varian, status = {}, {}
        for i in range(0, len(sns), 50):
            r = shopee_api("shop", "/api/v2/order/get_order_detail", shop_id, info["shop"], {
                "order_sn_list": ",".join(sns[i:i + 50]),
                "response_optional_fields": "item_list,order_status,cod"}) or {}
            for o in r.get("order_list") or []:
                st = o.get("order_status")
                status[st] = status.get(st, 0) + 1
                for it in o.get("item_list") or []:
                    k = (it.get("item_id"), it.get("item_name"), it.get("model_id"), it.get("model_name"),
                         it.get("item_sku"), it.get("model_sku"))
                    v = varian.setdefault(k, [0, 0.0, 0])
                    q = int(_num(it.get("model_quantity_purchased")))
                    v[0] += q
                    v[1] += _num(it.get("model_discounted_price")) * q
                    v[2] += int(_num(it.get("cancelled_qty")))
        print(f"\n--- Status {len(sns)} order {hari} hari terakhir: " + ", ".join(f"{k} {v}" for k, v in sorted(status.items(), key=lambda x: -x[1])))
        print(f"\n--- Varian Shopee terjual ({len(varian)}):")
        print("item_id | item_name | model_id | model_name | item_sku | model_sku | qty | gmv | cancelled_qty")
        for k, v in sorted(varian.items(), key=lambda x: -x[1][1]):
            print(" | ".join(str(x if x is not None else "") for x in k) + f" | {v[0]} | {v[1]:.0f} | {v[2]}")

        # 3) rincian biaya (escrow) 3 order selesai
        print(f"\n--- Escrow (rincian dana) contoh order COMPLETED: {len(selesai)} order selesai")
        for sn in selesai[:3]:
            try:
                r = shopee_api("shop", "/api/v2/payment/get_escrow_detail", shop_id, info["shop"], {"order_sn": sn}) or {}
                inc = r.get("order_income") or {}
                angka = {k: v for k, v in inc.items() if isinstance(v, (int, float)) and not isinstance(v, bool)}
                print(f"\norder …{str(sn)[-4:]}: order_income angka = {json.dumps(angka, ensure_ascii=False)}")
                lain = {k: _bentuk(v) for k, v in inc.items() if k not in angka}
                if lain:
                    print(f"  kolom lain order_income = {json.dumps(lain, ensure_ascii=False)}")
                print(f"  kunci tingkat atas = {sorted(r.keys())}")
            except Gagal as e:
                print(f"order …{str(sn)[-4:]}: GAGAL {e}")


# ---------------------------------------------------------------- jadwal (crontab)

def _crontab_baca():
    if not shutil.which("crontab"):
        raise Gagal("perintah crontab tidak ada di mesin ini — pakai fitur jadwal Hermes (lihat SKILL.md)")
    r = subprocess.run(["crontab", "-l"], capture_output=True, text=True)
    return r.stdout if r.returncode == 0 else ""


def _crontab_tulis(isi):
    r = subprocess.run(["crontab", "-"], input=isi, text=True, capture_output=True)
    if r.returncode != 0:
        raise Gagal(f"gagal menulis crontab: {r.stderr.strip()}")


def cmd_pasang_jadwal():
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    lama = [l for l in _crontab_baca().splitlines() if CRON_TAG not in l]
    py = sys.executable or shutil.which("python3") or "python3"
    baris = f'17 * * * * "{py}" "{Path(__file__).resolve()}" shopee-refresh >> "{LOG_DIR / "iklan-freca-shopee.log"}" 2>&1 {CRON_TAG}'
    _crontab_tulis("\n".join(lama + [baris]) + "\n")
    print("Jadwal terpasang: shopee-refresh tiap jam menit 17.")
    print(f"Log: {LOG_DIR / 'iklan-freca-shopee.log'}")
    print("HASIL: SEMUA OK")


def cmd_hapus_jadwal():
    baru = [l for l in _crontab_baca().splitlines() if CRON_TAG not in l]
    _crontab_tulis("\n".join(baru) + ("\n" if baru else ""))
    print("Jadwal shopee-refresh dihapus.")


# ---------------------------------------------------------------- main

def _arg_hari(argv):
    """--hari N (1–90), default 14"""
    if "--hari" in argv:
        i = argv.index("--hari")
        if i + 1 < len(argv) and argv[i + 1].isdigit():
            return max(1, min(90, int(argv[i + 1])))
        raise Gagal("pakai: shopee-sync --hari N (1–90)")
    return 14


def main(argv):
    if len(argv) < 2 or argv[1] in ("-h", "--help", "help"):
        print(__doc__)
        return 0
    cmd = argv[1]
    db = None
    try:
        if cmd == "pasang-jadwal":
            cmd_pasang_jadwal()
            return 0
        if cmd == "hapus-jadwal":
            cmd_hapus_jadwal()
            return 0
        perintah = {
            "cek": lambda: cmd_cek(db),
            "migrate": lambda: cmd_migrate(db),
            "verifikasi": lambda: cmd_verifikasi(db),
            "shopee-status": lambda: cmd_shopee_status(db),
            "shopee-refresh": lambda: cmd_shopee_refresh(db, semua="--semua" in argv[2:]),
            "shopee-sync": lambda: cmd_shopee_sync(db, hari=_arg_hari(argv)),
            "shopee-probe": lambda: cmd_shopee_probe(db),
            "shopee-cek-profit": lambda: cmd_shopee_cek_profit(db),
        }
        if cmd not in perintah:
            print(f"Perintah tidak dikenal: {cmd}\n{__doc__}")
            return 2
        db = DB(muat_kredensial())
        perintah[cmd]()
        return 0
    except Gagal as e:
        print(f"GAGAL: {e}")
        return 1
    finally:
        if db is not None:
            db.close()


if __name__ == "__main__":
    sys.exit(main(sys.argv))
