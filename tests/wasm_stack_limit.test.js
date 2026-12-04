// The wasm default memory: 16 MiB of stack inside 32 MiB of initial memory. Two things have to
// hold at that size, and both were checked against a real build rather than assumed:
//  1. ordinary recursion still runs - a depth of a few thousand is a normal program;
//  2. past the language's call-depth limit (10000) the program traps with [stack], it does not
//     crash and it does not hang. A clean trap is the whole point of sizing the stack at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getBackend } from '../compiler/backend/index.js';
import { compileFileToIr } from '../compiler/ir/run.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasm = getBackend('wasm');
const zig = process.env.RUU_ZIG;
const skip = zig ? false : 'set RUU_ZIG to a zig binary directory';
const dir = mkdtempSync(join(tmpdir(), 'ruu-stack-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function build(name, depth) {
  const src = `fn down(n: int64) -> int64 {\n  if n == 0 { return 0; }\n  return 1 + down(n - 1);\n}\nfn main() {\n  print(to_string(down(${depth})));\n}\n`;
  const prog = join(dir, `${name}.ruu`);
  writeFileSync(prog, src);
  const { optimized } = compileFileToIr(prog);
  const out = join(dir, name);
  mkdirSync(out, { recursive: true });
  for (const f of wasm.emit(optimized).files) writeFileSync(join(out, f.path), f.contents);
  return out;
}

test('recursion to a few thousand frames runs at the default stack', { skip, timeout: 120000 }, () => {
  const out = build('deep', 4000);
  const r = spawnSync(process.execPath, ['--no-warnings', join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, `exit ${r.status}: ${String(r.stderr).slice(0, 300)}`);
  assert.equal(String(r.stdout).trim(), '4000');
});

test('past the call-depth limit the program traps with [stack], it does not crash or hang', { skip, timeout: 120000 }, () => {
  const out = build('tooldeep', 10001);
  const r = spawnSync(process.execPath, ['--no-warnings', join(out, 'program.mjs')], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.signal, null, 'a stack trap must not be a signal');
  assert.equal(r.status, 1, `a trapped program exits 1, got ${r.status}`);
  assert.match(String(r.stderr), /\[stack\]|call depth limit/, `expected a [stack] trap, got: ${String(r.stderr).slice(0, 300)}`);
});
