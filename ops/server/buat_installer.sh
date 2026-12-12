#!/bin/bash
# Buat pasang_campaign_rules.sh (template + campaign_rules.py dalam base64) — hasil ke $1 (default: ./pasang_campaign_rules.sh)
D=$(cd "$(dirname "$0")" && pwd); OUT=${1:-pasang_campaign_rules.sh}
B64=$(base64 -w0 "$D/campaign_rules.py")
python3 -c "import sys; t=open(sys.argv[1]).read(); open(sys.argv[2],'w').write(t.replace('__PY_B64__', sys.argv[3]))" "$D/pasang_campaign_rules.template.sh" "$OUT" "$B64"
bash -n "$OUT" && echo "dibuat: $OUT"
