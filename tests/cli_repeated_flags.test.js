// A single-valued flag given twice used to keep the first and drop the rest without a word.
//
// On --target that is the flag that decides which phone the artifact runs on: the GPU lane found
// `--target=aarch64-linux-android --target=x86_64-linux-android` building, reporting success and
// producing the arm64 artifact byte for byte, with the second target discarded. This is the same
// silent-drop shape as a flag that cannot take effect, and it gets the same answer: refuse it.
//
// The control is the pair, because either half alone proves nothing: one value builds, two values
// exit non-zero and name both of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin', 'ruu.js');

function build(args) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-repeated-flag-'));
  const file = join(d, 'hello.ruu');
  writeFileSync(file, 'fn main() {\n  print("hi");\n}\n');
  const out = join(d, 'out');
  const r = spawnSync(process.execPath, [ruu, 'build', file, ...args, `--out=${out}`], { cwd: root, encoding: 'utf8' });
  return { ...r, text: String(r.stdout) + String(r.stderr), out };
}

test('a single --target builds, and the artifact is written', () => {
  const r = build(['--backend=js', '--target=html']);
  assert.equal(r.status, 0, r.text);
  assert.match(r.text, /program\.html/);
});

test('two --target flags exit non-zero and name both values', () => {
  const r = build(['--backend=js', '--target=html', '--target=bogus']);
  assert.equal(r.status, 2, `a repeated --target must be refused, got status ${r.status}:\n${r.text}`);
  assert.match(r.text, /--target was given 2 times \(html, bogus\)/);
  assert.match(r.text, /refused rather than silently dropped/);
});

test('the same value twice is still a repeated flag, not a no-op', () => {
  // Two identical values are the same mistake as two different ones: the caller believes the flag
  // is repeatable, and the next edit makes the second value different.
  const r = build(['--backend=js', '--target=html', '--target=html']);
  assert.equal(r.status, 2, r.text);
  assert.match(r.text, /--target was given 2 times \(html, html\)/);
});

test('a repeated --out is refused too, including the -o spelling', () => {
  const r = build(['--backend=js', '--target=html', '--out=/tmp/elsewhere']);
  assert.equal(r.status, 2, r.text);
  assert.match(r.text, /--out was given 2 times/);
});
