// TWO THINGS THE VETO OWES: the shape it does not cover, and the cost it charges.
//
// 1. THE ALIAS. fieldStringElementsBuiltHere vetoes when a call is handed the struct or a borrow of
//    it. `var r = &mut b; add(r, "k")` hands a Path instead, so the veto does not fire - and the shape
//    does NOT abort on e6477ddf (measured: exit 0, "n 5", 4 live blocks) because the grant does not
//    fire for it either: the borrowed local keeps the struct out of the element-free rule entirely.
//    That is a measurement, not an argument, so the alias is pinned as a program that must keep
//    running rather than as a known abort.
// 2. THE COST. The veto turns the element free off for a struct whose Vec<string> field is filled only
//    through a callee, which is the ordinary way to fill a field. That shape now retains one string per
//    push: 1.00 block / 13.52 B per iteration at 200 and 2000 iterations on 44ed4e34. It was 0.00
//    before the fix and 0.00 is what an abort costs less than - but a debt needs a number, so the
//    number is pinned here at two n values and a change to it is a red test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/leak-map-values');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-mapcost-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function run(name, n, so) {
  const d = tempDir();
  const src = readFileSync(join(fixtures, `${name}.ruu`), 'utf8').replace('i < 2000', `i < ${n}`);
  const file = join(d, 'main.ruu');
  writeFileSync(file, src);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  // A program that exits before its loop reports a flat line and measures nothing.
  assert.equal(r.status, 0, `${name}: exited ${r.status}: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), stdout: r.stdout };
}

test('a literal pushed through an aliased borrow keeps running', { timeout: 300000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is a crash guard and must not be skipped');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const r = run('alias_borrow_literal', 5, shim());
  assert.match(r.stdout, /n 5/, `unexpected output: ${r.stdout}`);
});

test('the element-free veto costs one string per push, and the number is pinned', { timeout: 300000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only guard on the cost of the veto and must not be skipped');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const a = run('cost_field_through_callee', 200, so);
  const b = run('cost_field_through_callee', 2000, so);
  const blocksPer = (b.blocks - a.blocks) / 1800;
  const bytesPer = (b.bytes - a.bytes) / 1800;
  assert.equal(blocksPer.toFixed(2), '1.00', `blocks per iteration ${blocksPer}: the cost of the veto changed`);
  assert.equal(bytesPer.toFixed(2), '13.52', `bytes per iteration ${bytesPer}: the cost of the veto changed`);
});
