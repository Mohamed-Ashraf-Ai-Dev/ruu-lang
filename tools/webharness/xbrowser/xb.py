import sys, json, time
from playwright.sync_api import sync_playwright
pages = [('ui_demo','/'),('scene','/'),('triangle','/'),('cube3d','/'),('sprites2d','/'),('site','/'),('site','/draw'),('site','/about'),('site','/zzz'),('notes','/'),('shop','/'),('reactive_store','/')]
ports = {n:8110+i for i,n in enumerate(dict.fromkeys(p[0] for p in pages))}
JS = """() => { let best=null, lit=0, n=0; for (const c of document.querySelectorAll('canvas')) { n++; let l=0; try{ const x=c.getContext('2d'); if(x){const d=x.getImageData(0,0,c.width,c.height).data; const seen=new Set(); for(let i=0;i<d.length;i+=4){ if(d[i+3]) {l++; if(seen.size<50) seen.add(d[i]<<16|d[i+1]<<8|d[i+2]);}} best=Math.max(best||0,seen.size);} else best=-1 }catch(e){} lit=Math.max(lit,l);} return {canvases:n, lit, colors:best, text:document.body.innerText.slice(0,60).replace(/\\n/g,' | ')}; }"""
def run(name, launch):
    with sync_playwright() as p:
        b = launch(p); res=[]
        for n,path in pages:
            pg = b.new_page(viewport={'width':390,'height':844})
            errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)[:150]))
            pg.on('console', lambda m: errs.append('console.'+m.type+': '+m.text[:120]) if m.type=='error' else None)
            try:
                pg.goto(f'http://127.0.0.1:{ports[n]}{path}', wait_until='load'); time.sleep(1.5)
                r = pg.evaluate(JS)
                pg.screenshot(path=f'/tmp/bld/{name}-{n}{path.replace("/","_")}.png')
            except Exception as e: r={'EXC':str(e)[:150]}
            r['errors']=errs[:3]; print(name, n, path, json.dumps(r)); pg.close()
        b.close()
which = sys.argv[1]
if which=='firefox': run('firefox', lambda p: p.firefox.launch(firefox_user_prefs={'webgl.force-enabled':True,'webgl.disabled':False,'webgl.enable-webgl2':True,'layers.acceleration.force-enabled':True,'gfx.webrender.software':True}))
else: run('chrome', lambda p: p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']))
