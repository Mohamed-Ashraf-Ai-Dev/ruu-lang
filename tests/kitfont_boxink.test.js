// A hug box around text must be the size the same engine draws, at every size.
//
// The defect: the number a kit layout used came from counting code points and multiplying by a
// constant, so an Arabic label measured 16 px at 12 px and 16 px at 64 px. A box that does not
// change with the font size is not a measurement. The fix routes a run with a non-ASCII code
// point through the shaper at the metrics' px, and this test fails without it: the program it runs
// does not build, because kittext::shaped_metrics does not exist.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('../examples/kit-demo-ar/boxink.ruu', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-boxink-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('boxink: a hug box is at least the ink it draws, at every px', () => {
  const r = spawnSync(process.execPath, [ruu, 'run', src], { encoding: 'utf8', timeout: 90000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim().split('\n').pop(), 'ALL PASS', r.stdout.slice(-800));
  // the box changes with the size: the same word at 12 px and at 64 px is not the same width
  const w12 = /ok تم px=12 box=(\d+)/.exec(r.stdout);
  const w64 = /ok تم px=64 box=(\d+)/.exec(r.stdout);
  assert.ok(w12 && w64, r.stdout.slice(-400));
  assert.ok(Number(w64[1]) > Number(w12[1]) * 2, `box did not scale: 12px=${w12[1]} 64px=${w64[1]}`);
});

test('boxink: js backend agrees with the interpreter', () => {
  const out = join(dir, 'js');
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=js', `--out=${out}`], { encoding: 'utf8', timeout: 90000 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 90000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim().split('\n').pop(), 'ALL PASS', r.stdout.slice(-800));
});
