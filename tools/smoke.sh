#!/bin/bash
# TETRA NOVA smoke suite: syntax → unit tests → demo-AI statistical gate →
# headless audio schedule → headless render sanity. CHROME env overrides the
# browser binary (CI uses the setup-chrome path).
set -e
cd "$(dirname "$0")/.."

echo "== syntax =="
for f in js/*.js; do node --check "$f"; done

echo "== unit tests =="
node test/core.test.js | tail -1

echo "== demo AI gate =="
node tools/demo_sim.js | tail -2

CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
if [ -x "$CHROME" ] || command -v "$CHROME" >/dev/null 2>&1; then
  # CI containers need --no-sandbox; --disable-dev-shm-usage avoids tiny /dev/shm
  CFLAGS="--headless=new --no-sandbox --disable-gpu-sandbox --disable-dev-shm-usage --enable-unsafe-swiftshader"

  echo "== headless audio =="
  T=$("$CHROME" $CFLAGS --dump-dom --virtual-time-budget=8000 \
    "file://$PWD/index.html?audiotest" 2>&1 | grep -o '<title>[^<]*</title>' || true)
  if [ "$T" != "<title>audiotest-ok</title>" ]; then
    echo "AUDIOTEST FAIL: got '$T'"
    "$CHROME" $CFLAGS --dump-dom --virtual-time-budget=8000 \
      "file://$PWD/index.html?audiotest" 2>&1 | tail -5
    exit 1
  fi
  echo "$T"

  echo "== headless render =="
  SHOT="${TMPDIR:-/tmp}/tn_shot_$$.png"   # portable (BSD/GNU mktemp differ)
  "$CHROME" $CFLAGS \
    --screenshot="$SHOT" --window-size=1280,800 --virtual-time-budget=3000 \
    "file://$PWD/index.html?shot=15000&show=1&seed=5" 2>/dev/null
  SZ=$(stat -f%z "$SHOT" 2>/dev/null || stat -c%s "$SHOT")
  # a black/failed frame compresses tiny; a real scene lands well over 50KB
  if [ "$SZ" -lt 50000 ]; then echo "SCREENSHOT SANITY FAIL ($SZ bytes)"; exit 1; fi
  echo "screenshot ${SZ} bytes ok"
else
  echo "(chrome not found — browser checks skipped)"
fi

echo "SMOKE OK"
