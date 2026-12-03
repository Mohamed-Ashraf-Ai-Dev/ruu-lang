import sys, time, json, os, statistics as st
from playwright.sync_api import sync_playwright
def launch(p, w):
    if w=='firefox': return p.firefox.launch()
    return p.chromium.launch(executable_path='/usr/bin/google-chrome')
def out(pg):
    return pg.evaluate("(document.getElementById('out')||document.body).innerText")
with sync_playwright() as p:
  for w in sys.argv[1:]:
    b = launch(p,w)
    for be in ['js','wasm']:
        f=f'file:///tmp/bld/bench_{be}/program.html'
        pg=b.new_page(); pg.goto(f)
        time.sleep(1)
        if pg.query_selector('#run') and 'BENCH' not in out(pg): pg.click('#run')
        for _ in range(120):
            if 'fib32' in out(pg): break
            time.sleep(0.5)
        print(w,be,[l for l in out(pg).split('\n') if 'BENCH' in l] or out(pg)[:300]); pg.close()
    # load times: median of 7 cold-ish loads (new context each)
    for n,path in [('ui_demo','/'),('shop','/'),('reactive_store','/'),('site','/')]:
        f=f'file:///tmp/bld/{n}/program.html'; ts=[]
        for _ in range(7):
            ctx=b.new_context(viewport={'width':390,'height':844}); pg=ctx.new_page(); pg.goto(f)
            pg.wait_for_function("document.body.innerText.length>45 && !document.body.innerText.includes('Loading')", timeout=15000)
            ts.append(pg.evaluate("performance.now()")); ctx.close()
        sz=os.path.getsize(f'/tmp/bld/{n}/program.html')
        print(w,'load',n,f'median_ms_to_first_ui={st.median(ts):.0f} min={min(ts):.0f} max={max(ts):.0f} html_bytes={sz}')
    # frame cadence of raf with the site poster idle vs animated page-side
    b.close()
