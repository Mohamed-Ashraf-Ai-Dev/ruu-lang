// A DECLARATION NOBODY HAS BROKEN IS A DECLARATION NOBODY KNOWS WORKS. This runs the REAL tool against
// a table whose cap has been broken, because the judge-level tests in tests/leak_verdict.test.js prove
// capVerdict answers correctly and cannot prove the tool ever asks it.
//
// TWO CASES, NOT ONE, and the reason is the history: on 24 Dec a freed row carrying capBytes was
// measured nowhere and judged nowhere, because the expect-freed branch returned before the cap was
// compared. A test that only breaks a BOUNDED row's cap passes on that broken code and would have
// shipped the hole a second time. So the freed row is the case that matters, and the bounded row is
// the control that shows the older path still works.
//
// The tool is run out of a copy of tools/ in a temp directory, with bin, examples, compiler and std
// symlinked back at the repository, so the table can be edited without touching the working tree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, cpSync, symlinkSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

function harnessWithBrokenCap(shape, capText) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-cap-mutation-'));
  for (const d of ['bin', 'examples', 'compiler', 'std', 'package.json']) {
    const src = join(root, d);
    if (existsSync(src)) symlinkSync(src, join(dir, d), d.endsWith('.json') ? 'file' : 'dir');
  }
  cpSync(join(root, 'tools'), join(dir, 'tools'), { recursive: true });
  const table = join(dir, 'tools/leak/shapes.mjs');
  const text = readFileSync(table, 'utf8');
  assert.ok(text.includes(capText), `the table no longer carries ${capText}, so this test is measuring nothing`);
  writeFileSync(table, text.replace(capText, capText.replace(/capBytes: \d+/, 'capBytes: 1')));
  return { dir, shape };
}

function runTool(dir, shape) {
  const r = spawnSync(process.execPath, [join(dir, 'tools/leak-check.mjs'), '--backend=llvm', '--n=10000', `--rows=${shape}`],
    { encoding: 'utf8', env: { ...process.env, RUU_ZIG: process.env.RUU_ZIG || 'zig' } });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

test('a FREED row over its cap reds the real tool - the path that was broken on 24 Dec', () => {
  assert.ok(zigOk, 'zig is missing: this test is the only proof that the real tool judges a FREED row against its cap, and it must not be skipped silently');
  const { dir, shape } = harnessWithBrokenCap('vecint', 'capBytes: 4262');
  const r = runTool(dir, shape);
  assert.equal(r.status, 1, `the tool must exit 1 when a row is over its cap; got ${r.status}\n${r.out.slice(-600)}`);
  assert.match(r.out, /LEAK OVER ITS CAP/, 'the row must be judged by the cap, not by its per-iteration zero');
  assert.match(r.out, /vecint/, 'the failure must name the row');
  assert.match(r.out, /measured 4262 B at n=10000, cap 1 B/, 'the failure must carry the total it read and the cap it judged against');
});

test('a BOUNDED row over its cap reds the real tool - the older path, as the control', () => {
  assert.ok(zigOk, 'zig is missing: this test is the control for the freed case above, and a control that does not run is not a control');
  const { dir, shape } = harnessWithBrokenCap('once-at-module-scope', 'capBytes: 4330');
  const r = runTool(dir, shape);
  assert.equal(r.status, 1, `the tool must exit 1 when a row is over its cap; got ${r.status}\n${r.out.slice(-600)}`);
  assert.match(r.out, /LEAK OVER ITS CAP/);
  assert.match(r.out, /once-at-module-scope/);
  assert.match(r.out, /measured 4330 B at n=10000, cap 1 B/);
});
