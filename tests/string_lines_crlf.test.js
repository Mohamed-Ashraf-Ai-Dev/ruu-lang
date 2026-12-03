// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// string::lines drops the \r of a CRLF; split keeps every empty piece; parse_float("-0") keeps
// its sign. Checked on the interpreter, js, llvm and wasm (llvm and wasm skip without zig).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-lines-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const node = (a) => spawnSync(process.execPath, a, { encoding: 'utf8' });

const src = `fn show(v: &Vec<string>) {
  var s = to_string(len(v)) + ":";
  for l in v { s = s + "[" + l + "]"; }
  print(s);
}
fn main() {
  show(&string::lines("a\\r\\nb\\r\\n"));
  show(&string::lines("a\\nb"));
  show(&string::lines("x\\r\\n\\r\\ny\\rz\\n"));
  show(&string::lines("\\r\\n"));
  show(&string::lines("tail\\r"));
  show(&string::lines(""));
  show(&string::split("", ","));
  show(&string::split("a,,b,", ","));
  show(&string::split("", ""));
  for t in ["-0", "-0.0", "0", "+0"] {
    match string::parse_float(t) { Ok(v) => { print(to_string(1.0 / v)); } Err(e) => { print("err"); } }
  }
}
`;
const want = [
  '2:[a][b]', '2:[a][b]', '3:[x][][y\rz]', '1:[]', '1:[tail]', '0:', '1:[]', '4:[a][][b][]', '0:',
  '-Infinity', '-Infinity', 'Infinity', 'Infinity',
].join('\n') + '\n';

test('interpreter output', () => {
  const file = join(dir, 'p.ruu');
  writeFileSync(file, src);
  const r = node([cli, 'run', file]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, want);
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`${backend} matches`, (t) => {
    const file = join(dir, `p_${backend}.ruu`), out = join(dir, backend);
    writeFileSync(file, src);
    const b = node([cli, 'build', file, `--backend=${backend}`, `--out=${out}`]);
    if (/not available here/.test(b.stderr)) return t.skip(`${backend} needs zig`);
    assert.equal(b.status, 0, b.stderr);
    const r = backend === 'llvm' ? spawnSync(join(out, 'program'), { encoding: 'utf8' }) : node([join(out, 'program.mjs')]);
    assert.equal(r.stdout, want);
  });
}
