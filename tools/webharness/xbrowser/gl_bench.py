import time, statistics as st
from playwright.sync_api import sync_playwright
INIT = """(()=>{window.__t={};const go=()=>{const o=document.getElementById('out');if(!o){return setTimeout(go,2)};new MutationObserver(()=>{if(o.innerText.includes('end')&&!__t.e)__t.e=performance.now();}).observe(o,{childList:true,subtree:true,characterData:true});};go();})()"""
args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']
with sync_playwright() as p:
  b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=args)
  res={}
  for be in ['js','wasm']:
    for n in [1,121]:
      ts=[]
      for rep in range(4):
        pg=b.new_page(viewport={'width':700,'height':900}); pg.add_init_script(INIT); pg.goto(f'file:///tmp/bld/cb_{be}_{n}/program.html')
        time.sleep(.3)
        if pg.query_selector('#run') and 'end' not in pg.evaluate("document.getElementById('out').innerText"):
            try: pg.click('#run',timeout=3000)
            except Exception as e: pass
        for _ in range(300):
            t=pg.evaluate('window.__t')
            if t.get('e'): break
            time.sleep(.1)
        ts.append(t.get('e',-1)); out=pg.evaluate("document.getElementById('out').innerText").replace('\n',' | '); pg.close()
      res[(be,n)]=st.median(ts); print(be,n,[round(x) for x in ts],out[:60])
  for be in ['js','wasm']:
    print('RESULT',be, f"{(res[(be,121)]-res[(be,1)])/120:.1f} ms/frame (120 frames, median of 4, swiftshader software GL)")
  b.close()
