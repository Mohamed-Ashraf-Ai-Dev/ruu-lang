// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The Q8_0, Q4_0 and F16 block decoders on hand-built blocks, on every backend. A wrong scale
// decode, a wrong nibble order, a wrong sign or a decoder that accepts a partial block turns this
// red with the check's own name in the output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-quant-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const exe = resolve('bin/ruu.js');
const app = resolve('tests/stdruu/quant_blocks.ruu');

const exec = (file, args) => {
  const r = spawnSync(file, args, { encoding: 'utf8', timeout: 110000 });
  assert.ifError(r.error);
  assert.equal(r.status, 0, `${file} ${args.join(' ')}\n${r.stderr}\n${r.stdout}`);
  // The compiler prints progress for a runtime rebuild and warnings from the modules it reads;
  // neither is a failure, so only an error line is.
  const noise = r.stderr.split('\n').filter(l => l.startsWith('ruu: ') || l.includes('warning[') || /^\s*\|/.test(l) || /^\s*\d+ \|/.test(l) || /^\s*\^/.test(l));
  const rest = r.stderr.split('\n').filter(l => !noise.includes(l)).join('\n').trim();
  assert.equal(rest, '');
  return r.stdout.trim();
};
const ruu = (...a) => exec(process.execPath, ['--no-warnings', exe, ...a]);

function run(backend, name) {
  if (backend === 'interp') return ruu('run', app, '--module-root=compiler/stdruu');
  const out = join(dir, name);
  ruu('build', app, `--backend=${backend}`, `--out=${out}`, '--module-root=compiler/stdruu');
  return backend === 'llvm' ? exec(join(out, 'program'), [])
    : exec(process.execPath, ['--no-warnings', join(out, 'program.mjs')]);
}

for (const backend of ['interp', 'js', 'llvm', 'wasm']) {
  const available = backend === 'interp' ? { ok: true } : getBackend(backend).available();
  test(`Q8_0, Q4_0 and F16 block decoding on ${backend}`, { skip: !available.ok && available.reason }, () => {
    assert.equal(run(backend, `quant-${backend}`), 'QUANT PASS');
  });
}

// The before-and-after: the same prompt and the same greedy loop on the F32, Q8_0 and Q4_0 files of
// the same model must produce the same text. Set RUU_GGUF_Q8 and RUU_GGUF_Q4 to the two files
// llama-quantize made from RUU_GGUF_SAMPLE; without them this case is skipped, because a quantised
// file cannot be produced by the compiler.
import { copyFileSync } from 'node:fs';
// The fixtures are committed, so a required gate never depends on a download. The three variables
// still win when they are set, which is how a different model is tried without editing a test.
const FIXTURES = resolve('tests/fixtures/gguf');
function fixture(name, envVar) {
  const fromEnv = process.env[envVar];
  if (fromEnv) return resolve(fromEnv);
  const path = join(FIXTURES, name);
  return existsSync(path) ? path : null;
}
const q8 = fixture('model-q8.gguf', 'RUU_GGUF_Q8');
const q4 = fixture('model-q4.gguf', 'RUU_GGUF_Q4');
const sample = fixture('stories260K.gguf', 'RUU_GGUF_SAMPLE');
const app2 = resolve('examples/gguf-quant-compare/main.ruu');

test('F32, Q8_0 and Q4_0 of one model generate the same text', {
  skip: !sample || !q8 || !q4 ? 'set RUU_GGUF_SAMPLE, RUU_GGUF_Q8 and RUU_GGUF_Q4' : false
}, () => {
  const work = mkdtempSync(join(process.cwd(), 'quant-compare-'));
  try {
    const out = join(work, 'build');
    const files = {};
    for (const [name, src] of [['f32.gguf', sample], ['q8.gguf', q8], ['q4.gguf', q4]]) {
      files[name] = join(work, name);
      copyFileSync(src, files[name]);
    }
    ruu('build', app2, '--backend=llvm', `--out=${out}`, '--module-root=compiler/stdruu', '--cap=args');
    const texts = {};
    const sizes = {};
    for (const name of ['f32.gguf', 'q8.gguf', 'q4.gguf']) {
      const r = spawnSync(join(out, 'program'), [files[name], 'Once upon a time', '16'], { cwd: work, encoding: 'utf8', timeout: 110000 });
      assert.equal(r.status, 0, r.stderr + r.stdout);
      const m = r.stdout.match(/^MODEL .* bytes=(\d+).* text=\[(.*)\]$/m);
      assert.ok(m, r.stdout);
      sizes[name] = Number(m[1]);
      texts[name] = m[2];
    }
    // The quantised files are smaller, and the text is the same, not merely similar.
    assert.ok(sizes['q8.gguf'] < sizes['f32.gguf'] && sizes['q4.gguf'] < sizes['q8.gguf'], JSON.stringify(sizes));
    assert.equal(texts['q8.gguf'], texts['f32.gguf']);
    assert.equal(texts['q4.gguf'], texts['f32.gguf']);
    assert.ok(texts['f32.gguf'].length > 10, texts['f32.gguf']);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
