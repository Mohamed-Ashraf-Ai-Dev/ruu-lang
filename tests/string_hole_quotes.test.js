// A string hole may hold a call with quoted arguments, written either with plain quotes
// ("{f("x")}") or with escaped quotes ("{f(\"x\")}").
import test from 'node:test';
import assert from 'node:assert/strict';
import { lex } from '../compiler/lexer/lexer.js';
import { getBackend } from '../compiler/backend/index.js';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-holeq-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = [
  'fn f(s: string) -> string { return s + "!"; }',
  'fn g(a: string, b: string) -> string { return a + b; }',
  'fn main() {',
  '  print("1 {f(\\"x\\")}");',
  '  print("2 {f("y")}");',
  '  print("3 {g(\\"a}\\", \\"b\\")} end");',
  '  print("4 {len(\\"abc\\")} {len("de")}");',
  '  print("5 {{f(\\"x\\")}}");',
  '}',
  '',
].join('\n');
const expected = '1 x!\n2 y!\n3 a}b end\n4 3 2\n5 {f("x")}\n';

function run(backend) {
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  if (backend === 'interpreted') return spawnSync(process.execPath, [cli, 'run', file], { encoding: 'utf8' });
  const out = join(dir, backend);
  const build = spawnSync(process.execPath, [cli, 'build', file, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  return backend === 'llvm'
    ? spawnSync(join(out, 'program'), [], { encoding: 'utf8' })
    : spawnSync(process.execPath, [join(out, backend === 'js' ? 'program.mjs' : 'program.mjs')], { encoding: 'utf8' });
}

test('the lexer drops the backslash of an escaped quote inside a hole', () => {
  const t = lex('"{f(\\"x\\")}"')[0];
  assert.equal(t.parts.length, 1);
  assert.equal(t.parts[0].expr, 'f("x")');
});

test('an escaped-quote string inside a hole that is never closed is a located error', () => {
  assert.throws(() => lex('"{f(\\"x)}"'), (e) => /unterminated/.test(e.message));
});

test('holes with quoted arguments run on the interpreter and js', () => {
  for (const backend of ['interpreted', 'js']) {
    const r = run(backend);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, expected, backend);
  }
});

test('holes with quoted arguments run on llvm and wasm', (t) => {
  if (!getBackend('llvm').available().ok) return t.skip('Zig unavailable');
  for (const backend of ['llvm', 'wasm']) {
    const r = run(backend);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, expected, backend);
  }
});
