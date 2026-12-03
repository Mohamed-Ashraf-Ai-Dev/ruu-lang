// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// `pub` in front of `impl`, `module` or `import` is an error, not silently ignored. `pub` on
// the methods inside an impl, and on structs, enums, traits, functions, consts and type aliases,
// still works. The error comes from the parser, so run and build (every backend) stop alike.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-pubimpl-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
// Parse errors are thrown; type errors are diagnostics. Both come back as {code?, message}.
const errs = (s) => {
  try { return checkSource(s).diagnostics.filter((d) => d.severity === 'error'); } catch (e) { return [{ message: e.message, thrown: true }]; }
};

test('pub impl is rejected with a pointer to the methods', () => {
  const e = errs('struct S { v: int32 }\npub impl S { fn get(&self) -> int32 { return self.v; } }\nfn main() {}\n');
  assert.equal(e.length, 1);
  assert.ok(e[0].thrown);
  assert.match(e[0].message, /'pub' cannot be used on an impl block; write pub on each method inside it/);
  assert.match(e[0].message, /^2:1:/);
});

test('pub impl Trait for Type, pub module and pub import are rejected too', () => {
  assert.match(errs('trait T { fn f(&self) -> int32; }\nstruct S { v: int32 }\npub impl T for S { fn f(&self) -> int32 { return 1; } }\nfn main() {}\n')[0].message, /impl block/);
  assert.match(errs('pub module m;\nfn main() {}\n')[0].message, /module declaration/);
  assert.match(errs('pub import std;\nfn main() {}\n')[0].message, /an import/);
});

test('valid uses of pub are unchanged', () => {
  const ok = 'pub struct S { v: int32 }\npub enum E { A }\npub trait T { fn f(&self) -> int32; }\npub const C: int32 = 1;\npub type Id = int32;\nimpl S { pub fn get(&self) -> int32 { return self.v; } fn hidden(&self) -> int32 { return 2; } }\nimpl T for S { fn f(&self) -> int32 { return 3; } }\npub fn main() {}\n';
  assert.deepEqual(errs(ok), []);
});

test('run and build refuse it with the same error', () => {
  const file = join(dir, 'p.ruu');
  writeFileSync(file, 'struct S { v: int32 }\npub impl S { fn get(&self) -> int32 { return self.v; } }\nfn main() { print(to_string(S { v: 1 }.get())); }\n');
  for (const args of [['run', file], ['build', file, `--out=${join(dir, 'o')}`], ['build', file, '--backend=wasm', `--out=${join(dir, 'o2')}`], ['build', file, '--backend=llvm', `--out=${join(dir, 'o3')}`]]) {
    const r = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    assert.notEqual(r.status, 0, args.join(' '));
    if (/not available here/.test(r.stderr)) continue; // llvm and wasm need zig; the parse error is backend independent
    assert.match(r.stderr + r.stdout, /p\.ruu:2:1: error\[E0400\]: 'pub' cannot be used on an impl block/, args.join(' '));
  }
});
