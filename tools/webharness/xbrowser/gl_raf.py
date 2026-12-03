import time
from playwright.sync_api import sync_playwright
RAF = """()=>new Promise(r=>{let n=0,t0=performance.now();const f=()=>{n++;if(performance.now()-t0<4000)requestAnimationFrame(f);else r([n,performance.now()-t0])};requestAnimationFrame(f)})"""
INIT="""window.__d=0;for(const C of [WebGLRenderingContext,WebGL2RenderingContext]){for(const m of ['drawElements','drawArrays']){const o=C.prototype[m];C.prototype[m]=function(...a){window.__d++;return o.apply(this,a)}}}"""
args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-frame-rate-limit','--disable-gpu-vsync']
with sync_playwright() as p:
  b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=args)
  for be in ['js','wasm']:
    pg=b.new_page(viewport={'width':700,'height':900}); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)[:100]))
    pg.add_init_script(INIT); pg.goto(f'file:///tmp/bld/cubeanim_{be}/program.html'); time.sleep(.5)
    if pg.query_selector('#run'):
        try: pg.click('#run',timeout=4000)
        except Exception as e: print(be,'click timeout/blocked')
    time.sleep(2)
    try:
        d0=pg.evaluate('window.__d'); n,ms=pg.evaluate(RAF); d1=pg.evaluate('window.__d'); print('  draw calls/s', round((d1-d0)/ms*1000), end=' '); print('raf-loop',be, f'{n/ms*1000:.1f} fps ({ms/n:.1f} ms/frame) over 4s uncapped', errs[:1])
    except Exception as e: print('raf-loop',be,'FAILED',str(e)[:100])
    pg.close()
  b.close()
