#!/usr/bin/env python3
"""
campaign_rules.py — eksekutor aturan campaign TikTok GMV Max untuk Freca Ads Dashboard (ads.frecagroup.id).

Dipasang di server-freca, mesin OrbStack frecagroup: /root/grokbot-freca/campaign_rules.py
Dijalankan cron root tiap menit:  * * * * * cd /root/grokbot-freca && /usr/bin/python3 campaign_rules.py >> output/campaign_rules.log 2>&1

Tugas:
  1. Aturan otomatis (ads.tt_campaign_rules), jam WIB:
       - disable: matikan campaign GMV Max yang aktif (semua / yang namanya berisi tanggal sebelum hari ini / berisi teks)
       - create : buat campaign Product GMV Max baru (nama boleh pakai {ddmm} {dd} {mm} {yy} {yyyy})
     Satu aturan jalan sekali per hari, dalam jendela 90 menit setelah jamnya. Aturan "matikan" selalu
     didahulukan dari "buat" pada menit yang sama (satu produk hanya boleh di satu campaign aktif).
  2. Tiap 15 menit: akun iklan per brand, katalog produk toko, estimasi saldo.

Token TikTok dibaca dari .env.ads / file token OpenClaw lewat common.py grokbot — tidak pernah dicetak.
Database: ADS_DB_URL di .env.supabase (role ads_writer).

Perintah manual:
  python3 campaign_rules.py              # mode cron (aturan jatuh tempo + sync tiap 15 menit)
  python3 campaign_rules.py sync         # paksa sync akun + produk + saldo sekarang
  python3 campaign_rules.py cek          # tampilkan aturan & apa yang akan dilakukan sekarang (tanpa eksekusi)
  python3 campaign_rules.py jalankan ID  # jalankan satu aturan sekarang (abaikan jam), hormati mode uji coba
"""
import datetime as dt
import fcntl
import hashlib
import json
import os
import re
import sys
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, 'vendor'))

import psycopg2  # noqa: E402
import psycopg2.extras  # noqa: E402
from common import ads_get, http, ADS, shop_call, scrub  # noqa: E402
import daily_report as R  # noqa: E402

WIB = dt.timezone(dt.timedelta(hours=7))
API = 'https://business-api.tiktok.com/open_api/v1.3'
WINDOW_MIN = 90          # aturan boleh jalan maks 90 menit setelah jamnya
SYNC_EVERY_MIN = 15


def now_wib():
    return dt.datetime.now(WIB)


def log(msg):
    print(f"{now_wib():%F %T} {scrub(str(msg))}", flush=True)


# ---------------------------------------------------------------- TikTok
def ads_post(path, body):
    headers = {'Access-Token': ADS['TIKTOK_ACCESS_TOKEN'], 'Content-Type': 'application/json'}
    st, r = http('POST', API + path, headers, json.dumps(body).encode())
    return st, (r if isinstance(r, dict) else {'code': None, 'message': str(r)[:300]})


def tt_ok(r):
    return isinstance(r, dict) and r.get('code') == 0


def tt_msg(r):
    if not isinstance(r, dict):
        return str(r)[:300]
    return f"{r.get('code')} {r.get('message') or ''}".strip()[:500]


def list_campaigns(advertiser_id):
    """Semua campaign Product GMV Max milik akun (semua halaman)."""
    out, page = [], 1
    while True:
        st, r = ads_get('/gmv_max/campaign/get/', {
            'advertiser_id': advertiser_id,
            'filtering': {'gmv_max_promotion_types': ['PRODUCT_GMV_MAX']},
            'page': page, 'page_size': 100,
        })
        if not tt_ok(r):
            raise RuntimeError(f"daftar campaign: {tt_msg(r)}")
        d = r.get('data') or {}
        out += d.get('list') or []
        if page >= (d.get('page_info') or {}).get('total_page', 1):
            return out
        page += 1


def set_campaign_status(advertiser_id, campaign_ids, status):
    """status ENABLE / DISABLE. Kembalikan (ok, pesan)."""
    st, r = ads_post('/campaign/status/update/', {
        'advertiser_id': advertiser_id, 'campaign_ids': list(campaign_ids), 'operation_status': status,
    })
    if tt_ok(r):
        return True, 'OK', r
    # cadangan: sebagian akun GMV Max hanya menerima perubahan lewat endpoint GMV Max
    msgs = [f"status/update: {tt_msg(r)}"]
    ok_all = True
    for cid in campaign_ids:
        st2, r2 = ads_post('/campaign/gmv_max/update/', {
            'advertiser_id': advertiser_id, 'campaign_id': cid, 'operation_status': status,
        })
        if not tt_ok(r2):
            ok_all = False
            msgs.append(f"gmv_max/update {cid}: {tt_msg(r2)}")
    return ok_all, ('OK (lewat gmv_max/update)' if ok_all else ' | '.join(msgs)), r


# ---------------------------------------------------------------- nama & tanggal
def render_name(tpl, d):
    return (tpl.replace('{ddmm}', d.strftime('%d%m')).replace('{dd}', d.strftime('%d'))
               .replace('{mm}', d.strftime('%m')).replace('{yyyy}', d.strftime('%Y'))
               .replace('{yy}', d.strftime('%y'))).strip()


DATE_RE = re.compile(r'(?<!\d)(\d{2})[\/\-\.]?(\d{2})(?!\d)')


def name_date(name, today):
    """Tanggal (DDMM / DD-MM / DD/MM) di nama campaign; None bila tidak ada."""
    for m in DATE_RE.finditer(name or ''):
        dd, mm = int(m.group(1)), int(m.group(2))
        if not (1 <= dd <= 31 and 1 <= mm <= 12):
            continue
        try:
            cand = dt.date(today.year, mm, dd)
        except ValueError:
            continue
        if cand > today + dt.timedelta(days=60):  # mis. "3112" dibaca 1 Jan → tahun lalu
            cand = cand.replace(year=today.year - 1)
        return cand
    return None


def request_id_for(*parts):
    """request_id idempoten (integer 64-bit sebagai string) — panggilan ulang yang sama dalam 10 detik dihitung sekali."""
    h = hashlib.sha256('|'.join(map(str, parts)).encode()).hexdigest()
    return str(int(h[:15], 16))


# ---------------------------------------------------------------- isi permintaan create (sama dengan web)
def build_create_body(acc, cfg, name, req_id):
    body = {
        'request_id': req_id,
        'advertiser_id': acc['advertiser_id'],
        'store_id': acc['store_id'],
        'store_authorized_bc_id': acc['store_authorized_bc_id'],
        'shopping_ads_type': 'PRODUCT',
        'product_specific_type': cfg.get('product_specific_type') or 'CUSTOMIZED_PRODUCTS',
        'optimization_goal': 'VALUE',
        'deep_bid_type': 'VO_MIN_ROAS',
        'roas_bid': float(cfg['roas_bid']),
        'budget': float(cfg['budget']),
        'schedule_type': 'SCHEDULE_FROM_NOW',
        'schedule_start_time': dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%d %H:%M:%S'),
        'product_video_specific_type': 'AUTO_SELECTION',
        'affiliate_posts_enabled': bool(cfg.get('affiliate_posts_enabled', True)),
        'accelerate_testing_for_new_videos': 'ON' if cfg.get('accelerate_testing_for_new_videos') else 'OFF',
        'campaign_name': name[:512],
    }
    if body['product_specific_type'] == 'CUSTOMIZED_PRODUCTS':
        body['item_group_ids'] = [str(x) for x in (cfg.get('item_group_ids') or [])]
    ids = [identity_item(acc, i) for i in cfg.get('identity_list') or []]
    if ids:
        body['identity_list'] = ids
    return body


def identity_item(acc, i):
    """persis seperti /gmv_max/identity/get/ — ID toko hanya kalau TikTok mencantumkannya, jangan ditebak"""
    item = {'identity_id': str(i['identity_id']), 'identity_type': i['identity_type']}
    if i.get('identity_authorized_bc_id'):
        item['identity_authorized_bc_id'] = str(i['identity_authorized_bc_id'])
    if i.get('identity_authorized_shop_id'):
        item['identity_authorized_shop_id'] = str(i['identity_authorized_shop_id'])
    if i['identity_type'] == 'TTS_TT':
        item['store_id'] = acc['store_id']
    return item


def is_identity_error(r):
    return isinstance(r, dict) and r.get('code') == 40002 and bool(
        re.search(r'tiktok account|identity', str(r.get('message') or ''), re.I))


def add_identities(acc, campaign_id, ids):
    """Tambah akun TikTok ke campaign; akun yang ditolak TikTok dilewati (daftar dibelah dua sampai ketemu)."""
    used, skipped, state = [], [], {'fatal': None, 'calls': 0}

    def attempt(group):
        if not group:
            return
        if state['fatal'] or state['calls'] >= 40:
            skipped.extend((i, state['fatal'] or 'batas percobaan') for i in group)
            return
        state['calls'] += 1
        st, r = ads_post('/campaign/gmv_max/update/', {
            'advertiser_id': acc['advertiser_id'], 'campaign_id': campaign_id,
            'identity_list': [identity_item(acc, i) for i in used + group]})
        if tt_ok(r):
            used.extend(group)
        elif not is_identity_error(r):
            state['fatal'] = tt_msg(r)
            skipped.extend((i, state['fatal']) for i in group)
        elif len(group) == 1:
            skipped.append((group[0], tt_msg(r)))
        else:
            mid = (len(group) + 1) // 2
            attempt(group[:mid])
            attempt(group[mid:])

    mid = (len(ids) + 1) // 2
    attempt(ids[:mid])
    attempt(ids[mid:])
    return used, skipped, state


# ---------------------------------------------------------------- database
def db_connect():
    e = {}
    for line in open(os.path.join(HERE, '.env.supabase')):
        if '=' in line and not line.startswith('#'):
            k, v = line.strip().split('=', 1)
            e[k] = v
    c = psycopg2.connect(e['ADS_DB_URL'], connect_timeout=15, application_name='freca-campaign-rules')
    c.autocommit = True
    return c


def q(conn, sql, *params):
    with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
        cur.execute(sql, params)
        return cur.fetchall() if cur.description else []


def write_log(conn, rule, acc, action, ok, message, detail=None, campaign_id=None, campaign_name=None,
              code=None, dry=False):
    q(conn, """insert into ads.tt_campaign_log (source, rule_id, brand, advertiser_id, campaign_id, campaign_name,
                 action, dry_run, ok, tiktok_code, message, detail)
               values ('aturan', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
      rule['id'] if rule else None, (rule or {}).get('brand') or (acc or {}).get('brand'),
      (acc or {}).get('advertiser_id'), campaign_id, campaign_name, action, dry, ok,
      None if code is None else str(code), scrub(str(message))[:1000],
      psycopg2.extras.Json(detail) if detail is not None else None)


def gmv_account(conn, brand):
    rows = q(conn, """select * from ads.tt_brand_accounts where brand = %s and is_gmv_max
                      order by updated_at desc limit 1""", brand)
    return rows[0] if rows else None


# ---------------------------------------------------------------- aturan
def run_disable(conn, rule, acc, today):
    cfg = rule['config'] or {}
    match = cfg.get('match') or 'old_date'
    text = (cfg.get('contains') or '').strip().lower()
    camps = [c for c in list_campaigns(acc['advertiser_id']) if c.get('operation_status') == 'ENABLE']
    target = []
    for c in camps:
        nm = c.get('campaign_name') or ''
        if match == 'all':
            target.append(c)
        elif match == 'contains' and text and text in nm.lower():
            target.append(c)
        elif match == 'old_date':
            d = name_date(nm, today)
            if d is not None and d < today:
                target.append(c)
    if not target:
        return True, f"tidak ada campaign aktif yang cocok ({len(camps)} aktif)"
    names = ', '.join(c.get('campaign_name') or c['campaign_id'] for c in target)
    if rule['dry_run']:
        for c in target:
            write_log(conn, rule, acc, 'disable', True, 'UJI COBA — akan dimatikan', campaign_id=c['campaign_id'],
                      campaign_name=c.get('campaign_name'), dry=True)
        return True, f"uji coba: akan matikan {len(target)} → {names}"
    ok, msg, r = set_campaign_status(acc['advertiser_id'], [c['campaign_id'] for c in target], 'DISABLE')
    for c in target:
        write_log(conn, rule, acc, 'disable', ok, msg, campaign_id=c['campaign_id'], campaign_name=c.get('campaign_name'),
                  code=(r or {}).get('code'))
    return ok, (f"dimatikan {len(target)}: {names}" if ok else f"GAGAL matikan: {msg}")


def run_create(conn, rule, acc, today):
    cfg = rule['config'] or {}
    name = render_name(cfg.get('campaign_name') or rule['name'], today)
    body = build_create_body(acc, cfg, name, request_id_for(rule['id'], today.isoformat()))
    if rule['dry_run']:
        write_log(conn, rule, acc, 'create', True, 'UJI COBA — tidak dikirim ke TikTok', campaign_name=name,
                  detail=body, dry=True)
        return True, f"uji coba: akan buat \"{name}\" budget {body['budget']:,.0f} ROI {body['roas_bid']}"
    st, r = ads_post('/campaign/gmv_max/create/', body)
    extra = ''
    detail = body
    ids = cfg.get('identity_list') or []
    if is_identity_error(r) and ids:
        # ada akun TikTok yang ditolak → buat tanpa akun, lalu tambahkan akun satu per satu (yang ditolak dilewati)
        first = tt_msg(r)
        bare = dict(body)
        bare.pop('identity_list', None)
        bare['request_id'] = request_id_for(rule['id'], today.isoformat(), 'tanpa-akun')
        st, r = ads_post('/campaign/gmv_max/create/', bare)
        if tt_ok(r) and (r.get('data') or {}).get('campaign_id'):
            used, skipped, state = add_identities(acc, str(r['data']['campaign_id']), ids)
            nm = lambda i: i.get('display_name') or i['identity_id']  # noqa: E731
            detail = dict(body, akun_dipakai=[nm(i) for i in used], percobaan=state['calls'], error_awal=first,
                          akun_dilewati=[f"{nm(i)}: {why}" for i, why in skipped])
            extra = f" — akun TikTok {len(used)}/{len(ids)}"
            if skipped:
                extra += '; dilewati: ' + ', '.join(nm(i) for i, _ in skipped)
            if state['fatal']:
                extra += f" (akun tidak bisa ditambahkan: {state['fatal']})"
    ok = tt_ok(r)
    cid = ((r.get('data') or {}).get('campaign_id') if ok else None)
    write_log(conn, rule, acc, 'create', ok, ('OK' + extra) if ok else tt_msg(r), campaign_id=cid, campaign_name=name,
              detail=detail, code=r.get('code'))
    return ok, (f"dibuat \"{name}\" ({cid}){extra}" if ok else f"GAGAL buat \"{name}\": {tt_msg(r)}")


def execute_rule(conn, rule, today):
    acc = gmv_account(conn, rule['brand'])
    if not acc or not acc.get('store_id') or not acc.get('store_authorized_bc_id'):
        ok, msg = False, f"akun GMV Max brand {rule['brand']} belum dikenali (tunggu sync akun / cek /gmv_max/store/list/)"
        write_log(conn, rule, acc, rule['kind'], False, msg)
    else:
        try:
            ok, msg = (run_disable if rule['kind'] == 'disable' else run_create)(conn, rule, acc, today)
        except Exception as e:  # noqa: BLE001
            ok, msg = False, f"error: {e}"
            write_log(conn, rule, acc, rule['kind'], False, msg)
    q(conn, """update ads.tt_campaign_rules set last_run_date = %s, last_run_at = now(), last_ok = %s, last_message = %s
               where id = %s""", today, ok, scrub(msg)[:1000], rule['id'])
    log(f"aturan [{rule['brand']}] {rule['name']}: {'OK' if ok else 'GAGAL'} — {msg}")
    return ok


def due_rules(conn, now):
    today = now.date()
    rules = q(conn, "select * from ads.tt_campaign_rules where enabled order by run_time, (kind = 'create'), name")
    due, missed = [], []
    for r in rules:
        if r['last_run_date'] == today:
            continue
        if r['days'] and now.isoweekday() not in r['days']:
            continue
        start = dt.datetime.combine(today, r['run_time'], WIB)
        if now < start:
            continue
        (due if now - start <= dt.timedelta(minutes=WINDOW_MIN) else missed).append(r)
    return due, missed


def run_rules(conn):
    now = now_wib()
    due, missed = due_rules(conn, now)
    for r in missed:
        msg = f"terlewat (server tidak jalan sampai > {WINDOW_MIN} menit setelah {r['run_time']:%H:%M})"
        write_log(conn, r, None, 'rule-skip', False, msg)
        q(conn, "update ads.tt_campaign_rules set last_run_date=%s, last_run_at=now(), last_ok=false, last_message=%s where id=%s",
          now.date(), msg, r['id'])
        log(f"aturan [{r['brand']}] {r['name']}: {msg}")
    ok = True
    for r in due:   # urutan: jam, lalu disable sebelum create
        ok = execute_rule(conn, r, now.date()) and ok
    return ok, len(due)


# ---------------------------------------------------------------- sync akun, produk, saldo
def sync_accounts(conn):
    n = 0
    for B in R.BRANDS:
        store = str(B.get('store') or '')
        advs = [str(a) for a in (B.get('ads') or [])]
        names = {}
        st, r = ads_get('/advertiser/info/', {'advertiser_ids': advs, 'fields': ['advertiser_id', 'name']})
        if tt_ok(r):
            for a in ((r.get('data') or {}).get('list') or []):
                names[str(a['advertiser_id'])] = a.get('name')
        excl, bc, store_name = None, None, None
        for a in advs:
            st, r = ads_get('/gmv_max/store/list/', {'advertiser_id': a})
            if not tt_ok(r):
                continue
            for s in ((r.get('data') or {}).get('store_list') or []):
                if str(s.get('store_id')) == store:
                    bc = bc or s.get('store_authorized_bc_id')
                    store_name = store_name or s.get('store_name')
                    ex = (s.get('exclusive_authorized_advertiser_info') or {}).get('advertiser_id')
                    excl = excl or (str(ex) if ex else None)
        for a in advs:
            q(conn, """insert into ads.tt_brand_accounts as t (advertiser_id, brand, advertiser_name, store_id, store_name,
                         store_authorized_bc_id, is_gmv_max, updated_at)
                       values (%s,%s,%s,%s,%s,%s,%s,now())
                       on conflict (advertiser_id) do update set brand=excluded.brand,
                         advertiser_name=coalesce(excluded.advertiser_name, t.advertiser_name), store_id=excluded.store_id,
                         store_name=coalesce(excluded.store_name, t.store_name),
                         store_authorized_bc_id=coalesce(excluded.store_authorized_bc_id, t.store_authorized_bc_id),
                         is_gmv_max=excluded.is_gmv_max, updated_at=now()""",
              a, B['brand'], names.get(a), store, store_name, bc, a == excl)
            n += 1
        # akun GMV Max eksklusif yang tidak ada di config grokbot (mis. akun baru) ikut dicatat
        if excl and excl not in advs:
            q(conn, """insert into ads.tt_brand_accounts (advertiser_id, brand, store_id, store_name, store_authorized_bc_id, is_gmv_max)
                       values (%s,%s,%s,%s,%s,true)
                       on conflict (advertiser_id) do update set brand=excluded.brand, store_id=excluded.store_id,
                         store_authorized_bc_id=excluded.store_authorized_bc_id, is_gmv_max=true, updated_at=now()""",
              excl, B['brand'], store, store_name, bc)
            q(conn, "update ads.tt_brand_accounts set is_gmv_max=false where brand=%s and advertiser_id<>%s", B['brand'], excl)
    return n


def _has_group_col(conn):
    return bool(q(conn, """select 1 from information_schema.columns where table_schema='ads' and table_name='tt_products'
                           and column_name='product_group'"""))


def _first_image(p):
    for key in ('main_images', 'images'):
        for img in p.get(key) or []:
            for k in ('urls', 'thumb_urls'):
                if img.get(k):
                    return img[k][0]
            if img.get('url'):
                return img['url']
    return None


NAME_PER_SYNC = 40  # nama produk dashboard untuk produk di luar 'groups', bertahap
IMG_PER_SYNC = 40   # gambar produk diambil bertahap (detail produk 1 panggilan per produk)


def _image_stale(url):
    """kosong, atau URL bertanda tangan (x-expires=…) yang habis dalam < 1 hari"""
    if not url:
        return True
    m = re.search(r'[?&]x-expires=(\d{9,11})', url)
    return bool(m) and int(m.group(1)) < time.time() + 86400


def sync_products(conn):
    tot = 0
    has_group = _has_group_col(conn)
    for B in R.BRANDS:
        pre = B['prefix']
        group_of = {}
        for g in B.get('groups') or []:
            name, ids = g[0], g[1]
            for i in ids:
                group_of[str(i)] = name
        seen, token = [], None
        for _ in range(30):
            params = {'page_size': 100}
            if token:
                params['page_token'] = token
            st, r = shop_call(pre, 'POST', '/product/202309/products/search', params, {'status': 'ACTIVATE'})
            if not isinstance(r, dict) or r.get('code') != 0:
                log(f"produk {B['brand']}: {tt_msg(r)}")
                break
            d = r.get('data') or {}
            for p in d.get('products') or []:
                price = None
                for sk in p.get('skus') or []:
                    pr = (sk.get('price') or {}).get('sale_price') or (sk.get('price') or {}).get('tax_exclusive_price')
                    if pr:
                        price = pr if price is None else min(price, pr, key=lambda x: float(x))
                pid = str(p['id'])
                q(conn, """insert into ads.tt_products as t (brand, item_group_id, title, status, image_url, price, updated_at)
                           values (%s,%s,%s,%s,%s,%s,now())
                           on conflict (brand, item_group_id) do update set title=excluded.title, status=excluded.status,
                             image_url=coalesce(excluded.image_url, t.image_url), price=excluded.price, updated_at=now()""",
                  B['brand'], pid, p.get('title'), p.get('status'), _first_image(p), price)
                seen.append(pid)
            token = d.get('next_page_token')
            if not token:
                break
        if seen:
            q(conn, "update ads.tt_products set status='TIDAK AKTIF' where brand=%s and not (item_group_id = any(%s))",
              B['brand'], seen)
        if has_group:
            for pid, name in group_of.items():
                q(conn, "update ads.tt_products set product_group=%s where brand=%s and item_group_id=%s and product_group is distinct from %s",
                  name, B['brand'], pid, name)
            # produk di luar 'groups': nama dashboard = R.name_of(prefix, id), sama seperti sync_dashboard
            sisa = [x['item_group_id'] for x in q(conn, """select item_group_id from ads.tt_products where brand=%s
                                                           and product_group is null""", B['brand'])
                    if x['item_group_id'] not in group_of]
            t0 = time.time()
            for pid in sisa[:NAME_PER_SYNC]:
                if time.time() - t0 > 60:
                    break
                try:
                    name = R.name_of(pre, pid)
                except Exception as e:
                    log(f"nama produk {B['brand']} {pid}: {scrub(str(e))[:120]}")
                    continue
                if name and str(name) != pid:
                    q(conn, "update ads.tt_products set product_group=%s where brand=%s and item_group_id=%s",
                      str(name), B['brand'], pid)
        # gambar: ambil dari detail produk untuk yang belum punya
        need = [x for x in q(conn, """select item_group_id, image_url from ads.tt_products where brand=%s
                                      and status <> 'TIDAK AKTIF'""", B['brand']) if _image_stale(x['image_url'])]
        for row in need[:IMG_PER_SYNC]:
            st, r = shop_call(pre, 'GET', f"/product/202309/products/{row['item_group_id']}", {})
            if isinstance(r, dict) and r.get('code') == 0:
                img = _first_image(r.get('data') or {})
                if img:
                    q(conn, "update ads.tt_products set image_url=%s where brand=%s and item_group_id=%s",
                      img, B['brand'], row['item_group_id'])
        tot += len(seen)
    return tot


def hourly_cost(advertiser_id, store_id, start_date, end_date):
    """{datetime_jam_WIB: cost} dari laporan GMV Max per jam."""
    out = {}
    d = start_date
    while d <= end_date:
        st, r = ads_get('/gmv_max/report/get/', {
            'advertiser_id': advertiser_id, 'store_ids': [store_id],
            'start_date': d.isoformat(), 'end_date': d.isoformat(),
            'dimensions': ['advertiser_id', 'stat_time_hour'], 'metrics': ['cost'], 'page_size': 48,
        })
        if not tt_ok(r):
            raise RuntimeError(f"laporan spend {d}: {tt_msg(r)}")
        for x in (r.get('data') or {}).get('list') or []:
            h = dt.datetime.strptime(x['dimensions']['stat_time_hour'], '%Y-%m-%d %H:%M:%S').replace(tzinfo=WIB)
            out[h] = out.get(h, 0.0) + float(x['metrics'].get('cost') or 0)
        d += dt.timedelta(days=1)
    return out


def sync_saldo(conn):
    rows = q(conn, """select i.advertiser_id, i.remaining_input, i.input_at, a.store_id
                      from ads.tt_saldo_input i join ads.tt_brand_accounts a using (advertiser_id)""")
    now = now_wib()
    for s in rows:
        inp = s['input_at'].astimezone(WIB)
        try:
            if (now - inp).days > 31:
                raise RuntimeError('angka saldo diinput > 31 hari lalu — perbarui dari Ads Manager')
            start = min(inp.date(), (now - dt.timedelta(hours=24)).date())
            costs = hourly_cost(s['advertiser_id'], s['store_id'], start, now.date())
            since = 0.0
            for h, c in costs.items():
                if h >= inp:
                    since += c
                elif h + dt.timedelta(hours=1) > inp:      # jam saat input: proporsional sisa menit
                    since += c * (1 - (inp - h).total_seconds() / 3600)
            last24 = sum(c for h, c in costs.items() if h >= now - dt.timedelta(hours=24))
            today = sum(c for h, c in costs.items() if h.date() == now.date())
            rem = float(s['remaining_input']) - since
            note = None
        except Exception as e:  # noqa: BLE001
            since, rem, last24, today, note = None, None, None, None, str(e)[:300]
        q(conn, """insert into ads.tt_saldo_estimate as e (advertiser_id, spend_since, remaining_est, spend_24h, spend_today, computed_at, note)
                   values (%s, coalesce(%s,0), %s, %s, %s, now(), %s)
                   on conflict (advertiser_id) do update set
                     spend_since = coalesce(%s, e.spend_since), remaining_est = coalesce(excluded.remaining_est, e.remaining_est),
                     spend_24h = coalesce(excluded.spend_24h, e.spend_24h), spend_today = coalesce(excluded.spend_today, e.spend_today),
                     computed_at = case when %s::text is not null then e.computed_at else now() end, note = excluded.note""",
          s['advertiser_id'], since, rem, last24, today, note, since, note)
    return len(rows)


def run_sync(conn):
    parts, ok = [], True
    for label, fn in (('akun', sync_accounts), ('produk', sync_products), ('saldo', sync_saldo)):
        try:
            parts.append(f"{label} {fn(conn)}")
        except Exception as e:  # noqa: BLE001
            ok = False
            parts.append(f"{label} GAGAL: {e}")
            log(f"sync {label} gagal: {e}")
    log('sync: ' + ' | '.join(parts))
    return ok, ' | '.join(parts)


# ---------------------------------------------------------------- main
def set_status(conn, ok, note):
    q(conn, """insert into ads.tt_executor_status (id, last_run_at, last_ok, note) values (1, now(), %s, %s)
               on conflict (id) do update set last_run_at = now(), last_ok = excluded.last_ok,
                 note = coalesce(excluded.note, ads.tt_executor_status.note)""", ok, note)


def cmd_cek(conn):
    now = now_wib()
    due, missed = due_rules(conn, now)
    print(f"Sekarang {now:%F %H:%M} WIB")
    for r in q(conn, "select * from ads.tt_campaign_rules order by brand, run_time"):
        print(f"- [{r['brand']}] {r['run_time']:%H:%M} {r['kind']:7} {'AKTIF' if r['enabled'] else 'mati '} "
              f"{'UJI-COBA ' if r['dry_run'] else ''}{r['name']} | terakhir {r['last_run_date']} {r['last_message'] or ''}")
    print("Jatuh tempo sekarang:", [r['name'] for r in due] or '-', "| terlewat:", [r['name'] for r in missed] or '-')
    for a in q(conn, "select brand, advertiser_id, advertiser_name, is_gmv_max, store_id from ads.tt_brand_accounts order by brand"):
        print(f"  akun {a['brand']}: {a['advertiser_name']} {a['advertiser_id']} {'(GMV Max)' if a['is_gmv_max'] else ''}")


def main(argv):
    os.makedirs(os.path.join(HERE, 'output'), exist_ok=True)
    lk = open(os.path.join(HERE, 'output', 'campaign_rules.lock'), 'w')
    try:
        fcntl.flock(lk, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return 0  # run sebelumnya masih jalan
    conn = db_connect()
    try:
        cmd = argv[1] if len(argv) > 1 else 'cron'
        if cmd == 'cek':
            cmd_cek(conn)
            return 0
        if cmd == 'sync':
            ok, note = run_sync(conn)
            set_status(conn, ok, note)
            return 0 if ok else 1
        if cmd == 'jalankan':
            rows = q(conn, "select * from ads.tt_campaign_rules where id::text = %s", argv[2])
            if not rows:
                print('aturan tidak ditemukan')
                return 1
            return 0 if execute_rule(conn, rows[0], now_wib().date()) else 1
        # mode cron
        ok, n = run_rules(conn)
        note = None
        m = now_wib().minute
        if m % SYNC_EVERY_MIN == 0 or (m % 5 == 0 and not q(conn, "select 1 from ads.tt_brand_accounts limit 1")):
            sok, note = run_sync(conn)
            ok = ok and sok
        set_status(conn, ok, note)
        return 0 if ok else 1
    except Exception:
        log('ERROR ' + traceback.format_exc()[-1500:])
        try:
            set_status(conn, False, 'error: lihat output/campaign_rules.log')
        except Exception:  # noqa: BLE001
            pass
        return 1
    finally:
        conn.close()


if __name__ == '__main__':
    sys.exit(main(sys.argv))
