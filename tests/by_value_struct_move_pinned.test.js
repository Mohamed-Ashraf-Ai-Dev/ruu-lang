// The reason a by-value struct parameter may free its own fields is that the CHECKER makes the
// argument a move. The emitter's comment used to say the call site deep-copies a by-value aggregate
// argument, and it does not: maybeClone passes !!v.aliased, so a value read from a plain local is
// copied shallowly and shares every Vec and string field. What keeps the struct-parameter free safe
// is that no program can name the source after the call.
//
// These two programs are the shapes that would expose it, and both must be REFUSED. If either one
// starts to compile, the checker has relaxed the move rule and the struct-parameter exit free at
// compiler/backend/llvm.js (the dropStructParams loop in FnGen.run) becomes a double free of the
// fields the caller still owns. That is why this file exists: it is a pin on a rule that lives in
// another subsystem, and it fails at the moment the reason stops being true.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-structmovepin-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const check = (name, src, code) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const b = spawnSync(process.execPath, [RUU, 'check', file], { encoding: 'utf8' });
  return { b, code };
};

const SRC_READ_AFTER = `struct S { xs: Vec<int64>, tag: int64 }
fn sink(s: S) -> int64 { return s.xs.len() as int64; }
fn main() {
  var v = S { xs: Vec::new(), tag: 3 };
  let n = sink(v);
  print(to_string(n) + to_string(v.tag));
}`;

const SRC_TWICE = `struct S { xs: Vec<int64> }
fn pair(a: S, b: S) -> int64 { return (a.xs.len() + b.xs.len()) as int64; }
fn main() {
  var v = S { xs: Vec::new() };
  print(to_string(pair(v, v)));
}`;

for (const [name, src, code] of [
  ['read_after', SRC_READ_AFTER, 'E0700'],
  ['twice', SRC_TWICE, 'E0701'],
]) {
  test(`a by-value struct argument is a move, and the source is dead (${name}, ${code})`, () => {
    const { b } = check(name, src);
    assert.notEqual(b.status, 0, 'the program must not compile: the move rule is what keeps the struct-parameter free safe');
    assert.match(b.stderr, new RegExp(code), `expected ${code}:\n${b.stderr}`);
  });
}
