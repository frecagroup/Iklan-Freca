#!/usr/bin/env python3
"""
iklan_freca_db.py — perintah database & token Shopee untuk Freca Ads Dashboard (ads.frecagroup.id).

Dijalankan Hermes di Mac Mini. Python stdlib saja.
Akses database lewat Supabase Management API (POST /v1/projects/{ref}/database/query)
memakai Personal Access Token (sbp_...). Tidak perlu supabase link / password DB / clone repo.

Kredensial: ~/.hermes/secrets/iklan-freca.env (chmod 600). File ini MENANG atas environment.
Token / key / password tidak pernah dicetak.

Perintah:
  cek               cek token, project, dan kredensial Shopee
  migrate           jalankan semua sql/*.sql (idempoten) lalu verifikasi
  verifikasi        cek tabel, RLS, fungsi & hak akses Shopee
  shopee-status     daftar toko Shopee yang terhubung (tanpa token)
  shopee-refresh    perbarui access token yang habis dalam 90 menit (--semua: semua token)
  pasang-jadwal     pasang crontab: shopee-refresh tiap jam (menit 17)
  hapus-jadwal      hapus crontab shopee-refresh
"""

import datetime as dt
import hashlib
import hmac
import json
import os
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

# Isi setelah "cek" pertama berhasil (ref project Supabase ads.frecagroup.id). Kosong = hanya cek tanda tangan schema.
REF_IKLAN_FRECA = ""

SHOPEE_HOSTS = {
    "sandbox": "https://openplatform.sandbox.test-stable.shopee.sg",
    "live": "https://partner.shopeemobile.com",
}
APP_LABEL = {"shop": "Order & Produk (Freca Shopee App)", "ads": "Iklan (Freca Shopee Ads)"}
REFRESH_WINDOW_MIN = 90
CRON_TAG = "# hermes:iklan-freca:shopee-refresh"
SECRET_KEYS = ("SUPABASE_ACCESS_TOKEN", "SHOPEE_SHOP_PARTNER_KEY", "SHOPEE_ADS_PARTNER_KEY")


class Gagal(Exception):
    pass


# ---------------------------------------------------------------- kredensial

def muat_kredensial():
    if not SECRETS.exists():
        raise Gagal(f"File kredensial {SECRETS} belum ada. Buat dulu (lihat SKILL.md bagian Kredensial).")
    mode = SECRETS.stat().st_mode
    if mode & (stat.S_IRWXG | stat.S_IRWXO):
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
    ref = os.environ.get("SUPABASE_PROJECT_REF", "").strip()
    token = os.environ.get("SUPABASE_ACCESS_TOKEN", "").strip()
    if not ref:
        raise Gagal(f"SUPABASE_PROJECT_REF kosong di {SECRETS.name}")
    if not token.startswith("sbp_"):
        raise Gagal(f"SUPABASE_ACCESS_TOKEN di {SECRETS.name} harus Personal Access Token (diawali sbp_)")
    if REF_IKLAN_FRECA and ref != REF_IKLAN_FRECA:
        raise Gagal(f"Ref {ref} bukan project {PROJECT} ({REF_IKLAN_FRECA}). File kredensial salah project?")
    return ref, token


def api_base():
    return os.environ.get("SUPABASE_API_BASE", "https://api.supabase.com").rstrip("/")


# ---------------------------------------------------------------- Management API

def _http(method, url, token=None, body=None, timeout=60):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    req.add_header("Accept", "application/json")
    req.add_header("User-Agent", "hermes-iklan-freca/1.0")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            txt = r.read().decode() or "null"
            return r.status, json.loads(txt)
    except urllib.error.HTTPError as e:
        txt = e.read().decode(errors="replace")
        try:
            return e.code, json.loads(txt)
        except ValueError:
            return e.code, {"message": txt[:300]}
    except (urllib.error.URLError, TimeoutError) as e:
        raise Gagal(f"Tidak bisa menghubungi {url.split('/')[2]}: {getattr(e, 'reason', e)}")


def pastikan_akses(ref, token):
    code, js = _http("GET", f"{api_base()}/v1/projects/{ref}", token)
    if code in (401, 403):
        raise Gagal(f"token tidak punya akses ke project {PROJECT} — kemungkinan token akun/project lain (HTTP {code})")
    if code == 404:
        raise Gagal(f"project ref {ref} tidak ditemukan")
    if code != 200:
        raise Gagal(f"Gagal cek project (HTTP {code}): {js.get('message') if isinstance(js, dict) else js}")
    return js if isinstance(js, dict) else {}


def sql(ref, token, query):
    code, js = _http("POST", f"{api_base()}/v1/projects/{ref}/database/query", token, {"query": query}, timeout=120)
    if code >= 300:
        msg = js.get("message") if isinstance(js, dict) else js
        raise Gagal(f"SQL gagal (HTTP {code}): {msg}")
    return js if isinstance(js, list) else []


def q(v):
    """literal SQL aman (string / None)"""
    if v is None:
        return "null"
    return "'" + str(v).replace("'", "''") + "'"


def cek_tanda_tangan(ref, token):
    rows = sql(ref, token, """
        select
          to_regclass('public.ads_daily') is not null as ads_daily,
          exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'ads' and p.proname = 'is_settings_editor') as is_editor_fn
    """)
    r = rows[0] if rows else {}
    if not (r.get("ads_daily") and r.get("is_editor_fn")):
        raise Gagal("Project ini tidak punya public.ads_daily + ads.is_settings_editor() — sepertinya BUKAN database Freca Ads. Berhenti.")


# ---------------------------------------------------------------- perintah DB

def cmd_cek(ref, token):
    p = pastikan_akses(ref, token)
    print(f"Project: {p.get('name', '?')} (ref {ref}, region {p.get('region', '?')})")
    cek_tanda_tangan(ref, token)
    print("Database Freca Ads dikenali (public.ads_daily + ads.is_settings_editor ada).")
    rows = sql(ref, token, "select to_regclass('ads.shopee_tokens') is not null as ada")
    print("Tabel ads.shopee_tokens:", "ADA" if rows and rows[0].get("ada") else "BELUM (jalankan migrate)")
    env = shopee_env()
    print(f"Shopee lingkungan: {env}")
    for app in ("shop", "ads"):
        print(f"  {APP_LABEL[app]}: Partner ID/Key", "terisi" if shopee_creds(app) else "BELUM diisi")
    print("HASIL: CEK OK")


def cmd_migrate(ref, token):
    pastikan_akses(ref, token)
    cek_tanda_tangan(ref, token)
    files = sorted(SQL_DIR.glob("*.sql"))
    if not files:
        raise Gagal(f"Tidak ada file SQL di {SQL_DIR}")
    for f in files:
        body = f.read_text(encoding="utf-8")
        print(f"migrate {f.name} ...", end=" ", flush=True)
        sql(ref, token, f"begin;\n{body}\ncommit;")
        print("ok")
    cmd_verifikasi(ref, token, skip_akses=True)


def cmd_verifikasi(ref, token, skip_akses=False):
    if not skip_akses:
        pastikan_akses(ref, token)
    rows = sql(ref, token, """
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
    """)
    r = rows[0] if rows else {}
    cek = [
        ("tabel ads.shopee_tokens ada", r.get("tabel")),
        ("RLS aktif", r.get("rls")),
        ("tanpa policy (web tidak bisa baca token)", r.get("policy") == 0),
        ("fungsi ads.shopee_save_token", r.get("fn_save")),
        ("fungsi ads.shopee_connections", r.get("fn_list")),
        ("fungsi ads.shopee_disconnect", r.get("fn_disconnect")),
        ("authenticated TIDAK bisa SELECT token", r.get("web_tidak_baca")),
        ("authenticated bisa panggil RPC koneksi", r.get("web_rpc")),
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


def shopee_refresh_call(app, shop_id, refresh_token):
    creds = shopee_creds(app)
    if not creds:
        raise Gagal(f"SHOPEE_{'SHOP' if app == 'shop' else 'ADS'}_PARTNER_ID/KEY belum diisi di {SECRETS.name}")
    pid, key = creds
    path = "/api/v2/auth/access_token/get"
    ts = int(time.time())
    sign = hmac.new(key.encode(), f"{pid}{path}{ts}".encode(), hashlib.sha256).hexdigest()
    url = f"{shopee_host()}{path}?partner_id={pid}&timestamp={ts}&sign={sign}"
    code, js = _http("POST", url, body={"refresh_token": refresh_token, "partner_id": pid, "shop_id": int(shop_id)}, timeout=30)
    if not isinstance(js, dict):
        raise Gagal(f"Shopee merespons HTTP {code} tanpa JSON")
    if js.get("error"):
        raise Gagal(f"Shopee: {js.get('error')} — {js.get('message', '')}".strip(" —"))
    if code >= 300 or not js.get("access_token") or not js.get("refresh_token"):
        raise Gagal(f"Shopee tidak mengirim token (HTTP {code})")
    exp = js.get("expire_in")
    exp = int(exp) if isinstance(exp, (int, float)) and exp > 0 else 14400
    return js["access_token"], js["refresh_token"], exp


def cmd_shopee_status(ref, token):
    pastikan_akses(ref, token)
    rows = sql(ref, token, """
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


def cmd_shopee_refresh(ref, token, semua=False):
    pastikan_akses(ref, token)
    env = shopee_env()
    syarat = "true" if semua else f"access_expires_at < now() + interval '{REFRESH_WINDOW_MIN} minutes'"
    rows = sql(ref, token, f"""
        select app, shop_id, shop_name, refresh_token
        from ads.shopee_tokens
        where env = {q(env)} and refresh_expires_at > now() and ({syarat})
        order by app, shop_id
    """)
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
            # where refresh_token = lama → tidak menimpa token baru dari "Hubungkan toko" yang terjadi bersamaan
            sql(ref, token, f"""
                update ads.shopee_tokens set
                  access_token = {q(access)}, refresh_token = {q(refresh)},
                  access_expires_at = now() + make_interval(secs => {int(exp)}),
                  refresh_expires_at = now() + interval '30 days',
                  status = 'ok', last_error = null, refreshed_at = now()
                where app = {q(r['app'])} and env = {q(env)} and shop_id = {int(r['shop_id'])}
                  and refresh_token = {q(r['refresh_token'])}
            """)
            print(f"[{stamp}] OK    {APP_LABEL[r['app']]} · {nama}")
        except Gagal as e:
            gagal += 1
            pesan = str(e)[:300]
            sql(ref, token, f"""
                update ads.shopee_tokens set status = 'error', last_error = {q(pesan)}
                where app = {q(r['app'])} and env = {q(env)} and shop_id = {int(r['shop_id'])}
            """)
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
    isi = _crontab_baca()
    baru = [l for l in isi.splitlines() if CRON_TAG not in l]
    _crontab_tulis("\n".join(baru) + ("\n" if baru else ""))
    print("Jadwal shopee-refresh dihapus.")


# ---------------------------------------------------------------- main

def main(argv):
    if len(argv) < 2 or argv[1] in ("-h", "--help", "help"):
        print(__doc__)
        return 0
    cmd = argv[1]
    try:
        if cmd == "pasang-jadwal":
            cmd_pasang_jadwal()
            return 0
        if cmd == "hapus-jadwal":
            cmd_hapus_jadwal()
            return 0
        ref, token = muat_kredensial()
        if cmd == "cek":
            cmd_cek(ref, token)
        elif cmd == "migrate":
            cmd_migrate(ref, token)
        elif cmd == "verifikasi":
            cmd_verifikasi(ref, token)
        elif cmd == "shopee-status":
            cmd_shopee_status(ref, token)
        elif cmd == "shopee-refresh":
            cmd_shopee_refresh(ref, token, semua="--semua" in argv[2:])
        else:
            print(f"Perintah tidak dikenal: {cmd}\n{__doc__}")
            return 2
        return 0
    except Gagal as e:
        print(f"GAGAL: {e}")
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
