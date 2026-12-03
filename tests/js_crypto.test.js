import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The js backend runs the crypto natives through node's crypto module. These tests are the
// proof that it answers exactly what the interpreter answers, vector by vector.
const dir = mkdtempSync(join(tmpdir(), 'ruu-crypto-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function runBoth(src) {
  const p = join(dir, `t${Math.random().toString(36).slice(2)}.ruu`);
  writeFileSync(p, src);
  const interp = spawnSync(process.execPath, ['bin/ruu.js', 'run', p], { encoding: 'utf8' });
  const out = join(dir, `b${Math.random().toString(36).slice(2)}`);
  const build = spawnSync(process.execPath, ['bin/ruu.js', 'build', p, `--out=${out}`], { encoding: 'utf8' });
  const js = build.status === 0
    ? spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' })
    : { stdout: '', stderr: build.stderr, status: build.status };
  return { interp, js };
}

const vectors = readFileSync(join(process.cwd(), 'tests', 'fixtures', 'cryptovec.ruu'), 'utf8');

test('every crypto native gives the same bytes on both backends', () => {
  const { interp, js } = runBoth(vectors);
  assert.equal(interp.status, 0, interp.stderr);
  assert.equal(js.status, 0, js.stderr);
  assert.equal(js.stdout, interp.stdout);
});

test('the digests are the published ones, not just two agreeing answers', () => {
  const { js } = runBoth(vectors);
  const lines = js.stdout.trim().split('\n');
  assert.equal(lines[0], 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'sha256("abc")');
  assert.equal(lines[1], 'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f', 'sha512("abc")');
  assert.equal(lines[2], '3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532', 'sha3-256("abc")');
  assert.ok(js.stdout.includes('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a'), 'ed25519 public key for the RFC 8032 seed');
  assert.ok(js.stdout.includes('f0133729c4163dede81e21cd47839256da58171238c8a0d874397c73b14e1e47'), 'hmac-sha256 of "abc" under the fixed key');
});

function normalise(text) {
  // These examples use random keys and nonces, so the hex differs between runs; everything
  // around it, including every boolean the program prints, has to agree.
  return String(text).replace(/[0-9a-f]{32,}/g, '<hex>');
}

for (const name of ['hash_tool', 'vault']) {
  test(`examples/${name}.ruu runs on both backends`, () => {
    const src = readFileSync(join(process.cwd(), 'examples', `${name}.ruu`), 'utf8');
    const { interp, js } = runBoth(src);
    assert.equal(interp.status, 0, interp.stderr);
    assert.equal(js.status, 0, js.stderr);
    assert.equal(normalise(js.stdout), normalise(interp.stdout));
  });
}

test('argon2id compiles and matches the interpreter on a small memory setting', () => {
  const { interp, js } = runBoth(`fn main() {
    let pw = crypto::secret_from_bytes(crypto::utf8("pw"));
    let salt = crypto::utf8("saltsaltsaltsalt");
    let k = crypto::argon2id(pw, salt, 2, 32, 2, 32);
    unsafe { print(crypto::to_hex(crypto::reveal(k))); }
  }`);
  assert.equal(interp.status, 0, interp.stderr);
  assert.equal(js.status, 0, js.stderr);
  assert.equal(js.stdout, interp.stdout);
  assert.match(js.stdout, /^[0-9a-f]{64}\n$/);
});
