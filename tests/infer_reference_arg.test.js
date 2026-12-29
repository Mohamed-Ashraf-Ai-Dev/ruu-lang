// A GENERIC FUNCTION WHOSE PARAMETER IS A REFERENCE, CALLED WITH A BARE ARGUMENT.
//
// `colls::first(v)` was refused - "cannot infer type parameter T of 'colls::first'; add a type
// annotation or give it explicitly" - because the argument's type was unified against the
// parameter's type NODE, and for a parameter written `&Vec<T>` that node is a reference, so
// unification never reached the `Vec<T>` inside it and T stayed unbound. The borrow that turns the
// argument into a `&` is inserted after inference, so inference was looking at a value where the
// declaration said reference. Every generic function whose only parameter is a reference had the
// same problem, in the library and in a program's own code.
//
// Inference now looks through a reference on either side, which is the rule `fits` already applies
// when it accepts a place for a `&T` parameter. What it decides is the TYPE and nothing else: the
// borrow check still runs afterwards, so an immutable place handed to a `&mut` parameter is refused
// exactly as before - the last two cases here are that refusal and its counterpart, and they matter
// most, because a strip that also waved the borrow through would be a worse bug than the one fixed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(root, 'tests', '.infer-reference-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const write = (name, src) => { const p = join(dir, name); writeFileSync(p, src); return p; };

const buildAndRun = (backend, name, prog) => {
  if (backend === 'llvm' && !process.env.RUU_ZIG) {
    assert.fail(`llvm did not run: RUU_ZIG is not set, so this case would pass without testing the backend it names`);
  }
  const p = write(`${name}.ruu`, prog);
  const out = join(dir, `out-${name}-${backend}`);
  const b = spawnSync(process.execPath, [ruu, 'build', p, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
  assert.equal(b.status, 0, b.stderr);
  const cmd = backend === 'llvm' ? [join(out, 'program'), []] : [process.execPath, [join(out, 'program.mjs')]];
  return spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 240000, cwd: dir });
};

// A LIBRARY FUNCTION THAT ALREADY EXISTED: `colls::first<T>(v: &Vec<T>) -> ?T`, written bare.
const BARE = `import colls;

fn main() {
  var v: Vec<int64> = Vec::new();
  v.push(7);
  v.push(9);
  let a = colls::first(v);
  print(to_string(core::unwrap(a)));
  let b = colls::last(v);
  print(to_string(core::unwrap(b)));
}
`;

test('a bare argument to a reference parameter infers, on the interpreter', () => {
  const p = write('bare.ruu', BARE);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '7\n9');
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`a bare argument to a reference parameter infers on ${backend}`, () => {
    const r = buildAndRun(backend, 'bare', BARE);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '7\n9');
  });
}

// THE SAME SHAPE IN A PROGRAM'S OWN CODE, with the element type coming from the Vec rather than
// from an argument: `second(v)` has nothing but the reference to infer T from.
const OWN = `fn second<T>(v: &Vec<T>) -> ?T { return v[1]; }

fn main() {
  var names: Vec<string> = Vec::new();
  names.push("a");
  names.push("b");
  print(core::unwrap(second(names)));
}
`;

test("a program's own generic function infers T from the Vec it is handed", () => {
  const p = write('own.ruu', OWN);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'b');
});

// THE BORROW IS STILL CHECKED. The strip decides the type; mutability is decided afterwards, so a
// `let` handed to a `&mut` parameter is refused with the same code and the same position as before.
const MUT = `fn bump<T>(v: &mut Vec<T>, x: T) { v.push(x); }

fn main() {
  let v: Vec<int64> = Vec::new();
  bump(v, 1);
  print(to_string(v.len()));
}
`;

test('an immutable place handed to a &mut parameter is still refused', () => {
  const p = write('mutno.ruu', MUT);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /mutno\.ruu:5:8: error\[E0300\]: cannot borrow as mutable: 'v' is not mutable/);
  assert.equal(r.stdout.trim(), '');
});

test('the same call with a var binding works, and the write lands', () => {
  const p = write('mutyes.ruu', MUT.replace('let v: Vec<int64>', 'var v: Vec<int64>'));
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '1');
});
