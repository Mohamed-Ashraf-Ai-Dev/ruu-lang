# Cross-browser and benchmark scripts (Playwright, Python)
Setup (outside the repo, nothing is added to it):
  python3 -m venv /tmp/pw && /tmp/pw/bin/pip install playwright
  PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb /tmp/pw/bin/playwright install firefox
Firefox 159 runs headless here. WebKit downloads but will not start: the host lacks libgtk-4, libevent-2.1, libgstcodecparsers and libavif (needs root apt). Firefox headless has no WebGL here, so gl pages show Ruu's "cannot create a WebGL context" message.
Scripts expect builds in /tmp/bld/<name>/program.html (ruu build <ex> --backend=js --target=html --out=/tmp/bld/<name>) and tests/web/server.mjs on ports 8110.. in this order: ui_demo scene triangle cube3d sprites2d site notes shop reactive_store.
  xb.py firefox|chrome   load every page, report page errors and canvas pixel stats
  xi.py chrome firefox   click/route/back/cart checks
  bench.py chrome firefox  canvas frame ms, fib(32) ms (js vs wasm), load time. Needs /tmp/bld/bench_js and bench_wasm (examples/bench/canvas_bench.ruu).
