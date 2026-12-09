import test from'node:test';
import assert from'node:assert/strict';
import{spawn,spawnSync}from'node:child_process';
import{mkdtempSync,rmSync,writeFileSync}from'node:fs';
import{join}from'node:path';
import{tmpdir}from'node:os';
const dir=mkdtempSync(join(tmpdir(),'ruu-reactive-web-'));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// A headless Chrome is a process group, not one process. SIGKILL on the browser leaves its zygote,
// GPU and renderer children alive for a moment, and they are still writing into --user-data-dir when
// the hook below removes it. Run 47934019420 lost this whole file to that race after both subtests
// had passed:
//   not ok 2193 - tests/reactive_web.test.js   failureType: 'hookFailed'
//   error: "ENOTEMPTY: directory not empty, rmdir '/tmp/ruu-reactive-web-m5nZrM/profile-wasm/Default'"
// The retries that were already here (5 x 200 ms) are the same bug with a longer fuse: the directory
// is not empty because something is still writing into it, so the writer has to be gone. So the
// process group is killed and waited for, and the removal is a bounded wait rather than a fixed
// number of retries.
const browsers=new Set();
const stop=async b=>{
 if(b.exitCode!==null||b.signalCode!==null)return;
 const gone=new Promise(r=>b.once('exit',r));
 try{process.kill(-b.pid,'SIGKILL');}catch{try{b.kill('SIGKILL');}catch{}}
 await Promise.race([gone,sleep(10000)]);
};
test.after(async()=>{
 for(const b of browsers)await stop(b);
 browsers.clear();
 for(let n=0;n<100;n++){
  try{rmSync(dir,{recursive:true,force:true});return;}
  catch(e){if(e.code!=='ENOTEMPTY'&&e.code!=='EBUSY'&&e.code!=='EPERM')throw e;await sleep(100);}
 }
 rmSync(dir,{recursive:true,force:true});
});
for(const backend of ['js','wasm'])test(`reactive store page interactions on ${backend}`,{timeout:120000},async(t)=>{
 const out=join(dir,backend),build=spawnSync(process.execPath,['bin/ruu.js','build','examples/web/reactive_store.ruu','--backend='+backend,'--target=html','--out='+out],{encoding:'utf8'});
 if(build.status!==0&&/not available here/.test(build.stderr))return t.skip(backend+' backend needs zig');
 assert.equal(build.status,0,build.stderr);
 const port=10000+Math.floor(Math.random()*1000),chrome=spawn('google-chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port='+port,'--user-data-dir='+join(dir,'profile-'+backend),'about:blank'],{stdio:'ignore',detached:true});
 browsers.add(chrome);
 try{let page;
 for(let n=0;n<60&&!page;n++){try{page=(await(await fetch('http://127.0.0.1:'+port+'/json')).json()).find(t=>t.type==='page');}catch{}if(!page)await sleep(100);}assert.ok(page);
 const ws=new WebSocket(page.webSocketDebuggerUrl);
 await new Promise(r=>ws.addEventListener('open',r));let id=0;
const pending=new Map();ws.addEventListener('message',m=>{const d=JSON.parse(m.data);if(pending.has(d.id)){pending.get(d.id)(d);pending.delete(d.id);}});
const send=(method,params={})=>new Promise(r=>{const i=++id;pending.set(i,r);ws.send(JSON.stringify({id:i,method,params}));});
const ev=async expression=>(await send('Runtime.evaluate',{expression,returnByValue:true})).result.result.value;
 await send('Page.navigate',{url:'file://'+join(out,'program.html')});
 // The page runs the app once and says when it is ready; the test waits for that marker instead of
 // clicking Run, because clicking Run started a second instance while the first one's nodes were
 // still in the document. A click could then land on the previous instance's button and update a
 // node that was no longer there - the DOM stayed at "Counter: 0" and the assertion below read it.
 // Contract: a click handler's DOM writes are visible to the next read in the same turn, and the
 // page runs the app once and says when it is ready.
 for(let n=0;n<200;n++){if(await ev('document.body.dataset.ready==="1"'))break;
 await sleep(50);}
 assert.equal(await ev('document.body.dataset.ready'),'1','the page reports when the app has run');
 assert.equal(await ev('document.querySelector("#ui p")?.textContent'),'Counter: 0');
 await ev('document.querySelector("#ui button").click()');
 assert.equal(await ev('document.querySelector("#ui p").textContent'),'Counter: 1');
 await ev('document.querySelector("#ui input").value="Total";document.querySelector("#ui input").dispatchEvent(new Event("input",{bubbles:true}))');
 assert.equal(await ev('document.querySelector("#ui p").textContent'),'Total: 1');
 const shot=await send('Page.captureScreenshot',{format:'png'});writeFileSync(join(dir,'reactive-web-'+backend+'.png'),Buffer.from(shot.result.data,'base64'));
 ws.close();
 }finally{await stop(chrome);browsers.delete(chrome);}
});
