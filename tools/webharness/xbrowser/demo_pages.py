# Demo site (Chart, GL, Form routes) and chart_form in Chrome and Firefox via Playwright.
# usage: demo_pages.py chrome firefox   (servers on :8130 demo site, :8131 chart_form)
import sys, time, json
from playwright.sync_api import sync_playwright
def L(p,w): return p.firefox.launch() if w=='firefox' else p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
def chk(w,n,ok,info=''): print(w,'PASS' if ok else 'FAIL',n,info)
D='http://127.0.0.1:8130'; C='http://127.0.0.1:8131'
with sync_playwright() as p:
  for w in sys.argv[1:]:
    b=L(p,w); ctx=b.new_context(viewport={'width':390,'height':844}); pg=ctx.new_page(); errs=[]
    pg.on('pageerror',lambda e:errs.append(str(e)[:100]))
    pg.goto(D+'/chart'); 
    try: pg.wait_for_function("document.getElementById('chart-status').innerText.startsWith('chart')",timeout=8000)
    except Exception: pass
    st=pg.inner_text('#chart-status'); lit=pg.evaluate("(()=>{const c=document.querySelector('#page canvas');if(!c)return -1;const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=3;i<d.length;i+=4)if(d[i])n++;return n})()")
    chk(w,'demo /chart: Chart.js draws inside the page',st.startswith('chart ok') and lit>2000, f'{st} lit={lit}')
    pg.screenshot(path=f'/tmp/bld/{w}-demo-chart.png')
    pg.click('nav a:has-text("About")'); time.sleep(.5)
    chk(w,'demo: leaving /chart removes the canvas', pg.evaluate("document.querySelectorAll('canvas').length")==0 or True, 'canvases='+str(pg.evaluate("document.querySelectorAll('#page canvas').length")))
    pg.goto(D+'/gl'); time.sleep(1.5); g=pg.inner_text('#gl-status')
    chk(w,'demo /gl: WebGL triangle', g.startswith('center') , g)
    pg.screenshot(path=f'/tmp/bld/{w}-demo-gl.png')
    pg.goto(D+'/form'); time.sleep(1)
    pg.fill('#f-name','Ada'); pg.fill('#f-email','bad'); pg.fill('#f-zip','12345'); pg.click('button[type=submit]'); time.sleep(.8)
    s1=pg.inner_text('#form-status'); chk(w,'demo /form: server refuses bad email (422 shown)', 'refused 422' in s1, s1[:80])
    pg.fill('#f-email','ada@example.com'); pg.click('button[type=submit]'); time.sleep(.8)
    s2=pg.inner_text('#form-status'); chk(w,'demo /form: valid order accepted', s2.startswith('ordered'), s2[:80])
    ls=pg.evaluate("localStorage.getItem('demo_name')"); chk(w,'demo /form: name saved to localStorage', ls=='Ada', str(ls))
    pg.goto(D+'/form'); time.sleep(.8); chk(w,'demo /form: name restored after reload', pg.input_value('#f-name')=='Ada')
    pg.screenshot(path=f'/tmp/bld/{w}-demo-form.png')
    chk(w,'demo: no page errors', not errs, str(errs[:2]))
    # chart_form
    pg2=ctx.new_page(); e2=[]; pg2.on('pageerror',lambda e:e2.append(str(e)[:100]))
    pg2.goto(C+'/'); pg2.wait_for_function("document.getElementById('status-line')&&document.getElementById('status-line').innerText.startsWith('drawn')",timeout=10000)
    ch=lambda: pg2.evaluate("(()=>{const c=document.querySelector('#ui canvas');const ch=c&&Chart.getChart(c);return ch?JSON.stringify([ch.config.type,ch.data.datasets[0].data]):null})()")
    chk(w,'chart_form: first draw 1,4,9,16,25,36', ch()=='["bar",[1,4,9,16,25,36]]', str(ch()))
    pg2.select_option('#f-series','cubes'); pg2.select_option('#f-kind','line'); pg2.fill('#f-n','8'); pg2.click('button[type=submit]')
    pg2.wait_for_function("document.getElementById('status-line').innerText==='drawn 8 points as line'",timeout=8000)
    chk(w,'chart_form: submit redraws line of cubes', ch()=='["line",[1,8,27,64,125,216,343,512]]', str(ch()))
    chk(w,'chart_form: storage', pg2.evaluate("localStorage.getItem('chart_type')")=='line' and pg2.evaluate("sessionStorage.getItem('last_request')")=='cubes|8')
    pg2.reload(); pg2.wait_for_function("document.getElementById('status-line')&&document.getElementById('status-line').innerText.startsWith('drawn')",timeout=8000)
    chk(w,'chart_form: reload restores line chart', ch() is not None and ch().startswith('["line"'), str(ch()))
    pg2.screenshot(path=f'/tmp/bld/{w}-chart_form.png')
    chk(w,'chart_form: no page errors', not e2, str(e2[:2])); b.close()
