// `keep(make())` leaked one 32-byte block per iteration: make() builds a string and hands it to the
// caller, keep(v) returns v unchanged, and because keep returns a parameter it was not marked as
// building anything, so the call result carried no owner and the existing consumers never freed it.
// Measured on the live-block counter, host llvm, 2000 vs 4000 iterations: 2001 / 68096 -> 4001 /
// 132096 before, 1 / 4096 at both sizes after.
//
// The rule that fixes it is deliberately narrow. A callee qualifies only when every return in its body
// is the same parameter and no other mention of that parameter stores the pointer anywhere - not into a
// field, an index, a Vec, a closure or a global, and not into another call. The argument must be a block
// the caller built in that expression, never a local it can still read: `let t = make(); keep(t)` must
// stay unfreed, or the block would be freed twice. A branch that returns a built value on one arm and
// the parameter on the other does not qualify, and a call cycle terminates in "does not qualify".
//
// Each test below is one of those cases. The ones that must NOT free are as important as the one that
// must: a free where a store exists is a use-after-free, which is the direction this series never takes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-passthrough-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

// Free calls in one function's body, read out of the IR: the total hides which function a free belongs to.
function freesIn(ir, fn) {
  let cur = null, n = 0;
  for (const line of ir.split('\n')) {
    const m = /^define [^@]*@ruuf_(\w+)\(/.exec(line);
    if (m) cur = m[1]; else if (line === '}') cur = null;
    if (cur === fn && /call .*@ruu_rt_(str_free|free)\(/.test(line)) n += 1;
  }
  return n;
}

function irOf(source) {
  assert.ok(zigOk, 'zig is missing: the llvm backend cannot be built, and this test must not be skipped silently');
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, source);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8', timeout: 300000 });
  assert.equal(b.status, 0, `${b.stdout}${b.stderr}`);
  return readFileSync(join(d, 'out/program.ll'), 'utf8');
}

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
    assert.equal(r.stdout, expected, `${backend}: wrong output`);
  }
}

const MAKE = 'fn make() -> string { var s: string = to_string(12); s = s + "x"; return s; }\n';

// The case that leaked: the identity callee hands the caller's own block back, so the discarded result
// is the caller's to free.
test('a passthrough call over a fresh argument is freed', { timeout: 900000 }, () => {
  const src = MAKE + 'fn keep(v: string) -> string { return v; }\nfn caller() { keep(make()); }\nfn main() {\n  caller();\n  print("done");\n}';
  assert.equal(freesIn(irOf(src), 'caller'), 1, 'caller should free the one block it built and handed to keep()');
  runEverywhere(src, 'done\n');
});

// The case that must not free: the block belongs to a local that is still readable, and freeing the call
// result as well would free it twice. MALLOC_CHECK_=3 aborts on a double free, so a wrong rule here is loud.
test('a passthrough call over a local does not free it twice', { timeout: 900000 }, () => {
  const src = MAKE + 'fn keep(v: string) -> string { return v; }\nfn main() {\n  let t: string = make();\n  let u: string = keep(t);\n  print(t);\n  print(u);\n}';
  runEverywhere(src, '12x\n12x\n');
});

// A callee that stores the parameter in a global keeps the pointer: nothing may free it.
test('a callee that stores the parameter in a global does not qualify', { timeout: 900000 }, () => {
  const src = 'var g: string = "";\n' + MAKE + 'fn keep_store(v: string) -> string {\n  g = v;\n  return v;\n}\nfn caller() { keep_store(make()); }\nfn main() {\n  caller();\n  print("g " + g);\n}';
  assert.equal(freesIn(irOf(src), 'caller'), 0, 'the block is still reachable through g: caller must not free it');
  runEverywhere(src, 'g 12x\n');
});

// A branch that returns a built value and another that returns the parameter: not a passthrough.
test('a mixed arm does not qualify', { timeout: 900000 }, () => {
  const src = MAKE + 'fn mixed(n: int64, v: string) -> string {\n  if n > 0 { return make(); }\n  return v;\n}\nfn main() {\n  print(mixed(1, "p"));\n  print(mixed(0, "q"));\n}';
  assert.equal(freesIn(irOf(src), 'main'), 0, 'a function with a built arm is not a passthrough');
  runEverywhere(src, '12x\nq\n');
});

// A captured parameter is a stored pointer: the closure may outlive the call.
test('a captured parameter does not qualify', { timeout: 900000 }, () => {
  const src = MAKE + 'fn keep_cap(v: string) -> string {\n  let f = || { return len(v); };\n  print("len " + to_string(f()));\n  return v;\n}\nfn caller() { keep_cap(make()); }\nfn main() {\n  caller();\n  print("ok");\n}';
  assert.equal(freesIn(irOf(src), 'caller'), 0, 'the closure captures the pointer: caller must not free it');
  runEverywhere(src, 'len 3\nok\n');
});

// Mutual recursion: the analysis has to terminate and say no, not loop or assume the best.
test('a call cycle terminates and does not qualify', { timeout: 900000 }, () => {
  const src = 'fn b(v: string, n: int64) -> string { if n <= 0 { return v; } return a(v, n - 1); }\nfn a(v: string, n: int64) -> string { return b(v, n); }\n' + MAKE + 'fn main() {\n  print(a("z", 3));\n  print(a(make(), 2));\n}';
  runEverywhere(src, 'z\n12x\n');
});
