// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A tool description derived from the handler's own argument type: no schema is written beside the
// handler, so there is nothing that can drift from it. The expected JSON is spelled out in full, so
// a change in the derivation reddens this rather than passing quietly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-agent-tool-'));
test.after(() => rmSync(dir, { force: true, recursive: true }));
const program = resolve('examples/agent-tool/main.ruu');
const cmd = resolve('bin/ruu.js');
const EXPECTED = '{"name":"weather","description":"Forecast for a city","parameters":{"type":"object",'
  + '"properties":{"city":{"type":"string"},"days":{"type":"integer"},"celsius":{"type":"boolean"},'
  + '"note":{"type":"string"}},"required":["city","days","celsius"]}}'
  // The second tool: Vec<string> keeps its element type, and the optional is described but not
  // required. Both come from the declaration; nothing here is written beside the handler.
  + '\n' + '{"name":"search","description":"Search for a query in the given tags","parameters":{"type":"object",'
  + '"properties":{"query":{"type":"string"},"tags":{"type":"array","items":{"type":"string"}},'
  + '"limit":{"type":"integer"}},"required":["query","tags"]}}';

const run = (exe, args) => {
  const p = spawnSync(exe, args, { cwd: dir, encoding: 'utf8', timeout: 110000 });
  assert.ifError(p.error);
  assert.equal(p.status, 0, p.stderr + p.stdout);
  return p.stdout.trim();
};

for (const b of ['interp', 'js', 'llvm', 'wasm']) {
  const available = b === 'interp' ? { ok: true } : getBackend(b).available();
  const skip = !available.ok && available.reason;
  test(`a tool description derived from its argument type on ${b}`, { skip }, () => {
    const out = join(dir, b);
    if (b !== 'interp') run(process.execPath, [cmd, 'build', program, `--backend=${b}`, `--out=${out}`]);
    const text = b === 'interp' ? run(process.execPath, [cmd, 'run', program])
      : b === 'llvm' ? run(join(out, 'program'), [])
        : run(process.execPath, ['--no-warnings', join(out, 'program.mjs')]);
    assert.equal(text, EXPECTED);
  });
}
