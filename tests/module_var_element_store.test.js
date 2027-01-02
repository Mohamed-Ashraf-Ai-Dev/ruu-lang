// A PLACE STORED INTO A MODULE VAR IS COPIED, BECAUSE A MODULE VAR HAS NO DEPTH TO DIE FIRST.
//
// `kept = xs[0]` stored the element's own pointer into the module var, and the element free that
// 4ba793a added then released it under the store. Every rule that copies a borrowed block asks
// diesBefore, and diesBefore answers false before it looks at the source when the destination has no
// depth - which a module var never has. Measured on 2b194165: three runs printed `kept=[<garbage>]`
// where the interpreter printed `kept=[v=7]`; the same store with no clear() printed `kept=[v=7]`,
// which pins the trigger to the element free rather than to the store.
//
// THE CONTROL IS IN THE FIXTURE: it prints `r=1` as well, so a build that dropped the call would
// still be caught, and the interpreter's answer is the source of truth the compiler cannot mutate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'tests/fixtures/module_var/element_into_module_var.ruu');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

test('an element stored into a module var survives the element free', { skip: !zigOk && 'no zig' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-modvar-'));
  dirs.push(d);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `the fixture must build: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
  assert.equal(r.status, 0, `the program must exit 0: ${r.stdout}${r.stderr}`);
  assert.equal(r.stdout.trim(), 'kept=[v=7] r=1', 'the module var must hold a copy of the element, not the element');
});
