// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The agent module, end to end, on every backend.
//
// The conversation owns its messages and its tools, one client talks to either provider, and the
// loop runs a tool call and continues. Every model reply here is canned JSON and every socket is a
// function the fixture supplies, so the run is deterministic; the transcript underneath makes the
// second half a replay, and the fixture's replay transport refuses to open anything - which is how
// "a replay does not call the model" is a measurement here rather than a claim.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const fixtures = resolve('tests/fixtures/agent');
const source = readFileSync(join(fixtures, 'main.ruu'), 'utf8');

const EXPECTED = [
  'openai headers carry the key: true',
  'openai request tools=true schema=true provider-tag=false',
  'openai recorded: 3 + 4 is 7',
  'openai record sent=2 ran=1 messages=4',
  'openai transcript holds the key: false',
  'openai replayed: 3 + 4 is 7',
  'openai replay sent=0 ran=1 messages=4',
  'openai replay tool saw: ran-once',
  'anthropic headers carry the key: true',
  'anthropic request system=true input_schema=true',
  'anthropic recorded: 3 + 4 is 7',
  'anthropic messages=4 tool saw: ran-once',
  'anthropic replayed: 3 + 4 is 7',
  'anthropic replay sent=0 ran=2',
  'loop guard agent::steps',
].join('\n');

function run(exe, args, cwd) {
  const p = spawnSync(exe, args, { cwd, encoding: 'utf8', timeout: 110000 });
  return { status: p.status, out: `${p.stdout ?? ''}${p.stderr ?? ''}`.trim() };
}

for (const b of ['interp', 'js', 'llvm', 'wasm']) {
  const available = b === 'interp' ? { ok: true } : getBackend(b).available();
  const skip = !available.ok && available.reason;
  test(`an agent run and its replay agree on ${b}`, { skip }, () => {
    const dir = mkdtempSync(join(tmpdir(), `ruu-agent-${b}-`));
    try {
      cpSync(fixtures, dir, { recursive: true });
      const program = join(dir, 'main.ruu');
      writeFileSync(program, source);
      const moduleRoot = resolve('compiler/stdruu');
      let r;
      if (b === 'interp') {
        r = run(process.execPath, [resolve('bin/ruu.js'), 'run', program, `--module-root=${moduleRoot}`], dir);
      } else {
        const out = join(dir, b);
        const built = run(process.execPath, [resolve('bin/ruu.js'), 'build', program, `--backend=${b}`, `--out=${out}`, `--module-root=${moduleRoot}`], dir);
        assert.equal(built.status, 0, built.out);
        r = b === 'llvm'
          ? run(join(out, 'program'), [], dir)
          : run(process.execPath, [join(out, 'program.mjs')], dir);
      }
      assert.equal(r.status, 0, r.out);
      assert.equal(r.out, EXPECTED);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
}
