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

test('regex: the interpreter and the js backend refuse with rx::unsupported_backend', () => {
  const r = spawnSync(process.execPath, [ruu, 'run', example], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(r.stderr.includes('rx::unsupported_backend'), r.stderr);
  assert.ok(!r.stderr.includes('internal error'), r.stderr);
  const out = join(dir, 'js');
  const b = spawnSync(process.execPath, [ruu, 'build', example, '--backend=js', `--out=${out}`], { encoding: 'utf8', timeout: 120000 });
  assert.equal(b.status, 0, b.stderr);
  const j = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 60000 });
  assert.equal(j.status, 1, j.stdout + j.stderr);
  assert.ok(j.stderr.includes('rx::unsupported_backend'), j.stderr);
});
