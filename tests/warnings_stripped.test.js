// The control for tests/strip_warnings.mjs, in the same tree so it cannot be left behind. Three
// suites compare a built artifact's stderr with the interpreter's, and the interpreter now prints
// the checker's warnings while the artifact cannot. Dropping the warning blocks is what keeps those
// comparisons about behaviour; these tests are what keep the drop from becoming a silencer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { stripWarnings } from './strip_warnings.mjs';

const dir = mkdtempSync(join(tmpdir(), 'ruu-strip-warn-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const BLOCK = [
  "/tmp/p.ruu:3:13: warning[E0228]: 'a' is declared here and never used; remove it, or name it '_a' if that is intended",
  '   |',
  ' 3 | fn main() { let a = f(true); }',
  '   |             ^',
].join('\n');
const TRAP = '/tmp/p.ruu:1:1: runtime error [overflow] integer overflow: 1 does not fit in int8';

test('a warning in front of a message does not change the message', () => {
  assert.equal(stripWarnings(`${BLOCK}\n${TRAP}\n`), `${TRAP}\n`);
  assert.equal(stripWarnings(`${TRAP}\n`), `${TRAP}\n`, 'and a message with no warning is untouched');
});

test('the same warning-free message with a different reason still differs', () => {
  const other = '/tmp/p.ruu:1:1: runtime error [overflow] integer overflow: 1 does not fit in uint8';
  assert.notEqual(stripWarnings(other), stripWarnings(TRAP), 'the stripper must not touch the reason');
  assert.notEqual(stripWarnings(`${BLOCK}\n${other}\n`), stripWarnings(`${BLOCK}\n${TRAP}\n`),
    'nor make two different reasons compare equal once each has a warning in front of it');
});

test('a block for another file and the not-shown count are dropped too', () => {
  const mod = "/tmp/lib/dead.ruu:2:3: warning[E0228]: 'unused' is declared here and never used\n   |\n 2 |   let unused = 1;\n   |   ^";
  const cap = '/tmp/p.ruu: 5 more warnings in this file, not shown; `ruu check /tmp/p.ruu` lists every one';
  assert.equal(stripWarnings(`${mod}\n${cap}\n${TRAP}\n`), `${TRAP}\n`);
});

test('end to end: the interpreter stderr carrying a warning equals the artifact stderr', () => {
  const src = join(dir, 'warn_trap.ruu');
  writeFileSync(src, 'fn main() {\n  let unused = 5;\n  let z = 1 / 0;\n  print(to_string(z));\n}\n');
  const interp = spawnSync(process.execPath, ['bin/ruu.js', 'run', src], { encoding: 'utf8' });
  assert.match(interp.stderr, /warning\[E0228\]/, 'the interpreter prints the warning, which is the thing being dropped');
  const out = join(dir, 'warn_trap_out');
  const b = spawnSync(process.execPath, ['bin/ruu.js', 'build', src, '--backend=js', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const artifact = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(artifact.status, interp.status);
  assert.notEqual(artifact.stderr, interp.stderr, 'unstripped, the two sides differ by the warning alone');
  assert.equal(artifact.stderr, stripWarnings(interp.stderr), 'stripped, they are the same answer');
  assert.match(artifact.stderr, /runtime error \[/, 'and the reason is still in what was compared');
});
