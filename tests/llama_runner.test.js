// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The cached runner must produce exactly the logits the whole-prefix forward produces. A cache that
// changes the answer is not an optimisation, and a tolerance would hide the difference that matters.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const real = process.env.RUU_GGUF_SAMPLE && resolve(process.env.RUU_GGUF_SAMPLE);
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
    skip: !real ? 'set RUU_GGUF_SAMPLE to the official stories260K GGUF' : (!available.ok && available.reason)
  }, () => {
    const cwd = resolve(real, '..');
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
