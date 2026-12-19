// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// reflect::field_types: the static type of every field, in declaration order. The llvm and wasm
// backends decide it from the checked type; the interpreter and the js backend read the same
// declaration out of a table they already carry for field_names. All four must agree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-field-types-'));
test.after(() => rmSync(dir, { force: true, recursive: true }));
const cmd = resolve('bin/ruu.js');
const src = join(dir, 'main.ruu');
writeFileSync(src, [
  'struct WeatherArgs {',
  '  city: string,',
  '  days: int64,',
  '  celsius: bool,',
  '}',
  '',
  'fn main() {',
  '  let a = WeatherArgs { city: "Cairo", days: 3, celsius: true };',
  '  let names = reflect::field_names(a);',
  '  let types = reflect::field_types(a);',
  '  var line = "";',
  '  for i in 0..names.len() { line += names[i] + ":" + types[i] + " "; }',
  '  print("schema " + line);',
  '}',
  '',
].join('\n'));

const run = (exe, args) => spawnSync(exe, args, { cwd: dir, encoding: 'utf8', timeout: 110000 });

for (const b of ['interp', 'js', 'llvm', 'wasm']) {
  const available = b === 'interp' ? { ok: true } : getBackend(b).available();
  const skip = !available.ok && available.reason;
  test(`reflect::field_types on ${b}`, { skip }, () => {
    const out = join(dir, b);
    if (b !== 'interp') assert.equal(run(process.execPath, [cmd, 'build', src, `--backend=${b}`, `--out=${out}`]).status, 0);
    const p = b === 'interp' ? run(process.execPath, [cmd, 'run', src])
      : b === 'llvm' ? run(join(out, 'program'), [])
        : run(process.execPath, ['--no-warnings', join(out, 'program.mjs')]);
    assert.equal(p.status, 0, p.stderr + p.stdout);
    assert.equal(p.stdout.trim(), 'schema city:string days:int64 celsius:bool');
  });
}
