#!/usr/bin/env bash
# Full local end-to-end run: fake Anthropic API + dev server + headless browser.
# Usage: PYTHON=/path/to/venv/bin/python tests/e2e/run.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$HERE/../.."
PY="${PYTHON:-python3}"; OUT="${OUT:-$(mktemp -d)}"
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
node "$ROOT/tests/outlook.test.cjs"
node "$ROOT/tests/pages.test.cjs"
"$PY" "$HERE/make_pdf.py" "$OUT/scan.pdf"
rm -f "$OUT/credit_flag" "$OUT/api_requests.jsonl"
"$PY" "$HERE/fake_anthropic.py" 8788 "$OUT/api_requests.jsonl" "$OUT/credit_flag" & FAKE=$!
APP_PASSWORD=secret ANTHROPIC_API_KEY=test-key ANTHROPIC_BASE_URL=http://127.0.0.1:8788 PORT=3111 \
  "$PY" "$ROOT/dev.py" > "$OUT/dev.log" 2>&1 & DEV=$!
trap 'kill $FAKE $DEV 2>/dev/null || true' EXIT
for _ in $(seq 1 40); do curl -sf http://127.0.0.1:3111/api/auth >/dev/null && break; sleep 0.25; done
PDF="$OUT/scan.pdf" OUT="$OUT" node "$HERE/ui.test.cjs"
"$PY" "$HERE/check_xlsx.py" "$OUT/export.xlsx" ${REFERENCE_XLSX:-}
echo "--- fake API saw $(wc -l < "$OUT/api_requests.jsonl") calls; artifacts in $OUT"
