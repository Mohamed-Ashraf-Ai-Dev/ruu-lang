// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// llvm coerceForTarget handles an optional target in one place (the second, unreachable
// `want.k === 'opt'` check was removed). Optional values still convert the same way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const cli = new URL('../bin/ruu.js', import.meta.url).pathname;

test('coerceForTarget tests for an optional target once', () => {
  const s = readFileSync(new URL('../compiler/backend/llvm.js', import.meta.url), 'utf8');
  const start = s.indexOf('FnGen.prototype.coerceForTarget = function');
  const body = s.slice(start, s.indexOf('\n};\n', start));
  assert.equal(body.split("want.k === 'opt'").length - 1, 1);
});

test('optional wrapping gives the same output on the interpreter and llvm', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-llvm-opt-'));
  try {
    const file = join(dir, 'o.ruu');
    writeFileSync(file, 'fn pick(a: ?int32) -> int32 { return match a { some(v) => v, none => 7 }; }\nfn main() {\n  let x: ?int32 = 5;\n  let y: ?int32 = none;\n  print(to_string(pick(x)));\n  print(to_string(pick(y)));\n  print(to_string(pick(3)));\n}\n');
    const a = spawnSync(process.execPath, [cli, 'run', file], { encoding: 'utf8' });
    assert.equal(a.status, 0, a.stderr);
    const out = join(dir, 'out');
    const b = spawnSync(process.execPath, [cli, 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
    if (/not available here/.test(b.stderr)) return t.skip('llvm needs zig');
    assert.equal(b.status, 0, b.stderr);
    const exe = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
    assert.equal(exe.stdout, a.stdout);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
