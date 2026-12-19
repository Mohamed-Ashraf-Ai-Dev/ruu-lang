// regex spans are BYTE offsets, and the first version of regex::text_of sliced them with
// string::slice, which counts CODE POINTS. On ASCII the two agree, so every test passed; on a match
// that sat after non-ASCII text the slice took the wrong characters and, once the offsets ran past
// the code-point length, answered "" - a capture group that looked like a group that did not take
// part. That is the worst shape a wrong answer has: nothing in the output tells the caller to doubt
// it. This fixture is the one that would have caught it, and it asserts the printed text on each
// backend rather than comparing the two backends to each other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const fixture = new URL('./regex/unicode_slice.ruu', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-regex-u-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function run(backend, name) {
  const out = join(dir, name);
  const env = { ...process.env, RUU_ZIG: ZIG ?? '' };
  const b = spawnSync(process.execPath, [ruu, 'build', fixture, `--backend=${backend}`, `--out=${out}`], { env, encoding: 'utf8', timeout: 300000 });
  assert.equal(b.status, 0, `${backend} build failed:\n${b.stdout}\n${b.stderr}`);
  const entry = backend === 'wasm' ? join(out, 'program.mjs') : join(out, 'program');
  const r = backend === 'wasm'
    ? spawnSync(process.execPath, [entry], { env, encoding: 'utf8', timeout: 120000 })
    : spawnSync(entry, [], { env, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, `${backend} run failed:\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

// "مرحبا 1234 x" is 17 bytes and 12 code points, so every case below crosses the mismatch.
const EXPECTED =
  'span 11..15\n' +
  'group=1234\n' +
  'whole=1234\n' +
  'masked=س#ص#ع#\n' +
  'empty-matches 6\n' +
  'participated=مر absent=false\n' +
  'whole2=مر\n' +
  'one char=[م] bytes=2 len=1\n';

test('regex: a span after non-ASCII text comes back as its text, on the host', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  assert.equal(run('llvm', 'u-llvm'), EXPECTED);
});

test('regex: the same lines on wasm, where the spans come from the same PCRE2', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  assert.equal(run('wasm', 'u-wasm'), EXPECTED, 'wasm output differs from the host');
});
