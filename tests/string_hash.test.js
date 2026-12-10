// string::hash must be one function on every backend, and it must hash bytes.
//
// The four known answers are the published FNV-1a 64 values for the standard offset basis, so this
// pins the fold to something outside this tree. The Arabic assertion is the one that matters for the
// language: the fixture prints the hash of the string's UTF-8 bytes, and the test recomputes what
// the same fold would give over UTF-16 units. A native that hashed codepoints would agree with the
// byte answer for every label in every font and only diverge when two different byte strings shared
// codepoints, so the two must be shown apart here rather than assumed apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./stdruu/string_hash.ruu', import.meta.url).pathname;

const M = (1n << 64n) - 1n;
const basis = 0xcbf29ce484222325n;
function fnv(bytes, seed = basis) {
  let h = seed & M;
  for (const b of bytes) h = ((h ^ BigInt(b)) * 1099511628211n) & M;
  return BigInt.asIntN(64, h);
}
const lines = (out) => Object.fromEntries(String(out).split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));

function run(backend) {
  if (backend === 'interp') {
    const r = spawnSync(process.execPath, [ruu, 'run', src], { encoding: 'utf8' });
    assert.equal(r.status, 0, `interp: ${r.stdout}${r.stderr}`);
    return lines(r.stdout);
  }
  const out = join(mkdtempSync(join(tmpdir(), 'ruu-strhash-')), 'o');
  const b = spawnSync(process.execPath, [ruu, 'build', src, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${backend} build: ${b.stdout}${b.stderr}`);
  const cmd = backend === 'js' ? [process.execPath, [join(out, 'program.mjs')]] : [join(out, 'program'), []];
  const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${backend} run: ${r.stderr}`);
  return lines(r.stdout);
}

test('string::hash answers the published FNV-1a 64 values on every backend', { timeout: 900000 }, () => {
  const arabic = '\u0645\u0631\u062d\u0628\u0627';
  const utf8 = [...Buffer.from(arabic, 'utf8')];
  const utf16units = [];
  for (const ch of arabic) { const c = ch.codePointAt(0); utf16units.push(c & 0xff, (c >> 8) & 0xff); }
  const wantBytes = String(fnv(utf8));
  const wantUnits = String(fnv(utf16units));
  assert.notEqual(wantBytes, wantUnits, 'the two encodings must fold to different values, or this test cannot tell a byte hash from a codepoint hash');

  for (const backend of ['interp', 'js', 'llvm']) {
    const got = run(backend);
    assert.equal(got.empty, '-3750763034362895579', `${backend}: empty string against the published value`);
    assert.equal(got.a, '-5808556873153909620', `${backend}: "a" against the published value`);
    assert.equal(got.abc, '-1792535898324117685', `${backend}: "abc" against the published value`);
    assert.equal(got.foobar, '-8821353812377114648', `${backend}: "foobar" against the published value`);
    assert.equal(got.seeds_differ, '1', `${backend}: two seeds give two values for one string`);
    assert.equal(got.arabic_len, String(utf8.length), `${backend}: byte_len is bytes, not characters`);
    assert.equal(got.arabic_utf8, wantBytes, `${backend}: the Arabic string is hashed as bytes`);
    assert.notEqual(got.arabic_utf8, wantUnits, `${backend}: and not as UTF-16 units`);
  }
});
