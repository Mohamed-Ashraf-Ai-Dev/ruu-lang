import sys, time
from playwright.sync_api import sync_playwright
def L(p,w): return p.firefox.launch() if w=='firefox' else p.chromium.launch(executable_path='/usr/bin/google-chrome')
res=[]
def chk(w,name,ok,info=''): print(w,'PASS' if ok else 'FAIL',name,info)
with sync_playwright() as p:
  for w in sys.argv[1:]:
    b=L(p,w)
    pg=b.new_page(viewport={'width':390,'height':844}); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)[:100]))
    pg.goto('file:///tmp/bld/ui_demo/program.html'); time.sleep(1)
    pg.get_by_text('Tap me').click(); time.sleep(.3); chk(w,'ui_demo tap',' 1' in pg.inner_text('body').split('Taps:')[1][:4], pg.inner_text('body').split('Taps:')[1][:4].strip())
    pg.goto('file:///tmp/bld/reactive_store/program.html'); time.sleep(1)
    for _ in range(3): pg.get_by_text('Increment').click()
    time.sleep(.3); t=pg.inner_text('body'); chk(w,'reactive_store 3 clicks','Counter: 3' in t or 'Total: 3' in t, t.split('\n')[4:6].__str__())
    pg.goto('http://127.0.0.1:8115/'); time.sleep(1.2)
    pg.get_by_text('Draw',exact=True).first.click(); time.sleep(.6)
    chk(w,'site route click -> /draw', pg.url.endswith('/draw') and 'Drawing in Ruu' in pg.inner_text('body'), pg.url)
    pg.go_back(); time.sleep(.6); chk(w,'site back button -> /', pg.url.endswith(':8115/') and 'A website in Ruu' in pg.inner_text('body'), pg.url)
    pg.goto('http://127.0.0.1:8117/'); time.sleep(1.5)
    pg.get_by_text('Add to cart').first.click(); time.sleep(.5); chk(w,'shop add to cart','Cart 1' in pg.inner_text('body'), pg.inner_text('body')[:60].replace('\n',' '))
    pg.goto('http://127.0.0.1:8116/'); time.sleep(1.2)
    chk(w,'notes page lists API note','First note' in pg.inner_text('body'))
    chk(w,'no page errors',not errs,str(errs[:2])); b.close()
