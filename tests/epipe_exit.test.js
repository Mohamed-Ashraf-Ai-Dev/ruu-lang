// A program whose stdout reader goes away must end the way a native program does: exit 141
// (128+SIGPIPE), silently. Before this, every backend exited 0 there, so `prog | head -1`
// reported success while most of the output was thrown away. A closed stderr is not the output
// the reader asked for: that one is ignored and the program keeps running.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const RUU = join(root, 'bin/ruu.js');
const zig = process.env.RUU_ZIG;
const dir = mkdtempSync(join(tmpdir(), 'ruu-epipe-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// Enough lines that the program cannot finish before the reader leaves.
const SPAM = 'fn main() {\n  var i: int64 = 0;\n  while i < 200000 { print("line " + to_string(i)); i += 1; }\n}\n';
const SPAM_ERR = 'fn main() {\n  var i: int64 = 0;\n  while i < 200000 { io::eprint_line("line " + to_string(i)); i += 1; }\n  print("done");\n}\n';

function build(source, name, backend, extra = []) {
  const src = join(dir, `${name}.ruu`);
  writeFileSync(src, source);
  const out = join(dir, name);
  const r = spawnSync(process.execPath, [RUU, 'build', src, `--backend=${backend}`, `--out=${out}`, ...extra], { encoding: 'utf8', timeout: 180000 });
  assert.equal(r.status, 0, `${backend} build failed: ${String(r.stderr).slice(0, 600)}`);
  return out;
}

// Run a command, read one chunk from the chosen stream, then close that stream's pipe.
function closeAfterFirstChunk(cmd, args, which = 'stdout') {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; if (which === 'stdout') child.stdout.destroy(); });
    child.stderr.on('data', (d) => { err += d; if (which === 'stderr') child.stderr.destroy(); });
    const timer = setTimeout(() => { child.kill('SIGKILL'); }, 60000);
    child.on('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal, out, err }); });
  });
}

writeFileSync(join(dir, 'epipe.ruu'), SPAM);

for (const [name, backend, entry] of [
  ['interpreter', 'run', (d) => [process.execPath, [RUU, 'run', join(dir, 'epipe.ruu')]]],
  ['js', 'js', (d) => [process.execPath, [join(d, 'program.mjs')]]],
  ['wasm', 'wasm', (d) => [process.execPath, ['--no-warnings', join(d, 'program.mjs')]]],
]) {
  test(`${name}: a closed stdout exits 141 and says nothing`, { timeout: 300000 }, async () => {
    if (name !== 'interpreter' && !zig) return; // builds need zig; the interpreter does not
    let d = dir;
    if (name !== 'interpreter') d = build(SPAM, `epipe_${name}`, backend);
    const [cmd, args] = entry(d);
    const r = await closeAfterFirstChunk(cmd, args);
    assert.equal(r.signal, null, `killed by ${r.signal}`);
    assert.equal(r.code, 141, `exit ${r.code}; stderr: ${r.err.slice(0, 300)}`);
    assert.equal(r.err, '', 'a closed stdout must not print anything');
    assert.ok(r.out.length > 0, 'the reader got at least the first chunk');
  });
}

test('llvm native: a closed stdout exits 141 and says nothing', { timeout: 300000, skip: zig ? false : 'set RUU_ZIG' }, async () => {
  const d = build(SPAM, 'epipe_llvm', 'llvm');
  const r = await closeAfterFirstChunk(join(d, 'program'), []);
  assert.equal(r.signal, null, `killed by ${r.signal}`);
  assert.equal(r.code, 141, `exit ${r.code}; stderr: ${r.err.slice(0, 300)}`);
  assert.equal(r.err, '', 'a closed stdout must not print anything');
});

// The case above drives EPIPE, which the harness always handled: it was the one code it tested for.
// When the reader goes away mid-write Node can raise ECONNRESET instead, and that reached the
// harness as an ordinary write failure: it printed "harness: the program did not finish: writing to
// fd 1 failed after N bytes: ECONNRESET" and exited 70, so `prog | head -1` on wasm looked like a
// broken program rather than a closed pipe. This drives that code through the compiler's own
// emitted harness - the real program.mjs, with node:fs shimmed - rather than through the kernel,
// which is what made the first version of this check pass with the fix and without it.
test('wasm: a write that fails with ECONNRESET exits 141 like EPIPE', { timeout: 300000 }, async () => {
  const SRC = 'fn main() {\n  print("one");\n  print("two");\n  print("three");\n}\n';
  const d = build(SRC, 'epipe_ecreset', 'wasm');
  const emitted = readFileSync(join(d, 'program.mjs'), 'utf8');
  assert.match(emitted, /from 'node:fs'/, 'the emitted harness imports node:fs, so it can be shimmed');
  writeFileSync(join(d, 'fs-shim.mjs'), [
    "import * as fs from 'node:fs';",
    'export const readFileSync = fs.readFileSync;',
    'export const readSync = fs.readSync;',
    'let writes = 0;',
    'export function writeSync(fd, ...rest) {',
    "  if (fd === 1 && ++writes === 2) { const e = new Error('the reader went away'); e.code = 'ECONNRESET'; throw e; }",
    '  return fs.writeSync(fd, ...rest);',
    '}',
    '',
  ].join('\n'));
  writeFileSync(join(d, 'program-ecreset.mjs'), emitted.replace(/from 'node:fs'/g, "from './fs-shim.mjs'"));
  const r = spawnSync(process.execPath, ['--no-warnings', join(d, 'program-ecreset.mjs')], { encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 141, `exit ${r.status}; stderr: ${String(r.stderr).slice(0, 300)}`);
  assert.equal(r.stderr, '', 'a closed stdout must not print anything');
});

test('wasm: a closed stderr is ignored and the program still finishes', { timeout: 300000 }, async () => {
  const d = build(SPAM_ERR, 'epipe_err', 'wasm');
  const r = await closeAfterFirstChunk(process.execPath, ['--no-warnings', join(d, 'program.mjs')], 'stderr');
  assert.equal(r.code, 0, `exit ${r.code}; stderr: ${r.err.slice(0, 300)}`);
  assert.match(r.out, /done/, 'stdout must still carry the program\'s output');
});
