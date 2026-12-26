// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// reflect::fields::<T>() and reflect::field_types_of::<T>(): the same facts as field_names and
// field_types, but from a TYPE rather than from a value. That is what lets a nested parameter be
// described field by field: the schema builder has a field whose declared type is "Filter" and no
// value of it, so the only thing it can hand the language is the type.
//
// This test is the contract. It is expected to be RED until the four backends read the type
// argument at the call site; the shape it asserts is the shape the library will use.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-reflect-fields-'));
test.after(() => rmSync(dir, { force: true, recursive: true }));

const program = join(dir, 'main.ruu');
writeFileSync(program, [
  'struct Inner {',
  '  a: string,',
  '  b: ?int64,',
  '  c: Vec<string>,',
  '}',
  '',
  'fn main() {',
  '  let names = reflect::fields::<Inner>();',
  '  print("names=" + string::join(names, ","));',
  '  let types = reflect::field_types_of::<Inner>();',
  '  print("types=" + string::join(types, ","));',
  '}',
  '',
].join('\n'));
const cmd = resolve('bin/ruu.js');
const moduleRoot = resolve('compiler/stdruu');

function run(exe, args, cwd) {
  const p = spawnSync(exe, args, { cwd, encoding: 'utf8', timeout: 110000 });
  return { status: p.status, out: `${p.stdout ?? ''}${p.stderr ?? ''}`.trim() };
}

for (const b of ['interp', 'js', 'llvm', 'wasm']) {
  const available = b === 'interp' ? { ok: true } : getBackend(b).available();
  const skip = !available.ok && available.reason;
  test(`reflect::fields::<T>() reports a struct's fields from the type alone on ${b}`, { skip }, () => {
    const out = join(dir, b);
    let r;
    if (b === 'interp') {
      r = run(process.execPath, [cmd, 'run', program, `--module-root=${moduleRoot}`], dir);
    } else {
      const built = run(process.execPath, [cmd, 'build', program, `--backend=${b}`, `--out=${out}`, `--module-root=${moduleRoot}`], dir);
      assert.equal(built.status, 0, built.out);
      r = b === 'llvm'
        ? run(join(out, 'program'), [], dir)
        : run(process.execPath, [join(out, 'program.mjs')], dir);
    }
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /^names=a,b,c$/m, r.out);
    assert.match(r.out, /^types=string,\?int64,Vec<string>$/m, r.out);
  });
}
