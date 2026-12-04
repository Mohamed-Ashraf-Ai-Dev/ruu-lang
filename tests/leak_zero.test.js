// The leak check runs a small loop at n and 2n on every backend and reports the memory the loop
// added, per iteration (tools/leak-check.mjs explains the method). This test pins the claim that
// matters for a release: on the native backend, the shapes docs/STABILITY.md says are freed cost
// nothing per iteration, and the tool itself exits 0.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zig = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('freed allocation shapes cost nothing per iteration on the native backend', { skip: !zig || !have('python3'), timeout: 600000 }, () => {
  const r = spawnSync(process.execPath, [join(root, 'tools/leak-check.mjs'), '--n=100000', '--backend=llvm', '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const { rows, threshold } = JSON.parse(r.stdout);
  const byShape = Object.fromEntries(rows.map((x) => [x.shape, x]));
  for (const shape of ['vecint', 'vecgrow', 'string', 'vecstring', 'structstring', 'closurevec']) {
    const row = byShape[shape];
    assert.ok(row && !row.error, `${shape}: ${row && row.error}`);
    assert.ok(row.perIter <= threshold, `${shape} added ${row.perIter.toFixed(1)} B per iteration, over the ${threshold} B allowance`);
  }
  // Every shape must be zero now. The guard against a check that measures nothing is the shape
  // count itself: six shapes, each built and run twice at 100,000 and 200,000 iterations.
});
