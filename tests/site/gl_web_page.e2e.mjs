// gl::start_in on a plain web page (ruu build --target=html, where ui_host.js is installed next to
// web_host.js), on the js and the wasm backend. The ui-site case is tests/site/lab.e2e.mjs.
// Run: node tests/site/gl_web_page.e2e.mjs
//
// THE WASM BACKEND NEEDS ZIG, AND WITHOUT IT THE RUN IS UNPROVEN RATHER THAN GREEN. It used to print
// "skip wasm (no zig)" and then "3 passed, 0 failed" and exit 0 - a gate passing over an absence, in
// the same words it would use if the wasm backend had been checked and worked. The skip is now a
// count, it is in the summary line, and it sets the exit status: this file does not claim a backend
// it did not run. Set RUU_ZIG (or put zig on PATH) and the three wasm checks run and count.
import { launch } from '../web/cdp.mjs';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-glweb-'));
const src = join(dir, 'p.ruu');
writeFileSync(src, `import web;
import gl;
fn main() {
  let holder = web::create("div");
  holder.set_attr("id", "holder");
  web::body().append(holder);
  let ctx = gl::start_in(holder, 200, 100, false);
  if ctx != 0 {
    gl::gl_clear_color(0.1, 0.8, 0.3, 1.0);
    gl::gl_clear(16384);
  }
  let note = web::create("p");
  note.set_attr("id", "note");
  note.set_text("context " + to_string(ctx));
  web::body().append(note);
}
`);
let pass = 0, fail = 0, skipped = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('ok   ', name); } else { fail++; console.log('FAIL ', name, extra); } };
const b = await launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  for (const backend of ['js', 'wasm']) {
    const out = join(dir, 'o-' + backend);
    try { execFileSync('node', [join(root, 'bin/ruu.js'), 'build', src, `--backend=${backend}`, '--target=html', `--out=${out}`], { stdio: 'pipe' }); }
    catch (e) {
      if (backend === 'wasm' && /zig/.test(String(e.stderr))) {
        // Three checks were going to run against this backend and none of them did. They are counted
        // as not run, named in the summary, and they make the exit status non-zero.
        skipped += 3;
        console.log('UNPROVEN  wasm: the three wasm checks did not run (no zig: set RUU_ZIG or put zig on PATH)');
        continue;
      }
      throw e;
    }
    const html = readFileSync(join(out, 'program.html'));
    const srv = createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(html); });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    b.logs.length = 0;
    await b.goto(`http://127.0.0.1:${srv.address().port}/`);
    await b.waitFor("document.getElementById('note')", 15000);
    ok(`${backend}: page says a context was made`, (await b.eval("document.getElementById('note').innerText")) === 'context 1', await b.eval("document.getElementById('note').innerText"));
    const px = await b.eval("(()=>{const c=document.querySelector('#holder canvas');const t=document.createElement('canvas');t.width=c.width;t.height=c.height;const x=t.getContext('2d');x.drawImage(c,0,0);return Array.from(x.getImageData(10,10,1,1).data)})()");
    ok(`${backend}: canvas is inside the holder and shows the clear colour`, px[1] > 150 && px[0] < 60, JSON.stringify(px));
    ok(`${backend}: no host errors`, !b.logs.some((l) => /threw|^error:|^exception/.test(l)), JSON.stringify(b.logs));
    srv.close(); srv.closeAllConnections?.();
  }
} catch (e) { fail++; console.log('FAIL exception', e.message); console.log(b.logs); }
console.log(`\n${pass} passed, ${fail} failed, ${skipped} not run.`);
if (skipped) console.log(`${skipped} check(s) did not run, so this file does not report a pass for them.`);
b.close();
process.exit(fail || skipped ? 1 : 0);
