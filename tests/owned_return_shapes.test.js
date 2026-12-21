// What happens to an owned string AFTER the call: bound to a local, passed through a function,
// moved into a constructor, and freed exactly once.
//
// WHY THIS EXISTS. `-> owned string` says the C side allocated it and Ruu frees it. The suite covered
// the call itself (tests/ffi_borrowed_return.test.js: adopted, freed at scope end, a borrowed return
// copied instead) and nothing covered the SHAPES a program puts an owned value through afterwards -
// and one of those shapes is how the Android bridge passes every answer back:
//
//   var answer = ""; unsafe { answer = ruu_bridge_call(payload); } return core::ok(answer);
//
// (compiler/stdruu/androidapi.ruu, request_direct). An owned value assigned into a var and moved into
// another constructor is the shape, and until this file it had no test. When a device script reds on
// a value that came back empty, these shapes are the first thing to rule out, and ruling them out
// should cost seconds rather than a device run.
//
// THE FREE IS ASSERTED, NOT ASSUMED. A test that only prints the payload passes for a fix that stops
// freeing anything, so the third test counts the heap across 2000 owned returns: the string must
// survive AND the allocator must not grow. The fourth test is the control that makes that number
// mean something - the same loop with a `borrowed` declaration, which by design never frees the C
// buffer, has to show the growth the third test forbids. A bound nobody has seen fail is a bound
// that might be measuring noise.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const zig = process.env.RUU_ZIG;
const skip = zig ? false : 'no RUU_ZIG, so zig cc and the llvm backend are unavailable';
const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const cli = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-owned-shapes-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// owned_str allocates every call, so a runtime that never frees shows up in heap_in_use.
const MYLIB = `
#include <stdlib.h>
#include <string.h>
#include <malloc.h>

const char* owned_str(void) { char* p = malloc(8); strcpy(p, "owned"); return p; }
long long heap_in_use(void) { struct mallinfo2 m = mallinfo2(); return (long long)m.uordblks; }
`;

function sh(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: 'utf8', timeout: 120000, ...opts });
}

function buildLib() {
  const c = join(dir, 'mylib.c');
  const o = join(dir, 'mylib.o');
  const a = join(dir, 'libmylib.a');
  writeFileSync(c, MYLIB);
  assert.equal(sh(zig, ['cc', '-c', c, '-o', o]).status, 0, 'compile the C library');
  assert.equal(sh(zig, ['ar', 'rcs', a, o]).status, 0, 'archive the C library');
  return a;
}

function build(name, source, lib) {
  const app = join(dir, `${name}.ruu`);
  writeFileSync(app, source);
  return sh(process.execPath, [cli, 'build', app, '--backend=llvm', `--link=${lib}`, `--out=${join(dir, name)}`], { cwd: root });
}

function run(name) {
  return sh(join(dir, name, 'program'), [], { cwd: dir });
}

const CHURN = (decl) => `extern "C" fn owned_str() -> ${decl} string;
extern "C" fn heap_in_use() -> int64;

fn churn(n: int64) -> int64 {
  var i: int64 = 0;
  var seen: int64 = 0;
  while i < n {
    unsafe {
      let s = owned_str();
      seen = seen + 1;
    }
    i = i + 1;
  }
  return seen;
}

fn main() {
  unsafe {
    let before = heap_in_use();
    let n = churn(2000);
    let after = heap_in_use();
    print(to_string(n));
    print(to_string(after - before));
  }
}
`;

test('an owned return survives a local and a function boundary', { skip }, () => {
  const lib = buildLib();
  const b = build('local', `extern "C" fn owned_str() -> owned string;

fn id(s: string) -> string { return s; }

fn main() {
  unsafe {
    var a = owned_str();
    let b = id(a);
    print(b);
    print("after");
  }
}
`, lib);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = run('local');
  assert.equal(r.status, 0, `expected a clean exit, got ${r.status}/${r.signal}: ${r.stdout}${r.stderr}`);
  assert.equal(r.stdout.trimEnd(), 'owned\nafter', `the payload must survive the move: ${JSON.stringify(r.stdout)}`);
});

test('an owned return survives being moved into a constructor through a match arm', { skip }, () => {
  const lib = buildLib();
  // The request_direct shape, in the language rather than in the wrapper: the value is bound in a
  // match arm and moved into a new value of the same enum. A double free here aborts in the
  // allocator (exit 134, "free(): "), which is what this repo's owned-on-a-static test relies on.
  const b = build('ctor', `extern "C" fn owned_str() -> owned string;

enum R { Ok(string), Err(string) }

fn passthru(r: R) -> R {
  match r {
    R::Ok(t) => { return R::Ok(t); }
    R::Err(e) => { return R::Err(e); }
  }
}

fn main() {
  unsafe {
    let r = passthru(R::Ok(owned_str()));
    match r {
      R::Ok(t) => { print(t); }
      R::Err(e) => { print(e); }
    }
    print("after");
  }
}
`, lib);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = run('ctor');
  assert.equal(r.status, 0, `expected a clean exit, got ${r.status}/${r.signal}: ${r.stdout}${r.stderr}`);
  assert.equal(r.stdout.trimEnd(), 'owned\nafter', `the payload must survive the re-wrap: ${JSON.stringify(r.stdout)}`);
});

test('2000 owned returns are freed, so the heap does not grow with them', { skip }, () => {
  const lib = buildLib();
  const b = build('churn', CHURN('owned'), lib);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = run('churn');
  assert.equal(r.status, 0, `expected a clean exit, got ${r.status}/${r.signal}: ${r.stdout}${r.stderr}`);
  const [count, grew] = r.stdout.trim().split('\n').map((x) => Number(x));
  assert.equal(count, 2000, `every call must run: ${JSON.stringify(r.stdout)}`);
  // Measured on this tree: 2000 owned returns grow the arena by ~2.9 KB of bookkeeping. 2000 that
  // were never freed grow it by ~65 KB (the control below). 16 KB sits between the two with room on
  // both sides, and it is a number this file can fail on.
  assert.ok(grew < 16384, `2000 owned returns must not grow the heap: grew ${grew} bytes`);
});

test('the heap counter can see a string that is never freed, so the bound above has teeth', { skip }, () => {
  const lib = buildLib();
  // borrowed on a malloc'd return: Ruu copies and never frees the C buffer, by design. If this test
  // ever stops showing growth, the counter stopped working and the test above is measuring nothing.
  const b = build('control', CHURN('borrowed'), lib);
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = run('control');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const [count, grew] = r.stdout.trim().split('\n').map((x) => Number(x));
  assert.equal(count, 2000);
  assert.ok(grew > 32768, `a borrowed declaration never frees the C buffer, so the heap must grow: grew ${grew} bytes`);
});
