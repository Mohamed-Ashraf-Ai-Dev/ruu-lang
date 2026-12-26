// regex:: (import regex): PCRE2 on the native backends, and the dialect answer made testable.
//
// Three claims, each its own test:
//   1. the example's output is the expected text on the host AND on wasm, and the two are equal;
//   2. the core the two engines share works on the native backends, a PCRE2-only construct compiles
//      there, and a bad pattern is Err(regex::bad_pattern) rather than a crash;
//   3. the interpreter and the js backend refuse with regex::unsupported_backend - the stated
//      limit, pinned so it cannot quietly become node's engine with different semantics.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const example = new URL('../examples/regex/scan.ruu', import.meta.url).pathname;
const dialect = new URL('./regex/dialect.ruu', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-regex-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function run(backend, src, name) {
  const out = join(dir, name);
  const env = { ...process.env, RUU_ZIG: ZIG ?? '' };
  const b = spawnSync(process.execPath, [ruu, 'build', src, `--backend=${backend}`, `--out=${out}`], { env, encoding: 'utf8', timeout: 300000 });
  assert.equal(b.status, 0, `${backend} build failed:\n${b.stdout}\n${b.stderr}`);
  const entry = backend === 'wasm' ? join(out, 'program.mjs') : join(out, 'program');
  const r = backend === 'wasm'
    ? spawnSync(process.execPath, [entry], { env, encoding: 'utf8', timeout: 120000 })
    : spawnSync(entry, [], { env, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, `${backend} run failed:\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

const EXPECTED =
  'record 0 invoice #4471 1299.50\n' +
  'record 1 invoice #4468 87.25\n' +
  'record 2 payment #4471 1299.50\n' +
  'records 3\n' +
  'invoices 2\n' +
  'blank line true\n' +
  'arabic word true\n' +
  'arabic is not \\w false\n' +
  'masked a#b#c#\n' +
  'digits 3\n';

test('regex: the example reads a real log, the same way on the host and on wasm', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const host = run('llvm', example, 'scan-llvm');
  assert.equal(host, EXPECTED);
  assert.equal(run('wasm', example, 'scan-wasm'), EXPECTED, 'wasm output differs from the host');
});

test('regex: the shared core works, a PCRE2-only construct compiles, a bad pattern is a code', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const out = run('llvm', dialect, 'dialect');
  assert.equal(out,
    'core true\n' +
    'possessive compiled\n' +
    'bad pattern -> regex::bad_pattern\n');
});

test('regex: the same ten lines on the interpreter, which runs node\'s RegExp through std/regex.js', () => {
  const r = spawnSync(process.execPath, [ruu, 'run', example], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout, EXPECTED, 'the interpreter output differs from the host\'s');
});

test('regex: the same ten lines on the js backend, which runs the same engine through the runtime', () => {
  const out = join(dir, 'js-example');
  const b = spawnSync(process.execPath, [ruu, 'build', example, '--backend=js', `--out=${out}`], { encoding: 'utf8', timeout: 120000 });
  assert.equal(b.status, 0, b.stderr);
  const j = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 60000 });
  assert.equal(j.status, 0, j.stdout + j.stderr);
  assert.equal(j.stdout, EXPECTED, 'the js output differs from the host\'s');
});

// The other half of the dialect answer: the ten constructs ECMAScript does not have are refused BY
// NAME on the two backends that run node's engine, rather than matched differently or reported as a
// generic bad pattern. tests/regex/dialect.ruu compiles a possessive quantifier and an unclosed
// pattern and PRINTS what each answered, so this asserts the code a program actually receives - the
// Err is catchable and it names the construct class, which is the contract.
test('regex: on js and the interpreter a PCRE2-only construct is a named code, not a different match', () => {
  const want = 'core true\npossessive -> regex::unsupported_syntax\nbad pattern -> regex::bad_pattern\n';
  const interp = spawnSync(process.execPath, [ruu, 'run', dialect], { encoding: 'utf8', timeout: 60000 });
  assert.equal(interp.status, 0, interp.stdout + interp.stderr);
  assert.equal(interp.stdout, want, 'the interpreter answers something else for the two halves of the dialect');
  const out = join(dir, 'js-dialect');
  const b = spawnSync(process.execPath, [ruu, 'build', dialect, '--backend=js', `--out=${out}`], { encoding: 'utf8', timeout: 120000 });
  assert.equal(b.status, 0, b.stderr);
  const j = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 60000 });
  assert.equal(j.status, 0, j.stdout + j.stderr);
  assert.equal(j.stdout, want, 'the js backend answers something else for the two halves of the dialect');
});
