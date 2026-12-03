import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// A Vec<scalar> local that is only iterated with `for x in v` (plus the whitelisted uses) is
// freed like any other. The loop variable may not shadow it and a range loop is a different
// expression. A body that pushes to v walks a snapshot (the for-snapshot patch), which is freed
// when the loop ends. Output equals the interpreter's; the IR carries 4 frees: sumv() on both
// returns, selfpush() once, and selfpush()'s loop snapshot. shadow() is left to leak.
const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
const ruu = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });
const SRC = "fn sumv(n: int32) -> int32 {\n  var v: Vec<int32> = Vec::new(); v.push(n); v.push(2); v.push(3);\n  var t = 0;\n  for x in v { t += x; if t > 1000 { return -1; } }\n  t\n}\nfn shadow() -> int32 {\n  var v: Vec<int32> = Vec::new(); v.push(1);\n  var t = 0;\n  for v in 0..3 { t += v; }\n  t\n}\nfn selfpush() -> int32 {\n  var v: Vec<int32> = Vec::new(); v.push(1); v.push(2);\n  var t = 0;\n  for x in v { v.push(x); t += x; }\n  t + (v.len() as int32)\n}\nfn main() {\n  var t = 0; var i = 0;\n  while i < 200000 { t += sumv(i % 5); i += 1; }\n  print(to_string(t) + \" \" + to_string(shadow()) + \" \" + to_string(selfpush()));\n}\n";
const file = join(tmp('ruu-fordrop-'), 'main.ruu');
writeFileSync(file, SRC);
test('interpreter reference', () => {
  const r = ruu('run', file);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '1400000 3 7\n');
});
for (const be of ['llvm', 'wasm']) {
  const a = getBackend(be).available();
  test(`${be}: same output, 4 frees`, a.ok ? {} : { skip: a.reason }, () => {
    const out = join(tmp('ruu-fordrop-o-'), 'out');
    const b = ruu('build', file, `--backend=${be}`, `--out=${out}`);
    assert.equal(b.status, 0, b.stderr);
    assert.equal((readFileSync(join(out, 'program.ll'), 'utf8').match(/call void @ruu_rt_vec_free/g) ?? []).length, 4);
    const run = be === 'llvm' ? spawnSync(join(out, 'program'), { encoding: 'utf8' }) : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
    assert.equal(run.stdout, '1400000 3 7\n');
  });
}
