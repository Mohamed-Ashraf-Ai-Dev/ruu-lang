// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A constant used as a match pattern is rejected with a clear message (it used to say
// "an enum variant pattern cannot match int64"). The error comes from the checker, so every
// backend (run, js, llvm, wasm) stops at the same place.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-const-pat-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const bad = 'const LIMIT: int64 = 10;\nfn main() {\n  let x: int64 = 10;\n  match x {\n    LIMIT => { print("ten"); }\n    _ => { print("other"); }\n  }\n}\n';

test('constant as a match pattern gives one clear error', () => {
  const d = checkSource(bad).diagnostics.filter((x) => x.severity !== 'warning');
  assert.equal(d.length, 1);
  assert.equal(d[0].code, 'E0212');
  assert.match(d[0].message, /'LIMIT' is a constant, and a constant cannot be used as a match pattern/);
  assert.doesNotMatch(d[0].message, /enum variant pattern cannot match/);
});

test('every backend refuses it the same way', () => {
  const file = join(dir, 'bad.ruu');
  writeFileSync(file, bad);
  for (const args of [['run', file], ['build', file, `--out=${join(dir, 'o1')}`], ['build', file, '--backend=wasm', `--out=${join(dir, 'o2')}`], ['build', file, '--backend=llvm', `--out=${join(dir, 'o3')}`]]) {
    const r = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    assert.notEqual(r.status, 0, args.join(' '));
    if (/not available here/.test(r.stderr)) continue; // llvm/wasm need zig; the checker error is backend independent
    assert.match(r.stderr + r.stdout, /constant cannot be used as a match pattern/, args.join(' '));
  }
});

test('enum variants, literals, bindings and guards still work', () => {
  const ok = 'enum E { A, B(int32) }\nconst LIMIT: int64 = 10;\nfn f(e: E) -> int32 { match e { A => 0, B(n) => n } }\nfn main() {\n  let x: int64 = 10;\n  match x {\n    n if n == LIMIT => { print("ten"); }\n    _ => { print("other"); }\n  }\n  print(to_string(f(E::B(4))));\n}\n';
  assert.deepEqual(checkSource(ok).diagnostics.filter((x) => x.severity !== 'warning'), []);
  const file = join(dir, 'ok.ruu');
  writeFileSync(file, ok);
  const r = spawnSync(process.execPath, [cli, 'run', file], { encoding: 'utf8' });
  assert.equal(r.stdout, 'ten\n4\n');
});

test('a variant that shares a name with a constant still matches its enum', () => {
  const src = 'const A: int32 = 5;\nenum E { A, B }\nfn main() { let e = E::A; match e { A => print("a"), B => print("b") } }\n';
  assert.deepEqual(checkSource(src).diagnostics.filter((x) => x.severity !== 'warning' && x.code === 'E0212'), []);
});
