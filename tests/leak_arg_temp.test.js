// THE TWO 0.00s HAVE TO BE ASSERTED BY SOMETHING, or they are numbers in a commit message. Both
// fixtures below were measured red at e6477ddf and flat at the fix, and this file is what makes a
// regression red instead of a line someone has to remember to check:
//   if_arg        1.00 block / 24.00 B per call at e6477ddf  (the if-expression's temporary, cloned)
//   str_arg_temp  1.00 block /  6.00 B per call at e6477ddf  (a built string the callee copies)
// Each run's EXIT STATUS is asserted before any number is read, because a program that exits before
// its loop prints a flat line and measures nothing - the trap that made another lane's first cost
// reading look like zero.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/leak-arg-temp');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-argtemp-')); dirs.push(d); return d; };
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
  assert.equal(r.status, 0, `${name}: exited ${r.status}: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}

test('both argument-temporary shapes free what they build', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only guard on the argument-temporary free and must not be skipped');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  for (const name of ['if_arg', 'str_arg_temp']) {
    const a = run(name, 2000, so);
    const b = run(name, 4000, so);
    const blocksPer = (b.blocks - a.blocks) / 2000;
    const bytesPer = (b.bytes - a.bytes) / 2000;
    assert.equal(blocksPer.toFixed(2), '0.00', `${name}: ${blocksPer} blocks per call - the temporary is retained again`);
    assert.equal(bytesPer.toFixed(2), '0.00', `${name}: ${bytesPer} bytes per call - the temporary is retained again`);
  }
});
