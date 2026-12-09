// The append cell owns the buffer its appends build. Two things have to hold at once, and only a
// test that does both can tell a correct free from the double free that withdrew 8242871:
//
//   1. the value survives. Every appended string is read back - inside the loop that appends it,
//      through a snapshot taken before the append, through a closure that captures it, and through
//      a function that appends again and returns the result - so a free of live memory shows up as
//      a wrong answer or a crash, not as a clean zero.
//   2. the buffer is not orphaned when the cell is re-pointed. The last block of the test rebinds
//      the local to a fresh value between two appends, which is the shape the counter in
//      tests/leak_struct_fields.test.js pins as append_cell.
//
// The four-backend differential is the point of running this on interp and js as well: a free in the
// llvm backend that changes an answer is a backend bug, not a language question.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-append-owner-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

// A skipped test exits 0, and a green suite with this file absent is exactly what it exists to
// prevent, so a missing toolchain fails here instead of skipping. The message names the tool so a
// red run is not mistaken for a flaky environment.
function requireToolchain(backend) {
  if (backend === 'interp' || backend === 'js') return;
  assert.ok(zigOk, `zig is missing: the ${backend} backend cannot be built, and this test must not be skipped silently`);
}

const source = `fn grow(x: string) -> string {
  var t: string = x + "y";
  return t;
}

fn keep(v: string) -> string {
  return v;
}

fn main() {
  var accA: int64 = 0;
  var bad: int64 = 0;
  var i: int64 = 0;
  while i < 100000 {
    var s: string = to_string(12);
    s = s + "x";
    let handed: string = grow(s);
    accA = accA + (len(s) as int64) + (len(handed) as int64);
    if s != "12x" { bad += 1; }
    if handed != "12xy" { bad += 1; }
    i += 1;
  }
  var accB: int64 = 0;
  var j: int64 = 0;
  while j < 10000 {
    var c: string = to_string(12);
    let snap: string = c;
    let cap = ||->string{return c;};
    c = c + "z";
    accB = accB + (len(c) as int64) + (len(snap) as int64) + (len(cap()) as int64);
    if c != "12z" { bad += 1; }
    if snap != "12" { bad += 1; }
    if cap() != "12z" { bad += 1; }
    j += 1;
  }
  var accC: int64 = 0;
  var m: int64 = 0;
  while m < 10000 {
    var d: string = to_string(12);
    d = d + "x";
    let after: string = d;
    let kept: string = keep(d);
    accC = accC + (len(d) as int64) + (len(after) as int64) + (len(kept) as int64);
    if d != "12x" { bad += 1; }
    if after != "12x" { bad += 1; }
    if kept != "12x" { bad += 1; }
    m += 1;
  }
  var tail: string = "";
  {
    var e: string = to_string(5);
    e = e + "z";
    tail = e;
  }
  if tail != "5z" { bad += 1; }
  var r: string = to_string(12);
  r = r + "x";
  r = to_string(99);
  r = r + "y";
  if r != "99y" { bad += 1; }
  var t: string = to_string(7);
  let snap2: string = t;
  let cap2 = ||->string{return t;};
  t = t + "z";
  if t != "7z" { bad += 1; }
  if snap2 != "7" { bad += 1; }
  if cap2() != "7z" { bad += 1; }
  print("accA " + to_string(accA));
  print("accB " + to_string(accB));
  print("accC " + to_string(accC));
  print("bad " + to_string(bad));
  print("r " + r);
  print("t " + t);
  print("snap " + snap2);
  print("cap " + cap2());
}`;

// accA: 100,000 appends, len("12x") + len("12xy") = 7 each. accB: 10,000 of 3 + 2 + 3 = 8 each.
// accC: 10,000 of 3 + 3 + 3 = 9 each - the read-after-append shapes, which are the ones that start
// freeing once len stops counting as a read that hands the buffer out. A snapshot taken after the
// append, a function that returns the same pointer, and a value that leaves its block through an
// assignment all have to read back.
// The closure reads the live value, not the value at capture time: a capture is by reference, which
// is why cap() is "12z" after the append and cap2() is "7z" - a snapshot (snap, snap2) is the one
// that keeps the old value.
const want = 'accA 700000\naccB 80000\naccC 90000\nbad 0\nr 99y\nt 7z\nsnap 7\ncap 7z\n';

// print is a read that keeps nothing, so it must not take the buffer out of the cell's record: the
// value is read again after the call and appended to again. A print that kept a reference, or a free
// that ran before print had copied the bytes, shows up here as a wrong line or a crash.
const printSource = `fn main() {
  var bad: int64 = 0;
  var i: int64 = 0;
  while i < 200 {
    var s: string = to_string(12);
    s = s + "x";
    print(s);
    if s != "12x" { bad += 1; }
    let more: string = s + "y";
    if more != "12xy" { bad += 1; }
    i += 1;
  }
  print("bad " + to_string(bad));
}`;

for (const backend of ['interp', 'js', 'llvm', 'wasm']) {
  test(`a printed appended string is still readable afterwards on ${backend}`, { timeout: 600000 }, () => {
    requireToolchain(backend);
    const d = tempDir();
    const file = join(d, 'main.ruu');
    writeFileSync(file, printSource);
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
    const lines = r.stdout.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    assert.equal(lines.length, 201, `${backend}: expected 200 printed lines and a bad count, got ${lines.length}: ${r.stdout.slice(0, 200)}`);
    assert.deepEqual(lines.slice(0, 200), Array(200).fill('12x'), `${backend}: print printed something other than the appended bytes`);
    assert.equal(lines[200], 'bad 0', `${backend}: the value did not read back after print: ${lines[200]}`);
  });
}

for (const backend of ['interp', 'js', 'llvm', 'wasm']) {
  test(`an appended string reads back after the cell is re-pointed on ${backend}`, { timeout: 600000 }, () => {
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
    assert.equal(r.stdout, want, `${backend}: an appended string did not read back`);
  });
}
