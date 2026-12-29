// RATIO-MATRIX: the reactive store page runs at ratios 1, 2 and 3. Its subject is the DOM the store
// writes, which is ratio-free - and that is exactly why it is worth running at three ratios rather than
// declaring: the claim "this page's DOM does not depend on the ratio" is only worth something if
// somebody checks it at more than the driver's default.
import test from'node:test';
import assert from'node:assert/strict';
import{spawnSync}from'node:child_process';
import{mkdtempSync}from'node:fs';
import{join}from'node:path';
import{tmpdir}from'node:os';
import{withPage,sleep}from'./chrome_driver.mjs';
import{RATIOS,ratioName}from'./_render_ratios.mjs';
import{removeDir}from'./browser_group.mjs';
// WHY THIS FILE NO LONGER DRIVES CHROME ITSELF. It used to spawn the browser with a raw spawn, poll
// /json sixty times at 100 ms and assert the result, which is a 6 s ready ceiling of its own and a
// teardown that duplicated tests/browser_group.mjs. Run 50085951647 lane 0 lost this file to that
// ceiling: `assert.ok(page)` at line 35 after 6323 ms, on a runner where a cold Chrome had been
// measured at 13.56 s. Every other browser file goes through the driver and came back clean in the
// same run; this was the only one that opts out of the harness, and it was the only one that died.
// So the spawn, the ready loop, the protocol connection and the teardown are the driver's now, and
// what is left here is what this file is about: the store's DOM after a click and an input event.
// A browser that does not start is a named harness failure out of withPage rather than a falsy
// assert, and RUU_CHROME_READY_MS moves the ceiling without editing either file.
const dir=mkdtempSync(join(tmpdir(),'ruu-reactive-web-'));
test.after(async()=>{await removeDir(dir);});
for(const backend of ['js','wasm'])for(const dpr of RATIOS)test(ratioName(`reactive store page interactions on ${backend}`,dpr),{timeout:120000},async(t)=>{
 const out=join(dir,backend),build=spawnSync(process.execPath,['bin/ruu.js','build','examples/web/reactive_store.ruu','--backend='+backend,'--target=html','--out='+out],{encoding:'utf8'});
 if(build.status!==0&&/not available here/.test(build.stderr))return t.skip(backend+' backend needs zig');
 assert.equal(build.status,0,build.stderr);
 await withPage('file://'+join(out,'program.html'),async page=>{
 // The page runs the app once and says when it is ready; the test waits for that marker instead of
 // clicking Run, because clicking Run started a second instance while the first one's nodes were
 // still in the document. A click could then land on the previous instance's button and update a
 // node that was no longer there - the DOM stayed at "Counter: 0" and the assertion below read it.
 // Contract: a click handler's DOM writes are visible to the next read in the same turn, and the
 // page runs the app once and says when it is ready.
 for(let n=0;n<200;n++){if(await page.ev('document.body.dataset.ready==="1"'))break;
 await sleep(50);}
 assert.equal(await page.ev('document.body.dataset.ready'),'1','the page reports when the app has run');
 assert.equal(await page.ev('document.querySelector("#ui p")?.textContent'),'Counter: 0');
 await page.ev('document.querySelector("#ui button").click()');
 assert.equal(await page.ev('document.querySelector("#ui p").textContent'),'Counter: 1');
 await page.ev('document.querySelector("#ui input").value="Total";document.querySelector("#ui input").dispatchEvent(new Event("input",{bubbles:true}))');
 assert.equal(await page.ev('document.querySelector("#ui p").textContent'),'Total: 1');
 await page.shot(join(dir,'reactive-web-'+backend+'-'+dpr+'.png'));
 },{dpr});
});
