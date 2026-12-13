import test from 'node:test';
import assert from 'node:assert/strict';
import { argon2Reference, crypto as runtimeCrypto } from '../compiler/backend/runtime.js';
import { argon2id } from '../crypto/key/argon2.js';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const rep = (x, n) => new Uint8Array(n).fill(x);
const text = (s) => new TextEncoder().encode(s);
const hex = (b) => Buffer.from(b).toString('hex');
const dir = mkdtempSync(join(tmpdir(), 'ruu-argon-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('bundled Argon2id matches RFC 9106 section 5.3 including secret and associated data', () => {
  const args = { password: rep(1, 32), salt: rep(2, 16), secret: rep(3, 8), ad: rep(4, 12), t: 3, m: 32, p: 4, tagLength: 32 };
  assert.equal(hex(argon2Reference(args)), '0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659');
  assert.deepEqual(argon2Reference(args), argon2id(args));
});

test('non-default passes, memory, lanes and tag length match an independent known answer', () => {
  // Cross-checked with argon2-cffi/libargon2, Argon2id version 19.
  const args = { password: text('password'), salt: text('somesalt'), t: 2, m: 64, p: 2, tagLength: 48 };
  const expected = 'b8f0ac98dba9f4c77759df0a2e71f87a992ca843c637ad87047adcf1f5384edd03f69850bb43812cbb76382412b2d61e';
  assert.equal(hex(argon2Reference(args)), expected);
  assert.equal(hex(argon2id(args)), expected);
  const result = runtimeCrypto['crypto::argon2id']([{ $secret: args.password }, args.salt, 2n, 64n, 2n, 48n]);
  assert.equal(hex(result.$secret), expected);
});

test('memory rounding, multiple passes and both H-prime output paths match the reference', () => {
  for (const [t, m, p, tagLength] of [[1, 8, 1, 4], [2, 37, 3, 65], [3, 32, 2, 96], [1, 16, 1, 1024]]) {
    const args = { password: text('pw'), salt: text('saltsalt'), t, m, p, tagLength };
    assert.deepEqual(argon2Reference(args), argon2id(args), JSON.stringify({t, m, p, tagLength}));
  }
});

test('Argon2id validation messages match before allocating memory', () => {
  const base = { password: text('pw'), salt: text('saltsalt'), t: 1, m: 8, p: 1, tagLength: 32 };
  for (const bad of [{salt:text('short')}, {t:0}, {p:0}, {p:0x1000000}, {m:7}, {m:1048577}, {tagLength:3}, {tagLength:1025}]) {
    let expected;
    try { argon2id({...base, ...bad}); } catch (e) { expected = e.message; }
    assert.ok(expected);
    assert.throws(() => argon2Reference({...base, ...bad}), (e) => e.message === expected);
  }
});

test('compiled Argon2id validation traps match the interpreter including the exact location', () => {
  let i = 0;
  for (const [salt, t, m, p, len] of [['short',1,8,1,32], ['saltsalt',0,8,1,32], ['saltsalt',1,7,1,32], ['saltsalt',1,8,0,32], ['saltsalt',1,8,1,3], ['saltsalt',1,1048577,1,32], ['saltsalt',1,8,1,1025]]) {
    const file = join(dir, `bad${++i}.ruu`), out = join(dir, `build${i}`);
    writeFileSync(file, `fn main() {\n  let pw = crypto::secret_from_bytes(crypto::utf8("pw"));\n  let salt = crypto::utf8("${salt}");\n  let k = crypto::argon2id(pw, salt, ${t}, ${m}, ${p}, ${len});\n}`);
    const run = (...args) => spawnSync(process.execPath, args, {encoding:'utf8'});
    // The interpreter is the dev loop and prints the compiler's warnings (E0228 for the unused
    // 'k' below); the compiled artifact never does, because warnings are a compile-time diagnostic.
    // --no-warn asks the same question of both sides: what does this program do at runtime.
    const interp = run('bin/ruu.js','run','--no-warn',file);
    const build = run('bin/ruu.js','build',file,`--out=${out}`);
    assert.equal(build.status, 0, build.stderr);
    const compiled = run(join(out,'program.mjs'));
    assert.equal(interp.status,1,interp.stderr);
    assert.equal(compiled.status,1,compiled.stderr);
    assert.equal(compiled.stdout,interp.stdout);
    assert.equal(compiled.stderr,interp.stderr);
  }
});
