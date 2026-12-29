// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// The fixtures are committed, so a required gate never depends on a download. The variable still
// wins when it is set, which is how a different model is tried without editing a test.
const FIXTURES = resolve('tests/fixtures/gguf');
function fixture(name, envVar) {
  const fromEnv = process.env[envVar];
  if (fromEnv) return resolve(fromEnv);
  const path = join(FIXTURES, name);
  return existsSync(path) ? path : null;
}
const real = fixture('stories260K.gguf', 'RUU_GGUF_SAMPLE');
const reference = process.env.RUU_LLAMA_TOKENIZE && resolve(process.env.RUU_LLAMA_TOKENIZE);
const root = mkdtempSync(join(tmpdir(), 'ruu-stories-'));
test.after(() => rmSync(root, { force: true, recursive: true }));
const program = resolve('examples/stories-tokenize/main.ruu');
const ruu = resolve('bin/ruu.js');
// llama-tokenize b13171, 88405c1af, --ids with model defaults and no special-text parsing.
const cases = [
  ['Once upon a time, a little fox found a red ball.', [1, 403, 407, 261, 378, 432, 261, 376, 272, 414, 444, 272, 277, 264, 261, 352, 266, 268, 388, 426]],
  ['مرحبا بالعالم 🌍', [1, 410, 220, 136, 219, 180, 219, 176, 219, 171, 219, 170, 410, 219, 171, 219, 170, 220, 135, 219, 188, 219, 170, 220, 135, 220, 136, 410, 243, 162, 143, 144]],
  ['  Hello,   world!', [1, 410, 410, 346, 306, 414, 432, 410, 410, 263, 304, 341, 443]],
  ['two\nlines\tend', [1, 259, 424, 414, 13, 421, 271, 406, 12, 367]],
  ['é e\u0301', [1, 410, 485, 344, 207, 132]],
  ['a a a', [1, 261, 261, 261]],
  ['', [1]],
  ['🐈', [1, 410, 243, 162, 147, 139]],
];
function run(exe, args, cwd, input) {
  const p = spawnSync(exe, args, { cwd, input, encoding: 'utf8', timeout: 110000 });
  assert.ifError(p.error);
  assert.equal(p.status, 0, p.stderr + p.stdout);
  return p.stdout.trim();
}
if (real) {
  assert.equal(createHash('sha256').update(readFileSync(real)).digest('hex'), '270cba1bd5109f42d03350f60406024560464db173c0e387d91f0426d3bd256d');
}
if (real && reference) {
  test('saved IDs match the live llama.cpp reference', () => {
    for (const [text, ids] of cases) {
      const out = run(reference, ['-m', real, '--ids', '--stdin'], dirname(real), text);
      assert.deepEqual(JSON.parse(out), ids, text);
    }
  });
}
for (const b of ['interp', 'js', 'llvm', 'wasm']) {
  const available = b === 'interp' ? { ok: true } : getBackend(b).available();
  test(`stories260K tokenizer matches llama.cpp on ${b}`, { skip: !real ? "no fixture at tests/fixtures/gguf/stories260K.gguf (set RUU_GGUF_SAMPLE to use another model)" : !available.ok && available.reason }, () => {
    const out = join(root, b);
    const cwd = dirname(real);
    const args = [real, ...cases.map(([text]) => text)];
    let result;
    if (b === 'interp') result = run(process.execPath, [ruu, 'run', program, '--cap=args', '--', ...args], cwd);
    else {
      run(process.execPath, [ruu, 'build', program, `--backend=${b}`, `--out=${out}`, '--cap=args'], cwd);
      result = b === 'llvm' ? run(join(out, 'program'), args, cwd)
        : run(process.execPath, ['--no-warnings', join(out, 'program.mjs'), ...args], cwd);
    }
    assert.deepEqual(result.split('\n').map(line => JSON.parse(line)), cases.map(([, ids]) => ids));
  });
}
