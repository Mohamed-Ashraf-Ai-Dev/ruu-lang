// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The local agent end to end: a model read once, tokens generated, one tool described from its
// handler's argument type and called, and the run recorded so a replay reproduces it from the
// transcript alone. The record runs once on the js backend and the transcript is then replayed on
// all four backends, because a replay reads a file and must not depend on the backend that wrote it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// The fixtures are committed, so a required gate never depends on a download. The three variables
// still win when they are set, which is how a different model is tried without editing a test.
const FIXTURES = resolve('tests/fixtures/gguf');
function fixture(name, envVar) {
  const fromEnv = process.env[envVar];
  if (fromEnv) return resolve(fromEnv);
  const path = join(FIXTURES, name);
  return existsSync(path) ? path : null;
}
const real = fixture('stories260K.gguf', 'RUU_GGUF_SAMPLE');
const skip = !real ? 'no fixture at tests/fixtures/gguf/stories260K.gguf (set RUU_GGUF_SAMPLE to use another model)' : false;
// The run's filesystem root is its working directory, so the model and the transcript both live
// inside a scratch directory under the repository root.
const work = mkdtempSync(join(process.cwd(), 'agent-local-'));
test.after(() => rmSync(work, { recursive: true, force: true }));
const exe = resolve('bin/ruu.js');
const app = resolve('examples/agent_local/main.ruu');
const model = join(work, 'model.gguf');
if (real) copyFileSync(real, model);
const TOKENS = '2';

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: work, encoding: 'utf8', timeout: 110000 });
  assert.ifError(r.error);
  assert.equal(r.status, 0, `${cmd} ${args.join(' ')}\n${r.stderr}\n${r.stdout}`);
  return r.stdout;
}
const interp = (...args) => run(process.execPath, ['--no-warnings', exe, 'run', app, '--cap=args', '--', ...args]);
function build(backend) {
  const out = join(work, `build-${backend}`);
  run(process.execPath, ['--no-warnings', exe, 'build', app, `--backend=${backend}`, `--out=${out}`, '--cap=args']);
  return backend === 'llvm' ? join(out, 'program') : join(out, 'program.mjs');
}
function execute(backend, binary, ...args) {
  if (backend === 'interp') return interp(...args);
  if (backend === 'llvm') return run(binary, args);
  return run(process.execPath, ['--no-warnings', binary, ...args]);
}

test('the agent records a three-step run and replays it byte for byte', { skip }, () => {
  const binary = build('js');
  const transcript = join(work, 'run.txt');
  const first = execute('js', binary, 'record', model, transcript, TOKENS);
  const text = readFileSync(transcript, 'utf8');
  const lines = text.trim().split('\n');
  assert.equal(lines.length, 3, text);
  for (const line of lines) assert.equal(line.split('\t').length, 3, line);
  // The tool description is read out of CountArgs: two fields, both required, with their types.
  assert.match(first, /"name":"count_words"/);
  assert.match(first, /"properties":\{"text":\{"type":"string"\},"words":\{"type":"integer"\}\}/);
  assert.match(first, /"required":\["text","words"\]/);
  assert.match(first, /model .*model\.gguf: 1185376 bytes read once, 48 tensors, architecture llama/);
  assert.match(first, /^step 1 model:generate {2}prompt=Once upon a time$/m);
  assert.match(first, /^generated: /m);
  assert.match(first, /^step 2 tool:count_words {2}args=\{"text":"/m);
  assert.match(first, /^TOOL RUN count_words over \d+ bytes$/m);
  assert.match(first, /^tool result: \{"words":\d+\}$/m);
  assert.match(first, /^step 3 model:generate {2}prompt=\{"words":\d+\}$/m);
  assert.match(first, /^RECORDED 3 steps -> /m);
  // The recorded results are the run's own: the tool result counts the generated words.
  const counted = Number(lines[1].split('\t')[2].match(/"words":(\d+)/)[1]);
  assert.ok(counted >= 1, lines[1]);

  // A second recording of the same run writes the same bytes: the model path is deterministic,
  // which is the property the replay depends on.
  const again = join(work, 'run2.txt');
  execute('js', binary, 'record', model, again, TOKENS);
  assert.equal(readFileSync(again, 'utf8'), text);
});

for (const backend of ['interp', 'js', 'llvm', 'wasm']) {
  const available = backend === 'interp' ? { ok: true } : getBackend(backend).available();
  test(`the recorded run replays on ${backend} with no model read and no tool run`, { skip: skip || (!available.ok && available.reason) }, () => {
    const transcript = join(work, 'run.txt');
    if (!readFileSync(transcript, 'utf8')) return; // the recorder test must have written it
    const binary = backend === 'interp' ? null : build(backend);
    const out = execute(backend, binary, 'replay', model, transcript, TOKENS);
    assert.match(out, /^replay: model not read, tool not run, transcript /m);
    assert.match(out, /^generated: /m);
    assert.match(out, /^tool result: \{"words":\d+\}$/m);
    assert.match(out, /^REPLAY MATCH 3 steps, byte-identical, tool not run$/m);
    assert.doesNotMatch(out, /TOOL RUN/);
    assert.doesNotMatch(out, /bytes read once/);
  });
}

test('a replay of a different prompt is refused, not tolerated', { skip }, () => {
  const binary = build('js');
  const out = execute('js', binary, 'diverge', model, join(work, 'run.txt'), TOKENS);
  assert.match(out, /replay::diverged/);
  assert.doesNotMatch(out, /REPLAY MATCH/);
});
