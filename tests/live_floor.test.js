// The floor of every LIVE number in this project. A Ruu program that allocates nothing of its own
// still reports one live block of 4,096 bytes, because the runtime reserves that block itself. Every
// figure quoted in docs, reports and commit messages is measured against it, so the floor is the
// denominator of the whole family, not a curiosity.
//
// This test does not check a number for its own sake. It checks that the floor has not moved without
// anyone noticing: if the reservation changes size - an extra header word, a different arena
// granularity, another platform's page size - then every old number silently changes meaning and not
// one of them would fail. A reader would compare a new 1 / 8,192 against an old 1 / 4,096 and
// conclude the program started leaking, or the reverse, and the week's measurements would have to be
// re-derived from nothing. The failure message therefore says what it means rather than what it
// found.
//
// bv1's 2 / 4,100 (one live block of a program's own) is the doc's second example and is deliberately
// NOT asserted here: it is a real allocation that will legitimately change when the by-value
// owned-field item lands, and a guard that fails for the right reason is worth ten that fail for a
// good one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const root = new URL('..', import.meta.url).pathname;
const RUU = join(root, 'bin', 'ruu.js');
const shimSrc = join(root, 'tools/leak/mtrack_live.c');
const haveCc = spawnSync('cc', ['--version'], { encoding: 'utf8' }).status === 0;
const dir = mkdtempSync(join(tmpdir(), 'ruu-floor-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// A program that allocates nothing: one print of a static literal.
const SRC = `fn main() {
  print("hi");
}
`;

test('llvm: a program that allocates nothing sits on the runtime floor of 1 block / 4,096 bytes', (t) => {
  if (!haveCc) { t.skip('no cc in this environment'); return; }
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  assert.ok(existsSync(shimSrc), `missing ${shimSrc}`);

  const shim = join(dir, 'mtrack_live.so');
  const c = spawnSync('cc', ['-O0', '-shared', '-fPIC', '-o', shim, shimSrc, '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stderr);

  const file = join(dir, 'floor.ruu');
  writeFileSync(file, SRC);
  const out = join(dir, 'floor');
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);

  const run = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: shim } });
  assert.equal(run.status, 0, run.stderr);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(`${run.stdout ?? ''}${run.stderr ?? ''}`);
  assert.ok(m, `no LIVE line from the program: ${run.stdout}${run.stderr}`);

  assert.deepEqual(
    [Number(m[1]), Number(m[2])],
    [1, 4096],
    `the runtime's fixed reservation moved: an empty program now reports ${m[1]} block(s) / ${m[2]} bytes ` +
    `instead of 1 / 4,096. Every LIVE number in the docs, the reports and the commit messages is measured ` +
    `against the old floor and must be re-read before any of them is quoted again.`,
  );
});
