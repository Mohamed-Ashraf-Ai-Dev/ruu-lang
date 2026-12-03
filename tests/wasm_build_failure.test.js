import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
// When zig dies while building for wasm (the real case: SIGABRT out of memory on a function with
// 16000 locals), the user gets a located refusal that names the signal and a memory hint, not
// "internal error ... this is a bug in ruu".
const dir = mkdtempSync(join(tmpdir(), 'ruu-wasmfail-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const src = join(dir, 'p.ruu');
writeFileSync(src, 'fn main() { print("hi"); }\n');
function fakeZig(name, body) {
  const f = join(dir, name);
  writeFileSync(f, `#!/bin/sh\nif [ "$1" = version ]; then echo 0.0.0; exit 0; fi\n${body}\n`);
  chmodSync(f, 0o755);
  return f;
}
const build = (zig) => spawnSync(process.execPath, ['bin/ruu.js', 'build', src, '--backend=wasm', `--out=${join(dir, 'out')}`], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: zig, NODE_NO_WARNINGS: '1' } });
test('wasm: a zig killed by a signal is reported with the signal and a memory hint', () => {
  const r = build(fakeZig('zig-abrt', 'kill -ABRT $$'));
  assert.notEqual(r.status, 0);
  const out = r.stderr + r.stdout;
  assert.match(out, /SIGABRT/);
  assert.match(out, /out of memory/);
  assert.match(out, /--backend=llvm/);
  assert.doesNotMatch(out, /internal error|bug in ruu/);
});
test('wasm: a zig that exits non-zero reports the step and its first error lines', () => {
  const r = build(fakeZig('zig-fail', 'echo "boom: bad thing" >&2; exit 3'));
  assert.notEqual(r.status, 0);
  const out = r.stderr + r.stdout;
  assert.match(out, /compiler exit 3/);
  assert.match(out, /boom: bad thing/);
  assert.doesNotMatch(out, /internal error|bug in ruu/);
});
