import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// os::args and os::env are default deny: --cap=args / --cap=env grant them, and a denied call is
// the same located trap on every backend.
const dir = mkdtempSync(join(tmpdir(), 'ruu-cap-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const run = (args, o = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, RUU_CAP_T: 'set', RUU_ZIG: process.env.RUU_ZIG ?? '' }, ...o });
const ENV = join(dir, 'e.ruu'); writeFileSync(ENV, 'fn main() {\n  print("before");\n  print(os::env("RUU_CAP_T") ?? "none");\n}\n');
const ARGS = join(dir, 'a.ruu'); writeFileSync(ARGS, 'fn main() {\n  let a = os::args();\n  print(to_string(len(&a)));\n}\n');
const DENIED_ENV = /e\.ruu:3:\d+: runtime error \[std\] os::env: os::env needs the capability: run with --cap=env \(os::denied\)/;
const DENIED_ARGS = /a\.ruu:2:\d+: runtime error \[std\] os::args: os::args needs the capability: run with --cap=args \(os::denied\)/;
// A built artifact cannot be granted a capability at run time: the only fix is a rebuild, so the
// native binary says so instead of naming a command that would reproduce the same trap.
const DENIED_ENV_BUILT = /e\.ruu:3:\d+: runtime error \[std\] os::env: os::env needs the capability: this binary was built without the capability: rebuild with --cap=env \(os::denied\)/;
const DENIED_ARGS_BUILT = /a\.ruu:2:\d+: runtime error \[std\] os::args: os::args needs the capability: this binary was built without the capability: rebuild with --cap=args \(os::denied\)/;
// A js artifact is a program, not a binary, so it says "this program" and means the same thing.
const DENIED_ENV_BUILT_JS = /e\.ruu:3:\d+: runtime error \[std\] os::env: os::env needs the capability: this program was built without the capability: rebuild with --cap=env \(os::denied\)/;
const DENIED_ARGS_BUILT_JS = /a\.ruu:2:\d+: runtime error \[std\] os::args: os::args needs the capability: this program was built without the capability: rebuild with --cap=args \(os::denied\)/;

test('the interpreter denies by default and grants with --cap', () => {
  let r = run([RUU, 'run', ENV]);
  assert.equal(r.status, 1); assert.equal(r.stdout, 'before\n'); assert.match(r.stderr, DENIED_ENV);
  r = run([RUU, 'run', ARGS]);
  assert.equal(r.status, 1); assert.match(r.stderr, DENIED_ARGS);
  r = run([RUU, 'run', '--cap=env', ENV]); assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout, 'before\nset\n');
  r = run([RUU, 'run', '--cap=args', ARGS, '--', 'x', 'y']); assert.equal(r.stdout, '2\n');
  r = run([RUU, 'run', '--cap=env', ARGS]); assert.equal(r.status, 1, 'env does not grant args');
});
test('a program argument can never grant a capability, and an unknown name is a usage error', () => {
  const r = run([RUU, 'run', ARGS, '--', '--cap=args']);
  assert.equal(r.status, 1); assert.match(r.stderr, DENIED_ARGS);
  const u = run([RUU, 'run', '--cap=bogus', ARGS]);
  assert.equal(u.status, 2); assert.match(u.stderr, /unknown capability 'bogus'/);
});
for (const b of ['js', 'llvm', 'wasm']) {
  test(`${b}: denied by default with the interpreter's trap, granted when built with --cap`, { skip: b !== 'js' && !process.env.RUU_ZIG && 'RUU_ZIG is not set' }, () => {
    const go = (src, flags, tag) => {
      const out = join(dir, `${b}-${tag}`);
      const br = run([RUU, 'build', ...flags, src, `--backend=${b}`, `--out=${out}`]);
      assert.equal(br.status, 0, br.stderr);
      return b === 'llvm' ? spawnSync(join(out, 'program'), { encoding: 'utf8', env: { ...process.env, RUU_CAP_T: 'set' } }) : run([join(out, 'program.mjs')]);
    };
    // Every built artifact prints the rebuild sentence, not the run flag: only the interpreter
    // can be granted a capability at run time. A js artifact says "this program" and a binary
    // says "this binary"; wasm links the same C runtime as llvm, so it prints the same sentence.
    const envRe = b === 'js' ? DENIED_ENV_BUILT_JS : DENIED_ENV_BUILT;
    const argsRe = b === 'js' ? DENIED_ARGS_BUILT_JS : DENIED_ARGS_BUILT;
    let r = go(ENV, [], 'e0');
    assert.equal(r.status, 1); assert.equal(r.stdout, 'before\n'); assert.match(r.stderr, envRe);
    r = go(ARGS, [], 'a0'); assert.equal(r.status, 1); assert.match(r.stderr, argsRe);
    r = go(ENV, ['--cap=env'], 'e1'); assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout, 'before\nset\n');
    r = go(ARGS, ['--cap=args'], 'a1'); assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout, '0\n');
  });
}
