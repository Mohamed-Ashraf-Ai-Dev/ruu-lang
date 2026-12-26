// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-gguf-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const sample = 'version=3\narchitecture=test\nalignment=32\nmetadata=2\ntensor_count=1\ndata_offset=192\n' +
  'kv general.architecture type=8\nkv tokenizer.ggml.tokens type=9\ntensor weight 2x3 type=0 offset=192\nvocab=2\nfirst_token_hex=61';
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const str = s => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)]);
const metadata = Buffer.concat([
  Buffer.from('GGUF'), u32(3), u64(1), u64(2),
  str('general.architecture'), u32(8), str('test'),
  str('tokenizer.ggml.tokens'), u32(9), u32(8), u64(2), str('a'), str('é'),
  str('weight'), u32(2), u64(2), u64(3), u32(0), u64(0),
]);
const padded = Buffer.concat([metadata, Buffer.alloc(192 - metadata.length), Buffer.alloc(6 * 4)]);
const badMagic = Buffer.from(padded); badMagic[0] = 0;
const badVersion = Buffer.from(padded); badVersion.writeUInt32LE(2, 4);
const badCount = Buffer.from(padded); badCount.writeBigUInt64LE(0xffffffffffffffffn, 8);
const badOffset = Buffer.from(padded); badOffset.writeBigUInt64LE(1n, metadata.length - 8);
const nul = Buffer.from(padded);
const tokAt = nul.indexOf(Buffer.from('tokenizer.ggml.tokens')) + Buffer.byteLength('tokenizer.ggml.tokens') + 4 + 4 + 8 + 8;
nul[tokAt] = 0;
const cases = [
  ['raw_nul', nul, sample.replace('first_token_hex=61', 'first_token_hex=00')],
  ['valid', padded, sample],
  ['magic', badMagic, 'gguf::magic'],
  ['version', badVersion, 'gguf::version'],
  ['counts', badCount, 'gguf::limit'],
  ['truncated', metadata.subarray(0, metadata.length - 1), 'gguf::truncated'],
  ['offset', badOffset, 'gguf::offset'],
  ['payload_missing', padded.subarray(0, 192), 'gguf::offset'],
];
for (const [name, data] of cases) writeFileSync(join(dir, name + '.gguf'), data);
// The fixtures are committed, so a required gate never depends on a download. The variable still
// wins when it is set, which is how a different model is tried without editing a test.
const FIXTURES = resolve('tests/fixtures/gguf');
function fixture(name, envVar) {
  const fromEnv = process.env[envVar];
  if (fromEnv) return resolve(fromEnv);
  const path = join(FIXTURES, name);
  return existsSync(path) ? path : null;
}
const real = fixture('stories260K.gguf', 'RUU_GGUF_SAMPLE');
const gpt = process.env.RUU_GGUF_GPT2_VOCAB && resolve(process.env.RUU_GGUF_GPT2_VOCAB);
const cmd = resolve('bin/ruu.js');
const program = resolve('examples/gguf-inspect/main.ruu');
function run(exe, args, cwd = dir) {
  const p = spawnSync(exe, args, { cwd, encoding: 'utf8', timeout: 110000 });
  assert.ifError(p.error);
  assert.equal(p.status, 0, p.stderr + p.stdout);
  return p.stdout.trim();
}
let realFirst;
let gptFirst;
for (const b of ['interp', 'js', 'llvm', 'wasm']) {
  const available = b === 'interp' ? { ok: true } : getBackend(b).available();
  test(`GGUF metadata and invalid input on ${b}`, { skip: !available.ok && available.reason }, () => {
    const out = join(dir, b);
    if (b !== 'interp') run(process.execPath, [cmd, 'build', program, `--backend=${b}`, `--out=${out}`, '--cap=args']);
    const inspect = (path, cwd) => b === 'interp'
      ? run(process.execPath, [cmd, 'run', program, '--cap=args', '--', path], cwd)
      : b === 'llvm' ? run(join(out, 'program'), [path], cwd)
      : run(process.execPath, ['--no-warnings', join(out, 'program.mjs'), path], cwd);
    for (const [name, , expected] of cases) assert.equal(inspect(name + '.gguf'), expected, name);
    if (real) {
      assert.ok(existsSync(real));
      const cwd = resolve(real, '..');
      const output = inspect(real, cwd);
      assert.match(output, /version=3\narchitecture=llama\nalignment=32\nmetadata=19\ntensor_count=48\ndata_offset=14176/);
      assert.match(output, /tensor token_embd\.weight 64x512 type=0/);
      assert.equal(output.split('\n').filter(line => line.startsWith('tensor ')).length, 48);
      assert.match(output, /tokenizer=llama\nbos_token_id=1\nvocab=512\nfirst_token_hex=3c756e6b3e$/);
      if (realFirst === undefined) realFirst = output;
      else assert.equal(output, realFirst, 'the full real header must agree byte-for-byte');
    }
    if (gpt) {
      assert.ok(existsSync(gpt));
      const output = inspect(gpt, resolve(gpt, '..'));
      assert.match(output, /tokenizer=gpt2\nbos_token_id=50256\nvocab=50257\nfirst_token_hex=21\nmerges=50000$/);
      if (gptFirst === undefined) gptFirst = output;
      else assert.equal(output, gptFirst, 'the full vocabulary header must agree byte-for-byte');
    }
  });
}
