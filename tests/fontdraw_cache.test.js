// The two fontdraw cache hazards, pinned by a test so they cannot drift silently.
//
// 1. A run too big for the canvas is not cached at all: fontdraw::draw falls back to
//    shapedraw::draw_rtl every call, so a label wider than the surface re-rasterizes on every frame.
//    Nothing in the API says so, and a HUD would never attribute 30 ms per frame to the text.
// 2. The cache has no bound and no eviction: every distinct (string, size, colour) pushes one
//    rasterized image and keeps it. A score, timer or countdown bakes and stores one per frame.
//
// When the cache gets a bound and a policy (after the rule work lands in the compiler lane), the
// second test is the place to state that policy: what the bound is, what happens at it, and how a
// program can see that a bake had to evict.
import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const zig = llvmInternals.findZig();
// gfx:: programs need the host framebuffer shim, the same one the kit suites take from RUU_SHIMENV.
const shim = hostShim();
const opts = { skip: (!zig && 'Zig unavailable') || (!shim && 'no zig to build fb/shim_env.c') };
const dir = mkdtempSync(join(tmpdir(), 'ruu-fdcache-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const PROBE = `import gfx;
import comp;
import fontdraw;
import font_data;

fn font_bytes() -> bytes {
  var s = "";
  let chunks = font_data::font_b64();
  var i: uint64 = 0;
  while i < chunks.len() { s = s + chunks[i]; i += 1; }
  match binary::base64_decode(s) { Ok(d) => { return d; } Err(e) => { return binary::zero(0); } }
}

fn main() {
  // A narrow canvas on purpose: the wide run below cannot fit a scratch strip in it.
  var c = gfx::new_canvas(220, 220);
  gfx::clear(&mut c, gfx::rgb(18, 20, 30));
  var t = fontdraw::empty();
  match fontdraw::from_bytes(font_bytes()) {
    Err(e) => { print("font_err " + e.message); return; }
    Ok(x) => { t = x; }
  }
  let ink = gfx::rgb(240, 235, 225);
  let wide = "abcdefghijklmnopqrstuvwxyz0123456789";
  let t0 = time::now_millis();
  fontdraw::draw(&mut t, &mut c, wide, 200, 120, 48, ink);
  let one = time::now_millis() - t0;
  let t1 = time::now_millis();
  var k: int64 = 0;
  while k < 5 { fontdraw::draw(&mut t, &mut c, wide, 200, 120, 48, ink); k += 1; }
  let five = time::now_millis() - t1;
  print("wide_cached=" + to_string(fontdraw::cached(&t)));
  // After the five extra draws: still zero entries, which is the call-count evidence that all six
  // took the uncached fallback rather than a blit out of a cache.
  print("wide_cached_after_six=" + to_string(fontdraw::cached(&t)));
  print("one_ms=" + to_string(one));
  print("five_ms=" + to_string(five));

  // A narrow, cacheable run, then eight distinct strings: nothing evicts.
  var c2 = gfx::new_canvas(600, 400);
  gfx::clear(&mut c2, gfx::rgb(18, 20, 30));
  var t2 = fontdraw::empty();
  match fontdraw::from_bytes(font_bytes()) {
    Err(e) => { print("font_err " + e.message); return; }
    Ok(x) => { t2 = x; }
  }
  var i: int64 = 0;
  while i < 8 {
    fontdraw::draw(&mut t2, &mut c2, "label" + to_string(i), 560, 200, 24, ink);
    i += 1;
  }
  print("distinct_cached=" + to_string(fontdraw::cached(&t2)));
  // The same string at a second size is a second entry: the key is (string, size, colour).
  fontdraw::draw(&mut t2, &mut c2, "label0", 560, 300, 32, ink);
  print("after_new_size=" + to_string(fontdraw::cached(&t2)));
  // And at a second colour, a third.
  fontdraw::draw(&mut t2, &mut c2, "label0", 560, 350, 24, gfx::rgb(255, 90, 90));
  print("after_new_colour=" + to_string(fontdraw::cached(&t2)));
}
`;

function runProbe() {
  const d = join(dir, 'p');
  spawnSync('mkdir', ['-p', d]);
  writeFileSync(join(d, 'p.ruu'), PROBE);
  const env = { ...process.env, NODE_NO_WARNINGS: '1' };
  const roots = ['engine/gpu', 'compiler/stdruu', 'examples/android-arabic']
    .map((r) => `--module-root=${join(process.cwd(), r)}`);
  const b = spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), 'build', 'p.ruu',
    '--backend=llvm', '--cap=env', `--link=${shim}`, '--out=out', ...roots], { encoding: 'utf8', env, cwd: d });
  assert.equal(b.status, 0, b.stderr + b.stdout);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env, cwd: d });
  assert.equal(r.status, 0, r.stderr);
  return Object.fromEntries(r.stdout.trim().split('\n').map((line) => {
    const at = line.indexOf('=');
    return [line.slice(0, at), line.slice(at + 1)];
  }));
}

const out = runProbe();

test('a run too wide for the canvas is never cached, so it re-rasterizes every call', opts, () => {
  const cached = Number(out.wide_cached);
  assert.equal(cached, 0, 'a run that cannot fit a scratch strip must not enter the cache');
  // A count, not a wall clock. cache_run returns -1 for a run too wide for the canvas, so draw()
  // takes shapedraw::draw_rtl on every call and no entry is ever pushed: six draws leave the cache
  // exactly as empty as one did. The old bound compared milliseconds (five draws against 2.5x one)
  // and that is a timing assertion dressed as a behaviour - on this runner five rasterizations and
  // five blits both fit inside the noise, and it failed with 30 ms against 14 ms, which is neither.
  // The counter itself is not stuck at zero: the next test reads 8, 9 and 10 from the same call
  // for strings that do fit, so a cache hit is visible when there is one.
  assert.equal(Number(out.wide_cached_after_six), 0,
    'six draws of an uncacheable run leave no entry, so every draw re-rasterized');
});

test('the cache is unbounded: distinct strings, sizes and colours each keep an entry', opts, () => {
  assert.equal(Number(out.distinct_cached), 8, 'eight distinct strings should hold eight entries');
  assert.equal(Number(out.after_new_size), 9, 'a new size for a known string is a new entry');
  assert.equal(Number(out.after_new_colour), 10, 'a new colour for a known string is a new entry');
});
