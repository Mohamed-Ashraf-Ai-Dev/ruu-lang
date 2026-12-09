// core::unwrap_or(&r, fallback) refused an aggregate fallback on the llvm backend ("with an
// aggregate fallback is not in the llvm backend yet"), so `core::unwrap_or(&r, Vec::new())` and a
// struct fallback were build errors on llvm and wasm while the interpreter and js ran them. The
// payload slot of a Result holds a pointer for an aggregate, exactly like the scalar case, so the
// select between the payload and the fallback is the same instruction; the refusal was wider than
// the gap. It is narrowed to an optional or unit fallback, which still have no lowering.
//
// What each test pins: the branch actually taken, with payloads of different shapes so a select
// stuck on one arm cannot pass. The negative control is the base tree, where the same program is
// refused; the control that must stay green is the scalar fallback, which built before the change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-unwrap-or-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

function runEverywhere(source, expected) {
  for (const backend of ['interp', 'js', 'llvm', 'wasm']) {
    if (backend !== 'interp' && backend !== 'js') assert.ok(zigOk, `zig is missing: the ${backend} backend cannot be built, and this test must not be skipped silently`);
    const d = tempDir();
    const file = join(d, 'main.ruu');
    writeFileSync(file, source);
    const out = join(d, 'out');
    let r;
    if (backend === 'interp') r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', file], { encoding: 'utf8', timeout: 300000 });
    else {
      const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 300000 });
      assert.equal(b.status, 0, `${backend} build: ${b.stdout}${b.stderr}`);
      r = backend === 'llvm'
        ? spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 300000, env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } })
        : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 300000 });
    }
    assert.equal(r.status, 0, `${backend}: ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, expected, `${backend}: unwrap_or took the wrong arm or returned the wrong payload`);
  }
}

// The shape that hit it: a Vec payload and a Vec fallback of a different length, so the two arms
// are distinguishable. The ok arm must return the payload (2), the err arm the fallback (1).
test('an aggregate fallback returns the payload on ok and the fallback on err', { timeout: 900000 }, () => {
  runEverywhere(`fn main() {
  var a: Vec<uint32> = Vec::new();
  a.push(7); a.push(8);
  let r: Result<Vec<uint32>> = core::ok(a);
  var f: Vec<uint32> = Vec::new();
  f.push(1); f.push(2); f.push(3);
  let v: Vec<uint32> = core::unwrap_or(&r, f);
  print("ok " + to_string(v.len()));
  let e: Result<Vec<uint32>> = core::err("c", "m");
  var g: Vec<uint32> = Vec::new();
  g.push(9);
  let w: Vec<uint32> = core::unwrap_or(&e, g);
  print("err " + to_string(w.len()));
}`, 'ok 2\nerr 1\n');
});

// A fallback built in an inner block and read after it: the pointer the select returns must stay
// valid past the block's end. This is the shape a blanket "free the losing arm" would break.
test('a fallback built in an inner block survives past its scope', { timeout: 900000 }, () => {
  runEverywhere(`fn main() {
  let e: Result<Vec<uint32>> = core::err("c", "m");
  let v: Vec<uint32> = {
    var g: Vec<uint32> = Vec::new();
    g.push(4); g.push(5); g.push(6);
    core::unwrap_or(&e, g)
  };
  print("after " + to_string(v.len()));
  print("elem " + to_string(v.get(2)));
}`, 'after 3\nelem 6\n');
});

// A struct is an aggregate too, and the narrowed refusal lets it through: the fields must be the
// payload's on ok and the fallback's on err.
test('a struct fallback carries the right field values on both arms', { timeout: 900000 }, () => {
  runEverywhere(`struct P { x: int64, y: int64 }

fn main() {
  let r: Result<P> = core::ok(P { x: 1, y: 2 });
  let v: P = core::unwrap_or(&r, P { x: 9, y: 9 });
  print("ok " + to_string(v.x) + "," + to_string(v.y));
  let e: Result<P> = core::err("c", "m");
  let w: P = core::unwrap_or(&e, P { x: 9, y: 9 });
  print("err " + to_string(w.x) + "," + to_string(w.y));
}`, 'ok 1,2\nerr 9,9\n');
});

// The control: a scalar fallback built before the change and must keep building and selecting right.
test('a scalar fallback still returns the payload on ok and the fallback on err', { timeout: 900000 }, () => {
  runEverywhere(`fn main() {
  let r: Result<int64> = core::ok(5);
  let v: int64 = core::unwrap_or(&r, -1);
  print("ok " + to_string(v));
  let e: Result<int64> = core::err("c", "m");
  let w: int64 = core::unwrap_or(&e, -1);
  print("err " + to_string(w));
}`, 'ok 5\nerr -1\n');
});
