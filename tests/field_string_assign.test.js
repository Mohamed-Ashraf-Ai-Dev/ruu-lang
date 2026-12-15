// gfx's set_label shape: a struct field assigned a string, then the element stored back.
//
// `var l = ui.labels[0]; l.text = text; ui.labels[0] = l;` with a LITERAL text aborted at teardown
// with "free(): invalid pointer" - the element descriptor frees the field at drop, and the field
// held a pointer into .rodata. The assignment now takes its own copy, so the field owns what the
// descriptor frees.
//
// The assertion is the printed value, and it is the half that matters: a fix that made the abort go
// away by copying nothing, or by copying into the wrong slot, still has to print "hello" and the
// same accumulated length at two sizes.
//
// NOT ASSERTED HERE, deliberately: the slope. This assignment still does not free the value it
// replaces, so the copy is retained - measured at 2.00 blocks / 22.0 B per assignment against main's
// 1.00 / 16.0 - and that is the replaced-value free's work, not this test's. Pinning today's number
// would make the fix that removes it look like a regression.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-fieldassign-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('a string field assigned a literal owns it, and the value survives the drop', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this is the only regression guard for the field assignment');
  const d = tempDir();
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'tests/leak-struct-fields/field_string_assign.ruu'), '--backend=llvm', `--out=${join(d, 'out')}`, '--cap=args'], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const run = (n) => {
    const r = spawnSync(join(d, 'out/program'), [String(n)], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3' } });
    assert.equal(r.status, 0, `n=${n} exited ${r.status} - a free of a static literal shows up here: ${r.stdout}${r.stderr}`);
    return r.stdout.trim();
  };
  assert.equal(run(2000), 'acc 10000', `the accumulated length after 2000 assignments: ${run(2000)}`);
  assert.equal(run(4000), 'acc 20000', `the same at 4000: ${run(4000)}`);
});
