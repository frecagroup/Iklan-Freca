#!/bin/bash
# pasang_campaign_rules.sh — pasang / perbarui eksekutor aturan campaign TikTok di mesin OrbStack frecagroup (root).
# Jalankan dari MacBook:
#   ssh server '~/.orbstack/bin/orb -m frecagroup -u root bash -s' < ~/claude-server/pasang_campaign_rules.sh > ~/claude-server/hasil_pasang.txt 2>&1
# Yang dilakukan: (1) cek migration 0004 sudah jalan, (2) salin campaign_rules.py (backup versi lama),
# (3) sync akun + produk + saldo sekali, (4) tampilkan aturan, (5) pasang cron tiap menit (backup crontab dulu).
# Tidak membuat / mengubah campaign. Token tidak dicetak.
set -u
G=/root/grokbot-freca; TS=$(date +%Y%m%d-%H%M%S)
cd $G || { echo "GAGAL: $G tidak ada"; exit 1; }
export HTTPS_PROXY=http://127.0.0.1:8888 https_proxy=http://127.0.0.1:8888 NO_PROXY=localhost,127.0.0.1,::1,.local,.internal,business-api.tiktok.com no_proxy=localhost,127.0.0.1,::1,.local,.internal,business-api.tiktok.com

echo "=== 1. cek database (migration 0004) ==="
/usr/bin/python3 - <<'PY' || { echo "GAGAL: tabel campaign belum ada — minta Hermes jalankan Update v1.5 (migrate) dulu"; exit 1; }
import sys; sys.path.insert(0,'/root/grokbot-freca/vendor'); import psycopg2
E={}
for l in open('/root/grokbot-freca/.env.supabase'):
    if '=' in l and not l.startswith('#'): k,v=l.strip().split('=',1); E[k]=v
c=psycopg2.connect(E['ADS_DB_URL'],connect_timeout=15); cur=c.cursor()
cur.execute("select to_regclass('ads.tt_campaign_rules') is not null and has_table_privilege(current_user,'ads.tt_campaign_log','insert')")
ok=cur.fetchone()[0]; print('tabel & hak akses:', 'OK' if ok else 'BELUM'); sys.exit(0 if ok else 1)
PY

echo; echo "=== 2. salin campaign_rules.py ==="
[ -f campaign_rules.py ] && cp -p campaign_rules.py campaign_rules.py.bak-$TS && echo "backup: campaign_rules.py.bak-$TS"
echo '__PY_B64__' | base64 -d > campaign_rules.py.new && /usr/bin/python3 -m py_compile campaign_rules.py.new && mv campaign_rules.py.new campaign_rules.py && chmod 700 campaign_rules.py && echo "terpasang: $(sha256sum campaign_rules.py | cut -c1-12)"
mkdir -p output

echo; echo "=== 3. sync akun + produk + saldo ==="
timeout 300 /usr/bin/python3 campaign_rules.py sync </dev/null 2>&1 | tail -15

echo; echo "=== 4. aturan & akun ==="
/usr/bin/python3 campaign_rules.py cek </dev/null 2>&1 | tail -25

echo; echo "=== 5. cron tiap menit ==="
LINE='* * * * * cd /root/grokbot-freca && /usr/bin/python3 campaign_rules.py >> output/campaign_rules.log 2>&1'
crontab -l > /root/crontab.bak-$TS && echo "backup crontab: /root/crontab.bak-$TS"
if crontab -l | grep -qF 'campaign_rules.py'; then echo "cron sudah ada"; else (crontab -l; echo "$LINE") | crontab - && echo "cron ditambahkan"; fi
crontab -l | grep -E 'sync_dashboard|salin_token|campaign_rules'
echo; echo SELESAI
