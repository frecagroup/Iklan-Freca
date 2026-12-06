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

def _pakai_dollar_ke_persen(query):
    """$1,$2,... → %s (urutan parameter sama) untuk psycopg"""
    return re.sub(r"\$\d+", "%s", query.replace("%", "%%"))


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
                cur.execute(_pakai_dollar_ke_persen(query), params)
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
               else has_function_privilege('authenticated', 'ads.shopee_connections()', 'execute') end as web_rpc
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


def cmd_shopee_refresh(db, semua=False):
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
    print("HASIL: SEMUA OK")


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
