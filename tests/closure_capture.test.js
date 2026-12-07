// A closure's capture cell is the closure's storage, and the frame's local is a reference to it.
// The cell is heap-promoted for exactly that reason: a closure that outlives its defining frame has
// to keep reading through it. So the shapes that matter are the ones where the two lifetimes differ,
// and they are what this file runs, on all four backends:
//
//   - a closure built and dropped inside a loop, reading a local that is reassigned after it is built
//     (the cell's value changes, the cell's owner does not);
//   - a closure returned from a function and called by the caller after the frame that built it is
//     gone - the crash shape, where a free at the frame's end would leave the caller holding a
//     dangling cell;
//   - a closure stored in a struct field and called through the field;
//   - a closure replaced by a later binding in the same block.
//
// The leak side of the same change is pinned by the closure_cell row in tests/leak_struct_fields.test.js;
// this file is the guard against freeing a cell that something is still reading.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-closure-cap-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
// A skipped test exits 0, and a green suite with this file absent is what it exists to prevent.
function requireToolchain(backend) {
  if (backend === 'interp' || backend === 'js') return;
  assert.ok(zigOk, `zig is missing: the ${backend} backend cannot be built, and this test must not be skipped silently`);
}

const source = `fn make(k: int64) -> fn() -> int64 {
  var s: string = to_string(12);
  return ||->int64{return (len(s) as int64) + k;};
}

struct Holder {
  fnv: fn() -> int64,
  n: int64,
}

fn main() {
  var bad: int64 = 0;
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 10000 {
    var s: string = to_string(12);
    let f = ||->int64{return len(s) as int64;};
    s = s + "x";
    acc = acc + f();
    if f() != 3 { bad += 1; }
    i += 1;
  }
  let made = make(5);
  acc = acc + made();
  if made() != 7 { bad += 1; }
  var s2: string = to_string(12);
  let h: Holder = Holder { fnv: ||->int64{return len(s2) as int64;}, n: 3 };
  acc = acc + (h.fnv)();
  if (h.fnv)() != 2 { bad += 1; }
  let g = ||->int64{return 1;};
  let g2 = ||->int64{return 2;};
  acc = acc + g() + g2();
  if g() + g2() != 3 { bad += 1; }
  print("acc " + to_string(acc));
  print("bad " + to_string(bad));
}`;

// 10,000 iterations of 3, plus make(5) = 7, plus the struct field = 2, plus 1 + 2 = 3.
const want = 'acc 30012\nbad 0\n';

// The cell carries an ownership record at offset 8, and a read of the captured name inside the body
// clears it, because the body can hand the string to its caller. Two shapes pin that down, and both
// are wrong answers rather than leaks when the clearing is missing: with it removed the second one
// prints garbage ("kept kept ke", len 6) because the cell frees bytes the caller still holds.
const handedOut = `fn make() -> fn() -> string {
  var s: string = to_string(12);
  s = s + "x";
  let f = ||->string{return s;};
  return f;
}

fn main() {
  let f = make();
  let x: string = f();
  print("x " + x);
  print("len " + to_string(len(x) as int64));
  let y: string = f();
  if x != y { print("differ"); }
  print("done");
}`;

const keptPastTheBlock = `fn main() {
  var kept: string = "";
  {
    var s: string = to_string(12);
    s = s + "x";
    let f = ||->string{return s;};
    kept = f();
  }
  print("kept " + kept);
  print("len " + to_string(len(kept) as int64));
}`;

for (const [label, src, want] of [
  ['a closure handed its captured string to the caller', handedOut, 'x 12x\nlen 3\ndone\n'],
  ['a captured string kept past the block that made it', keptPastTheBlock, 'kept 12x\nlen 3\n'],
]) {
  for (const backend of ['interp', 'js', 'llvm', 'wasm']) {
    test(`${label}, on ${backend}`, { timeout: 600000 }, () => {
      requireToolchain(backend);
      const d = tempDir();
      const file = join(d, 'main.ruu');
      writeFileSync(file, src);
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
      assert.equal(r.stdout, want, `${backend}: ${label}`);
    });
  }
}

for (const backend of ['interp', 'js', 'llvm', 'wasm']) {
  test(`a capture cell outlives the frame that made it, and dies with the closure, on ${backend}`, { timeout: 600000 }, () => {
    requireToolchain(backend);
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
        ? spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 300000 })
        : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 300000 });
    }
    assert.equal(r.status, 0, `${backend}: ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, want, `${backend}: a capture cell did not read back`);
  });
}
