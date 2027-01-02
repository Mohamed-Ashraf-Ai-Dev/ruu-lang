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

// RETARGETED 2 Jan 2027, and this is the test the change was for. It used to assert that the
// interpreter printed E0228, that the artifact could not, and that stripping the warning made the two
// sides equal - which described the defect rather than a property worth having. Now a run prints no
// source warning on either backend, so the two stderr streams are EQUAL UNSTRIPPED: the comparison this
// suite exists for needs no stripper at all. The stripper stays, with its own unit tests above, because
// a message that arrives with a warning in front of it can still come from a build log.
test('end to end: the interpreter stderr and the artifact stderr are equal, unstripped', () => {
  const src = join(dir, 'warn_trap.ruu');
  writeFileSync(src, 'fn main() {\n  let unused = 5;\n  let z = 1 / 0;\n  print(to_string(z));\n}\n');
  const interp = spawnSync(process.execPath, ['bin/ruu.js', 'run', src], { encoding: 'utf8' });
  assert.doesNotMatch(interp.stderr, /warning\[E0228\]/, 'a run must not print a warning about the source text - that is what made the two sides differ');
  const out = join(dir, 'warn_trap_out');
  const b = spawnSync(process.execPath, ['bin/ruu.js', 'build', src, '--backend=js', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  assert.match(b.stderr, /warning\[E0228\]/, 'the build still reports it, which is where a source warning belongs');
  const artifact = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(artifact.status, interp.status);
  assert.equal(artifact.stderr, interp.stderr, 'the two backends now produce the same stderr for the same program, with no stripping');
  assert.match(artifact.stderr, /runtime error \[/, 'and the reason is still in what was compared');
});
