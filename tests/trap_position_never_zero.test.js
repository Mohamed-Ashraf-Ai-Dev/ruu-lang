// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A trap that cannot say where it happened sends the reader looking, and "0:0" is
// indistinguishable from "we do not know".
//
// This is the property, not the instances. Every trap raised while a loop spins has to carry a
// position that is not 0:0, because the next tick that forgets its node will look exactly like the
// one this caught: the per-iteration tick reported the call site, and a test has no call site, so
// it printed 0:0. The instances below are how the property is exercised, not what it says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-trap-position-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// A small budget so the trap lands in about 200 ms instead of five seconds.
const run = (name, src) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'test', file, '--test-steps=1000'], { encoding: 'utf8', timeout: 60000 });
  const fail = r.stdout.split('\n').find((l) => l.startsWith('FAIL ')) ?? '';
  const at = /\s(\d+:\d+): /.exec(fail)?.[1] ?? null;
  return { status: r.status, at, line: fail, out: r.stdout + r.stderr };
};

const CASES = [
  ['loop with an empty body', 'fn test_a() {\n  loop { }\n}\n'],
  ['while with an empty body', 'fn test_a() {\n  while true { }\n}\n'],
  ['loop whose body has work', 'fn test_a() {\n  loop { let x = 1; }\n}\n'],
  ['empty loop after another loop did work', 'fn test_a() {\n  var i = 0;\n  while i < 1 { i = i + 1; loop { } }\n}\n'],
  ['loop with an empty if', 'fn test_a() {\n  loop { if true { } }\n}\n'],
  ['recursion, no loop at all', 'fn deep(n: int64) { deep(n + 1); }\nfn test_a() { deep(0); }\n'],
  ['empty loop inside a bare block', 'fn test_a() {\n  {\n    loop { }\n  }\n}\n'],
  ['empty loop inside a closure', 'fn test_a() {\n  let g = || { loop { } };\n  g();\n}\n'],
  ['loop around a branch that never runs', 'fn test_a() {\n  loop {\n    if false { print("a"); }\n  }\n}\n'],
  ['for with an empty body', 'fn test_a() {\n  for i in 0..1000000000 { }\n}\n'],
  ['while whose body only continues', 'fn test_a() {\n  while true { continue; }\n}\n'],
  ['empty loop with dead code after it', 'fn test_a() {\n  loop { }\n  print("unreachable");\n}\n'],
  ['empty loop in a helper the test calls', 'fn spin() {\n  loop { }\n}\nfn test_a() { spin(); }\n'],
  ['empty loop in a helper called after a print', 'fn spin() {\n  loop { }\n}\nfn test_a() {\n  print("before");\n  spin();\n}\n'],
];

for (const [name, src] of CASES) {
  test(`${name}: the trap carries a position that is not 0:0`, () => {
    const r = run(name.replace(/\W+/g, '_'), src);
    assert.equal(r.status, 1, `expected a failing run: ${r.out}`);
    assert.ok(r.at, `no located FAIL line at all: ${r.out}`);
    assert.notEqual(r.at, '0:0', `the trap printed 0:0: ${r.line}`);
  });
}

// Two positions that were right before this property existed and have to stay right: a while's
// condition and a recursive call are reported by the tick that evaluates them, not by the loop
// tick, so a change that moves these has gone further than it said.
test('a while loop still reports its condition', () => {
  const r = run('while_cond', CASES[1][1]);
  assert.equal(r.at, '2:9', `the while condition moved: ${r.line}`);
});

test('a recursive call still reports the call', () => {
  const r = run('recursion', CASES[5][1]);
  assert.equal(r.at, '1:30', `the recursive call moved: ${r.line}`);
});
