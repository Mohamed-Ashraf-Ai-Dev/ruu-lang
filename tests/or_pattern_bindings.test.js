// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Or-pattern alternatives must bind the same names at the same types; mismatches are E0102.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
const run = (cmd, body) => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-orp-'));
  const f = join(d, 'p.ruu');
  writeFileSync(f, `enum K { C(int32), D(int64), E(int32) }\nfn h(k: K) -> int32 { match k { ${body} } }\nfn main() { print(to_string(h(K::C(1)))); }\n`);
  const r = spawnSync('node', ['bin/ruu.js', cmd, f], { encoding: 'utf8' });
  return { status: r.status, out: r.stdout + r.stderr };
};
test('same names and types are accepted', () => {
  const r = run('run', 'C(v) | E(v) => { return v; }, D(w) => { return 0; }');
  assert.equal(r.status, 0, r.out);
  assert.equal(r.out.trim(), '1');
});
test('different types are rejected with E0102', () => {
  const r = run('check', 'C(v) | D(v) => { return 1; }, E(x) => { return 2; }');
  assert.notEqual(r.status, 0);
  assert.match(r.out, /E0102.*different types/);
});
test('different names are rejected with E0102', () => {
  const r = run('check', 'C(v) | E(x) => { return 1; }, D(y) => { return 2; }');
  assert.notEqual(r.status, 0);
  assert.match(r.out, /E0102/);
});
test('a binding that shadows an outer variable is reported once, with no cascade', () => {
  const r = run('check', 'C(v) | E(v) => { return v; }, D(w) => { return 0; }').out;
  assert.ok(!/E0102/.test(r));
  const d = mkdtempSync(join(tmpdir(), 'ruu-orp-'));
  const f = join(d, 'p.ruu');
  writeFileSync(f, 'enum E { A(int32), B(int32) }\nfn f(e: E) -> int32 { var v = 9; match e { E::A(v) | E::B(v) => { return v; } } }\nfn main() { print(to_string(f(E::A(1)))); }\n');
  const out = spawnSync('node', ['bin/ruu.js', 'check', f], { encoding: 'utf8' });
  const lines = (out.stdout + out.stderr).split('\n').filter((l) => /error\[/.test(l));
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /E0102/);
});
