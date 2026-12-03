import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// A crypto trap from the js backend carries the line and column of the call, like the interpreter.
const dir = mkdtempSync(join(tmpdir(), 'js-crypto-trap-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const pos = (s) => (s.match(/:(\d+):(\d+): runtime error (.*)$/m) ?? []).slice(1).join(':');

test('from_hex on bad input traps at the call position on js', () => {
  const src = join(dir, 't.ruu');
  writeFileSync(src, 'fn main() {\n  print(crypto::to_hex(crypto::from_hex("0a0b")));\n  print(crypto::to_hex(crypto::from_hex("abc")));\n}\n');
  const a = spawnSync(process.execPath, ['bin/ruu.js', 'run', src], { encoding: 'utf8' });
  const out = join(dir, 'o');
  const b = spawnSync(process.execPath, ['bin/ruu.js', 'build', src, '--backend=js', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const c = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(c.stdout, a.stdout);
  assert.equal(c.status, a.status);
  assert.equal(pos(a.stderr), '3:24:[crypto] invalid hex string');
  assert.equal(pos(c.stderr), pos(a.stderr));
});
