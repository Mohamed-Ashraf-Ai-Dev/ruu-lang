// A call result whose block belongs to a LOCAL, passed by value into a pass-through that returns it,
// then by value into a callee that frees it. Both sides used to claim the block: the callee freed the
// parameter, and the caller freed the local at the end of the block, so the program aborted with
// "free(): double free detected in tcache 2" (rc 134) with no detector and nothing special in the
// environment. The interpreter printed the right answer, so the defect was in the native backend.
//
// The rule that was wrong is the pass-through allowance: a by-value mention of a Vec local is allowed
// because "the callee returns the parameter and never frees it, so nothing left the caller". That is
// true of the pass-through and false one call later, when its result is handed to a callee that does
// free its parameter. The analysis now refuses that shape, which drops the caller's claim and lets the
// single free inside the callee stand.
//
// A double free aborts, so this test needs no detector to be red: the run itself is the assertion.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ZIG = process.env.RUU_ZIG;
if (!ZIG) throw new Error('the pass-through ownership test needs RUU_ZIG (the zig compiler); it is unset');

const dir = mkdtempSync(join(tmpdir(), 'ruu-passthru-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('a pass-through result handed to a callee that frees it is freed once', () => {
  const src = readFileSync(join(root, 'tests/passthru-local/passthru_local.ruu'), 'utf8');
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  const out = join(dir, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', '--emit-ir', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${b.stdout}${b.stderr}`);

  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the program aborted (${r.status}), which is the double free this test exists for: ${r.stderr}`);
  assert.equal(r.stdout.trim(), 'acc 12000.0', 'the answer changed: a free of the wrong block removes a leak and changes the result');

  // And the caller must not claim the block at all: the only free is the one inside the callee.
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const at = ir.indexOf('define void @ruuf_main');
  const body = ir.slice(at, ir.indexOf('\ndefine ', at + 10));
  const frees = (body.match(/call void @ruu_rt_vec_free\(/g) ?? []).length;
  assert.equal(frees, 0, `main still frees a Vec block the callee owns (${frees} vec_free sites): both sides claim it`);
});
