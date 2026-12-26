// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The general Llama loader on the reference model: hyperparameters from the file's metadata and
// weights from whatever storage each tensor is in, checked against the same llama.cpp witness the
// staged reference graph uses, on every backend.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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
// The example opens a file named model.gguf in its working directory, so the fixture is staged
// under that name in a temp dir rather than the example being taught a second path.
const work = mkdtempSync(join(tmpdir(), 'ruu-llama-general-'));
test.after(() => rmSync(work, { recursive: true, force: true }));
if (real) copyFileSync(real, join(work, 'model.gguf'));
const known = JSON.parse(readFileSync('tests/fixtures/gguf/stories260k-logits.json', 'utf8'));
const app = resolve('examples/llama-logits/main.ruu');
const exe = resolve('bin/ruu.js');
const skip = !real ? "no fixture at tests/fixtures/gguf/stories260K.gguf (set RUU_GGUF_SAMPLE to use another model)" : false;

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 110000 });
  assert.ifError(r.error);
  assert.equal(r.status, 0, `${cmd} ${args.join(' ')}\n${r.stderr}\n${r.stdout}`);
  return r.stdout;
}

for (const backend of ['interp', 'js', 'llvm', 'wasm']) {
  const available = backend === 'interp' ? { ok: true } : getBackend(backend).available();
  test(`the general Llama loader matches llama.cpp on ${backend}`, { skip: skip || (!available.ok && available.reason) }, () => {
    const cwd = work;
    let out;
    if (backend === 'interp') {
      out = run(process.execPath, ['--no-warnings', exe, 'run', app, '--module-root=compiler/stdruu'], cwd);
    } else {
      const dir = resolve(cwd, `llama-${backend}-build`);
      run(process.execPath, ['--no-warnings', exe, 'build', app, `--backend=${backend}`, `--out=${dir}`, '--module-root=compiler/stdruu'], cwd);
      out = backend === 'llvm'
        ? run(resolve(dir, 'program'), [], cwd)
        : run(process.execPath, ['--no-warnings', resolve(dir, 'program.mjs')], cwd);
    }
    const config = out.match(/^CONFIG embd=(\d+) layers=(\d+) head=(\d+) kv=(\d+) ff=(\d+) rope=(\d+) vocab=(\d+)$/m);
    assert.ok(config, out);
    assert.deepEqual(config.slice(1).map(Number), [64, 5, 8, 4, 172, 8, 512]);
    const line = out.split('\n').find(l => l.startsWith('LOGITS '));
    assert.ok(line, out);
    const got = line.split(' ').slice(1).map(Number);
    assert.equal(got.length, known.logits.length);
    let worst = 0;
    for (let i = 0; i < got.length; i += 1) worst = Math.max(worst, Math.abs(got[i] - known.logits[i]));
    // The same tolerance the staged reference graph uses for the logits stage.
    assert.ok(worst <= 1e-5, `max abs diff ${worst}`);
  });
}
