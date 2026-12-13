// A string a call returns belongs to the caller - but only when the callee built it. The identity
// function is the trap in this class and it is the first thing here: `fn keep(v: string) -> string
// { return v; }` hands back the caller's own buffer, so a caller that freed that result would free
// its own string. Two programs would be wrong answers rather than leaks:
//
//   let t: string = make(); keep(t);        // frees t under itself
//   let x: string = keep(make()); print(x); // prints freed bytes
//
// So ownership is a per-function proof (freshStringReturn in compiler/backend/llvm.js): every return
// must hand out a block the callee built. A parameter, a field, a string literal, or a body with one
// arm that builds and one that returns a parameter, all answer no, and a cycle of calls answers no
// rather than looping or assuming the best. The rows below pin both directions: the shapes that now
// free, the shapes that still leak on purpose, and the two crash programs on four backends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { skipWithoutZig } from './helpers/toolchain.js';
const NO_ZIG = skipWithoutZig();

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-string-return-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
// A skipped test exits 0, and a green suite with this guard absent is the failure it exists to
// prevent, so a missing toolchain is a failure here and not a skip.
function requireToolchain() {
  assert.ok(zigOk, 'zig is missing: this test is the regression guard for the returned-string ownership and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the allocation counter is built from tools/leak/mtrack_live.c): this test must not be skipped silently');
}

const make = `fn make() -> string {
  var s: string = to_string(12);
  s = s + "x";
  return s;
}
`;
const keep = `fn keep(v: string) -> string {
  return v;
}
`;

// Each source loops `i < 2000`; the harness builds the same file at 2000 and 4000 and the row is
// the difference, so a per-iteration figure never depends on one run.
const shapes = {
  // the callee builds its return, and every one of these consumers now frees it
  discarded: `${make}fn main() { var i: int64 = 0; while i < 2000 { make(); i += 1; } print("done"); }`,
  let_out_of_scope: `${make}fn main() { var i: int64 = 0; while i < 2000 { let t: string = make(); i += 1; } print("done"); }`,
  len_read: `${make}fn main() { var i: int64 = 0; var acc: int64 = 0; while i < 2000 { acc = acc + (len(make()) as int64); i += 1; } print("acc " + to_string(acc)); }`,
  append_suffix: `${make}fn main() { var i: int64 = 0; var acc: int64 = 0; while i < 2000 { var s: string = to_string(7); s = s + make(); acc = acc + (len(s) as int64); i += 1; } print("acc " + to_string(acc)); }`,
  concat_operand: `${make}fn main() { var i: int64 = 0; var acc: int64 = 0; while i < 2000 { let t: string = make() + "y"; acc = acc + (len(t) as int64); i += 1; } print("acc " + to_string(acc)); }`,
  to_string_suffix: `fn main() { var i: int64 = 0; var acc: int64 = 0; while i < 2000 { var s: string = to_string(7); s = s + to_string(34); acc = acc + (len(s) as int64); i += 1; } print("acc " + to_string(acc)); }`,
  // deliberately still leaking, each for its own reason
  argument_to_a_call: `${make}${keep}fn main() { var i: int64 = 0; while i < 2000 { keep(make()); i += 1; } print("done"); }`,
  struct_field_store: `${make}struct Box { s: string, n: int64, } fn main() { var i: int64 = 0; var acc: int64 = 0; while i < 2000 { var b: Box = Box { s: "x", n: 0 }; b.s = make(); acc = acc + (len(b.s) as int64); i += 1; } print("acc " + to_string(acc)); }`,
  // the proof refuses these two, so the callee's block leaks instead of being freed
  mixed_arm: `fn pick(i: int64, v: string) -> string { if i > 0 { return to_string(1); } return v; } fn main() { var i: int64 = 0; var acc: int64 = 0; var bad: int64 = 0; while i < 2000 { let t: string = pick(1, "abc"); acc = acc + (len(t) as int64); if t != "1" { bad += 1; } i += 1; } print("acc " + to_string(acc) + " bad " + to_string(bad)); }`,
  cycle: `fn a(i: int64) -> string { if i > 0 { return b(i - 1); } return to_string(7); } fn b(i: int64) -> string { if i > 0 { return a(i - 1); } return to_string(8); } fn main() { var i: int64 = 0; var acc: int64 = 0; var bad: int64 = 0; while i < 2000 { let t: string = a(2); acc = acc + (len(t) as int64); if t != "7" { bad += 1; } i += 1; } print("acc " + to_string(acc) + " bad " + to_string(bad)); }`,
};

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}
function build(src, iterations, so) {
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, src.replace('i < 2000', `i < ${iterations}`));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}
function perIteration(src, so) {
  const a = build(src, 2000, so), b = build(src, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000 };
}

test('a returned string is freed by the consumer that drops it, and only where the callee built it', { timeout: 600000, skip: NO_ZIG }, () => {
  requireToolchain();
  const so = shim();
  const expected = {
    discarded: { blocks: 0, bytes: 0 },
    let_out_of_scope: { blocks: 0, bytes: 0 },
    len_read: { blocks: 0, bytes: 0 },
    append_suffix: { blocks: 0, bytes: 0 },
    concat_operand: { blocks: 0, bytes: 0 },
    to_string_suffix: { blocks: 0, bytes: 0 },
    // A fresh argument to a user function was unowned while there was no escape analysis: the callee
    // may return it (keep does) or store it, so freeing it at the call site could dangle. The
    // passthrough rule (passthroughParam in backend/llvm.js) now proves keep returns the parameter
    // unchanged and stores it nowhere, so the caller's own block comes back to it and is freed: the
    // row moved from 1.00 / 32.00 to 0.00 / 0.00 because the fix landed, not because the fixture
    // changed. The shapes that must NOT free are pinned in tests/string_passthrough.test.js - a local
    // passed through, a global store, a captured parameter, a mixed arm and a call cycle.
    argument_to_a_call: { blocks: 0, bytes: 0 },
    // A field the block itself filled (`b.s = make()`): the 32 B returned buffer and the 16 B struct
    // block, both freed at the block's end. This row was 2.00 / 48.00 while an assignment to a field
    // of an owning type vetoed the struct's free and the exit-free list was built from the literal's
    // fields. The rule that fixed it is one predicate asked by both sides (assignedOwnedStringField),
    // and the shapes it refuses are measured in tests/struct_field_store.test.js.
    struct_field_store: { blocks: 0, bytes: 0 },
    // The proof answers no for a mixed body and for a cycle, so the callee's own block leaks: 2 B
    // is to_string's "1" and "7", and the row is the price of never freeing a borrowed pointer.
    mixed_arm: { blocks: 1, bytes: 2 },
    cycle: { blocks: 1, bytes: 2 },
  };
  for (const [name, want] of Object.entries(expected)) {
    const got = perIteration(shapes[name], so);
    assert.equal(got.blocks.toFixed(2), want.blocks.toFixed(2), `${name}: blocks per iteration ${got.blocks} want ${want.blocks}`);
    assert.equal(got.bytes.toFixed(2), want.bytes.toFixed(2), `${name}: bytes per iteration ${got.bytes} want ${want.bytes}`);
  }
});

// The crash direction: the identity function must not have its argument or its result freed. Both
// programs are wrong answers, not leaks, if the proof is ever turned into a blanket rule.
const crashShapes = {
  keep_then_read: `${make}${keep}fn main() { var i: int64 = 0; var bad: int64 = 0; while i < 2000 { let t: string = make(); let u: string = keep(t); if u != "12x" { bad += 1; } if t != "12x" { bad += 1; } i += 1; } print("bad " + to_string(bad)); }`,
  keep_of_a_call: `${make}${keep}fn main() { var i: int64 = 0; var bad: int64 = 0; while i < 2000 { let x: string = keep(make()); if x != "12x" { bad += 1; } i += 1; } print("bad " + to_string(bad)); }`,
  mixed_body_read: shapes.mixed_arm,
  cycle_read: shapes.cycle,
};
const crashWant = { keep_then_read: 'bad 0\n', keep_of_a_call: 'bad 0\n', mixed_body_read: 'acc 2000 bad 0\n', cycle_read: 'acc 2000 bad 0\n' };

for (const name of Object.keys(crashShapes)) {
  for (const backend of ['interp', 'js', 'llvm', 'wasm']) {
    test(`${name} reads back correctly on ${backend}`, { timeout: 600000, skip: backend !== 'js' && NO_ZIG }, () => {
      if (backend !== 'interp' && backend !== 'js') assert.ok(zigOk, `zig is missing: the ${backend} backend cannot be built, and this test must not be skipped silently`);
      const d = tempDir();
      const file = join(d, 'main.ruu');
      writeFileSync(file, crashShapes[name]);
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
      assert.equal(r.stdout, crashWant[name], `${backend}: ${name}`);
    });
  }
}
