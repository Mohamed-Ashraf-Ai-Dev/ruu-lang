import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// A string compared (== != < >= ...) right after it was built by a concat or to_string is a
// private temporary: the comparison only reads it, so it is freed once the answer is known.
// A string bound to a local (k) is not a temporary and is never freed here. Output equals the
// interpreter's and the IR carries 8 more frees than before (12 -> 20): 2 + 1 + 2 + 1 + 2 operands.
const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
const ruu = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });
const SRC = `fn main() {
  var i = 0; var t = 0;
  while i < 20000 {
    if "a" + to_string(i) == "a" + to_string(i) { t = t + 1; }
    if "a" + to_string(i) != "b" { t = t + 1; }
    if "a" + to_string(i) < "a" + to_string(i + 1) { t = t + 1; }
    if "z" >= "a" + to_string(i) { t = t + 1; }
    let k = "q" + to_string(i);
    if k == "q5" { t = t + 1; }
    if k + "x" == k + "x" { t = t + 1; }
    i += 1;
  }
  print(to_string(t) + " " + k_end());
}
fn k_end() -> string { let k = "e" + to_string(7); if k == "e7" { return k; } return "no"; }
`;
const file = join(tmp('ruu-cmpfree-'), 'main.ruu');
writeFileSync(file, SRC);
const want = ruu('run', file).stdout;
test('interpreter reference', () => { assert.equal(want, '99997 e7\n'); });
for (const be of ['llvm', 'wasm']) {
  const a = getBackend(be).available();
  test(`${be}: same output, 8 compare frees`, a.ok ? {} : { skip: a.reason }, () => {
    const out = join(tmp('ruu-cmpfree-o-'), 'out');
    const b = ruu('build', file, `--backend=${be}`, `--out=${out}`);
    assert.equal(b.status, 0, b.stderr);
    const n = (readFileSync(join(out, 'program.ll'), 'utf8').match(/call void @ruu_rt_free/g) ?? []).length;
    assert.equal(n, 20, `free count ${n}`);
    const run = be === 'llvm' ? spawnSync(join(out, 'program'), { encoding: 'utf8' }) : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
    assert.equal(run.stdout, want);
  });
}
