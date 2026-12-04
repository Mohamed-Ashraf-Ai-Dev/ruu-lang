// The wasm harness (program.mjs) must never be able to wait for ever, and must never report a
// crashed program as a clean run. Both happened on a hosted runner: a program that printed and
// then stalled inside fd_write looked like a program that printed nothing and hung, and a worker
// killed by a signal exited 0 because node gives an undefined exit code for a signal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getBackend } from '../compiler/backend/index.js';
import { compileFileToIr } from '../compiler/ir/run.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasm = getBackend('wasm');
const zig = process.env.RUU_ZIG;
const skip = zig ? false : 'set RUU_ZIG to a zig binary directory';
const dir = mkdtempSync(join(tmpdir(), 'ruu-harness-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function build(source, name) {
  const prog = join(dir, `${name}.ruu`);
  writeFileSync(prog, source);
  const { optimized } = compileFileToIr(prog);
  const artifact = wasm.emit(optimized);
  const out = join(dir, name);
  mkdirSync(out, { recursive: true });
  for (const f of artifact.files) {
    const p = join(out, f.path);
    writeFileSync(p, f.contents);
  }
  return out;
}

test('the emitted harness bounds every wait it can sit in', { skip }, () => {
  const out = build('fn main() {\n  print("hi");\n}\n', 'guards');
  const src = readFileSync(join(out, 'program.mjs'), 'utf8');
  // A write that stops making progress must become an error, not a spin.
  assert.match(src, /made no progress/, 'fd_write must bound a write that does not advance');
  // The parent must not wait for ever on the worker's stdio after the worker exits.
  assert.match(src, /Promise\.race/, 'the parent must bound its wait for the worker streams');
  // A signal-killed worker must not report success.
  assert.match(src, /typeof code==='number'/, 'a killed worker must not exit 0');
});

test('a megabyte of output through a pipe arrives whole (backpressure, no truncation)', { skip, timeout: 120000 }, () => {
  // 2000 lines of ~500 bytes: the pipe fills, writeSync goes short or EAGAIN, and the harness has
  // to keep going until every byte is out.
  const line = 'x'.repeat(480);
  const out = build(
    'fn main() {\n  var i: int64 = 0;\n  while i < 2000 { print("' + line + '"); i += 1; }\n}\n',
    'bigout',
  );
  const r = spawnSync(process.execPath, ['--no-warnings', join(out, 'program.mjs')], {
    encoding: 'utf8', maxBuffer: 1 << 26,
  });
  assert.equal(r.status, 0, `exit ${r.status}, stderr: ${String(r.stderr).slice(0, 400)}`);
  const lines = String(r.stdout).split('\n').filter(Boolean);
  assert.equal(lines.length, 2000, `expected 2000 lines, got ${lines.length}`);
  assert.ok(lines.every((l) => l.length === 480), 'every line must be whole');
});

test('a program that traps exits nonzero and says why', { skip, timeout: 120000 }, () => {
  // A runtime error is an error, not a silent success: the harness must pass the code through and
  // keep the message on stderr.
  const out = build('fn main() {\n  print("before");\n  print(string::pad_left("x", 30000000, "a"));\n}\n', 'trap');
  const r = spawnSync(process.execPath, ['--no-warnings', join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.notEqual(r.status, 0, 'a trapping program must not exit 0');
  assert.match(String(r.stderr) + String(r.stdout), /too large|out_of_range|trap|out of range/i, 'the failure must name itself');
  assert.match(String(r.stdout), /before/, 'output written before the failure must survive');
});
