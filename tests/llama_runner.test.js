// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The cached runner must produce exactly the logits the whole-prefix forward produces. A cache that
// changes the answer is not an optimisation, and a tolerance would hide the difference that matters.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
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
const work = mkdtempSync(join(tmpdir(), 'ruu-llama-runner-model-'));
test.after(() => rmSync(work, { recursive: true, force: true }));
if (real) copyFileSync(real, join(work, 'model.gguf'));
const app = resolve('examples/llama-runner/main.ruu');
const exe = resolve('bin/ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-runner-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 110000 });
  assert.ifError(r.error);
  assert.equal(r.status, 0, `${cmd} ${args.join(' ')}\n${r.stderr}\n${r.stdout}`);
  return r.stdout;
}

for (const backend of ['interp', 'js', 'llvm', 'wasm']) {
  const available = backend === 'interp' ? { ok: true } : getBackend(backend).available();
  test(`the cached runner matches the whole-prefix forward on ${backend}`, {
    skip: !real ? "no fixture at tests/fixtures/gguf/stories260K.gguf (set RUU_GGUF_SAMPLE to use another model)" : (!available.ok && available.reason)
  }, () => {
    const cwd = work;
    let out;
    if (backend === 'interp') {
      out = run(process.execPath, ['--no-warnings', exe, 'run', app, '--module-root=compiler/stdruu'], cwd);
    } else {
      const build = join(dir, backend);
      run(process.execPath, ['--no-warnings', exe, 'build', app, `--backend=${backend}`, `--out=${build}`, '--module-root=compiler/stdruu'], cwd);
      out = backend === 'llvm' ? run(join(build, 'program'), [], cwd)
        : run(process.execPath, ['--no-warnings', join(build, 'program.mjs')], cwd);
    }
    const m = out.match(/^EQUIV max_abs_diff=(\S+) at=(\d+) kv_bytes=(\d+)$/m);
    assert.ok(m, out);
    assert.equal(Number(m[1]), 0, `max abs diff ${m[1]}`);
    assert.ok(Number(m[3]) > 0, 'the cache holds nothing');
  });
}
