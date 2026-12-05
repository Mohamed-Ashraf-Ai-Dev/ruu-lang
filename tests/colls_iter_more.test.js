// colls and iter additions: the rearranging, testing, numeric and iterator helpers added in
// compiler/stdruu/colls.ruu and compiler/stdruu/iter.ruu.
//
// tests/stdruu/colls_iter2.ruu checks every one of them against an exact expected value
// (including the empty-collection and past-the-end cases), so a wrong answer fails here rather
// than drifting. It must print ALL PASS with identical output on the interpreter, js, llvm and
// wasm.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-colls-iter-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ruu = (...a) => spawnSync(process.execPath, ['bin/ruu.js', ...a], { encoding: 'utf8', timeout: 170000, maxBuffer: 1 << 28 });
const nativeOk = getBackend('llvm').available().ok;
const NOISE = /\(node:\d+\)[^\n]*\n|\(Use `node[^\n]*\n/g;
const SRC = 'tests/stdruu/colls_iter2.ruu';

function build(backend) {
  const out = join(dir, `ci-${backend}`);
  const b = ruu('build', SRC, `--backend=${backend}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  return out;
}
const runners = {
  interp: () => ruu('run', SRC),
  js: () => spawnSync(process.execPath, [join(build('js'), 'program.mjs')], { encoding: 'utf8', maxBuffer: 1 << 28 }),
  llvm: () => spawnSync(join(build('llvm'), 'program'), { encoding: 'utf8', maxBuffer: 1 << 28 }),
  wasm: () => spawnSync(process.execPath, ['--no-warnings', join(build('wasm'), 'program.mjs')], { encoding: 'utf8', maxBuffer: 1 << 28 }),
};
const BACKENDS = ['interp', 'js', 'llvm', 'wasm'];
const skipFor = (b) => ((b === 'llvm' || b === 'wasm') && !nativeOk ? 'no zig' : false);
const seen = new Map();

for (const b of BACKENDS) {
  test(`colls_iter2 on ${b}`, { skip: skipFor(b) }, () => {
    const r = runners[b]();
    assert.equal(r.stderr.replace(NOISE, ''), '');
    assert.equal(r.status, 0, r.stdout);
    const out = r.stdout.trim();
    assert.equal(out, 'ALL PASS', out);
    if (!seen.has('interp')) { seen.set('interp', out); return; }
    assert.equal(out, seen.get('interp'), `output differs on ${b}`);
  });
}
