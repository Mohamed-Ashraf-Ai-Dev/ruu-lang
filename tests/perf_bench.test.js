import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

// The benchmark suite is self-checking: bench/run.mjs cross-checks the RESULT
// checksum of every implementation (ruu interpreter, ruu js backend, Node
// baseline, gcc -O2 C baseline) and exits non-zero on any mismatch or failure.
// --quick keeps the sizes small so this runs in about a minute.
const ROOT = process.cwd();

test('perf suite: every kernel runs on every implementation and checksums agree', { timeout: 300000 }, () => {
  const r = spawnSync(process.execPath, [join(ROOT, 'bench', 'run.mjs'), '--quick'], {
    encoding: 'utf8',
    cwd: ROOT,
    timeout: 280000,
  });
  if (r.status !== 0) {
    console.error(r.stdout);
    console.error(r.stderr);
  }
  assert.equal(r.status, 0, `bench/run.mjs --quick failed:\n${r.stderr}\n${r.stdout}`);
  assert.match(r.stdout, /all checksums agree across implementations/);
  // the results table must carry a row per kernel
  for (const k of ['fib', 'strings', 'json_roundtrip', 'sort_int']) {
    assert.match(r.stdout, new RegExp(`^${k}\\s`, 'm'), `missing table row for ${k}`);
  }
});

test('perf suite: results JSON is written with per-kernel ratios', { timeout: 30000 }, async () => {
  const { readFileSync } = await import('node:fs');
  const rec = JSON.parse(readFileSync(join(ROOT, 'bench', 'results', 'latest.json'), 'utf8'));
  assert.ok(rec.rows.length >= 4, 'expected at least 4 kernel rows');
  for (const row of rec.rows) {
    assert.ok(row.ruu_js_ms > 0, `${row.kernel}: ruu js time recorded`);
    assert.ok(row.node_ms > 0, `${row.kernel}: node time recorded`);
    assert.ok(row.c_ms > 0, `${row.kernel}: C time recorded`);
    assert.ok(row.ruu_interp_ms > 0, `${row.kernel}: interpreter time recorded`);
    assert.ok(row.ratio_js_vs_node > 0, `${row.kernel}: js/node ratio recorded`);
    assert.ok(row.ratio_js_vs_c > 0, `${row.kernel}: js/c ratio recorded`);
  }
});
