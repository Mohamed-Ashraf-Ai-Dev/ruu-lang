// A --link entry that is C SOURCE must be compiled by the compiler with the build's own flags.
// The defect: the path was spread into the link command raw, so clang compiled it at -O0 while the
// same file built as a library kept its -O2, and a user who linked their own C got unoptimized code
// with no warning. Both cases below measure; neither looks at a flag string, because a build can
// carry the flag and still link a stale object.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUU = path.join(HERE, '..', 'bin', 'ruu.js');
function zigPath() {
  if (process.env.RUU_ZIG) return process.env.RUU_ZIG;
  try { return llvmInternals.findZig(); } catch { return null; }
}
const ZIG = zigPath();
const NO_ZIG = 'RUU_ZIG is not set and no zig was found: set RUU_ZIG to a zig binary to run the llvm lane';

const C_SRC = `#include <stdint.h>
int64_t ruu_slowwork(int64_t n) {
  int64_t s = 0;
  for (int64_t i = 0; i < n; i = i + 1) {
    s = s + ((i * 3) % 7) + (i / 5);
  }
  return s;
}
`;
const RUU_SRC = `extern "C" fn ruu_slowwork(n: int64) -> int64;
fn main() {
  let v = unsafe { ruu_slowwork(120000000) };
  print(to_string(v));
}
`;

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruu-linkc-'));
  const c = path.join(dir, 'slow.c');
  const ruu = path.join(dir, 'main.ruu');
  fs.writeFileSync(c, C_SRC);
  fs.writeFileSync(ruu, RUU_SRC);
  return { dir, c, ruu };
}
function build(dir, ruu, linkArg, name) {
  const out = path.join(dir, name);
  const b = spawnSync(process.execPath, [RUU, 'build', '--backend=llvm', '--cap=args', `--link=${linkArg}`, `--out=${out}`, ruu], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, b.stderr);
  return { out, stderr: b.stderr };
}
function best(prog, n = 3) {
  let b = Infinity;
  for (let i = 0; i < n; i += 1) {
    const t = process.hrtime.bigint();
    const r = spawnSync(prog, { encoding: 'utf8' });
    const d = Number(process.hrtime.bigint() - t) / 1e6;
    assert.equal(r.status, 0, r.stderr);
    if (d < b) b = d;
  }
  return b;
}
function fnBody(obj, sym) {
  const d = spawnSync('objdump', ['-d', '--no-show-raw-insn', obj], { encoding: 'utf8', maxBuffer: 64 << 20 });
  assert.equal(d.status, 0, d.stderr);
  const lines = d.stdout.split('\n');
  const start = lines.findIndex((l) => l.includes(`<${sym}>:`));
  assert.ok(start >= 0, `no ${sym} in ${obj}`);
  let end = start + 1;
  while (end < lines.length && !/^[0-9a-f]+ <[^>]+>:$/.test(lines[end].trim())) end += 1;
  return lines.slice(start, end).filter((l) => /^\s+[0-9a-f]+:/.test(l));
}

test('a linked .c is compiled with the build flags, measured against the same code as an object', () => {
  assert.ok(ZIG, NO_ZIG);
  const { dir, c, ruu } = setup();
  // The same source, built the library way by the test itself, at the optimization level the
  // compiler uses for the runtime. This is the comparison the user's two link forms used to lose.
  const refObj = path.join(dir, 'slow.ref.o');
  const cc = spawnSync(ZIG, ['cc', '-O1', '-c', c, '-o', refObj], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stderr);
  const asSource = build(dir, ruu, c, 'as-source');
  const asObject = build(dir, ruu, refObj, 'as-object');
  const tSource = best(path.join(asSource.out, 'program'));
  const tObject = best(path.join(asObject.out, 'program'));
  // Same work, same machine. Unoptimized source ran this loop roughly twelve times slower.
  assert.ok(tSource < tObject * 2.5, `linked .c is not optimized: ${tSource.toFixed(0)} ms as source against ${tObject.toFixed(0)} ms as an -O1 object`);
  // The build output says what the link line became.
  assert.match(asSource.stderr, /ruu: link: /);
});

test('the object the compiler builds from a linked .c carries the optimization, read off the artifact', () => {
  assert.ok(ZIG, NO_ZIG);
  const { dir, c, ruu } = setup();
  const built = build(dir, ruu, c, 'artifact');
  const obj = path.join(built.out, 'slow.link.o');
  assert.ok(fs.existsSync(obj), `expected the compiler to ship ${obj} beside the program it built`);
  const o0 = path.join(dir, 'slow.o0.o');
  const cc = spawnSync(ZIG, ['cc', '-O0', '-c', c, '-o', o0], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stderr);
  // The loop divides and takes a remainder by constants. Unoptimized that is real machine division
  // (idiv); optimized it is a multiply and a shift. Instruction COUNT is not the signal here: at
  // -O1 clang unrolls this loop, so the optimized body is longer (135 instructions against 103).
  const divs = (lines) => lines.filter((l) => /\b(idiv|div)[bwlq]?\b/.test(l)).length;
  const optimised = divs(fnBody(obj, 'ruu_slowwork'));
  const unoptimised = divs(fnBody(o0, 'ruu_slowwork'));
  assert.ok(unoptimised >= 2, `the -O0 reference should divide: found ${unoptimised} division instructions`);
  assert.equal(optimised, 0, `the linked object still divides (${optimised} division instructions, the -O0 build has ${unoptimised}): it was not compiled with optimization`);
});
