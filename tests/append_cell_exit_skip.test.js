// An append cell is not released on an early exit, and this is the fixture that says why.
//
// emitExitFrees skips appendCell entries (llvm.js 7090) because the cell cannot tell "this value is
// being handed out" from "nobody kept this value": on a return the local's slot may hold exactly the
// block that is leaving the frame. Without the skip the entry falls through to the plain slot free
// and releases that block, so the caller receives a dangling pointer.
//
// Measured by deleting the skip and rebuilding this fixture: the output becomes "[][z]" instead of
// "[3!][z]" - the returned string's header was freed and read back as zero. No allocator flag is
// needed to see it, which is why the assertion below is on the printed value.
//
// The loopcell fixture is the control that stops the zero in `returned` from being an absent feature:
// a normal block end DOES release the cell, so the machinery is live in this build and the missing
// free in `returned` is a decision.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const fixtures = join(here, 'append-cell-exit');

function build(name, fnName) {
  const out = join(mkdtempSync(join(tmpdir(), 'ruu-appcell-')), 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name} build: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3' } });
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const start = ir.indexOf(`@${fnName}(`);
  assert.ok(start > 0, `${name}: the module has @${fnName}`);
  const body = ir.slice(ir.lastIndexOf('define', start), ir.indexOf('\n}', start));
  return { body, out: r.stdout, rc: r.status, err: r.stderr };
}
const plainFrees = (body) => (body.match(/call void @ruu_rt_free\(/g) ?? []).length;
const cellReleases = (body) => (body.match(/call void @ruu_rt_release_local\(/g) ?? []).length;

test('a value handed out of the frame is not freed by the exit drop stack', { timeout: 900000 }, () => {
  const t = build('returned', 'ruuf_tag');
  assert.equal(t.rc, 0, `returned: exits cleanly, got ${t.rc}: ${t.err}`);
  assert.equal(t.out.trim(), '[3!][z]', 'returned: both branches hand out a live block');
  // The property, not just the symptom: the function returns the block it built, so it frees nothing.
  assert.equal(plainFrees(t.body), 0, 'returned: tag frees no block on its way out');

  // Control: the cell machinery is live in this build. A normal block end releases the cell, so the
  // zero above is a decision about the exit path and not a feature that never ran.
  const c = build('loopcell', 'ruuf_main');
  assert.equal(c.rc, 0, `loopcell: exits cleanly, got ${c.rc}: ${c.err}`);
  assert.equal(c.out.trim(), '6', 'loopcell: the lengths are still counted');
  assert.ok(cellReleases(c.body) >= 1, 'loopcell: the loop body releases the append cell');
});
