// A GENERIC FUNCTION WHOSE PARAMETER IS A REFERENCE, CALLED WITH A BARE ARGUMENT.
//
// `fn sort_with<T: Ord>(v: &Vec<T>)` could only be called as `sort_with::<Money>(&v)`: the
// argument's type was unified against the parameter's type NODE, which for `&Vec<T>` is a
// reference, so unification never reached the `Vec<T>` inside it and T was unbound - E0231, "cannot
// infer type parameter T". The borrow that makes the argument a `&` is inserted after inference,
// so the inference pass saw a value where a reference was declared.
//
// Inference now looks through a reference on either side, which is the rule `fits` already applies
// when it accepts a place for a `&T` parameter. What it decides is the TYPE and nothing else: the
// borrow check still runs afterwards, so an immutable place handed to a `&mut` parameter is refused
// exactly as before - the third case here is that refusal, and it is the one that matters, because
// a strip that also waved the borrow through would be a worse bug than the one being fixed.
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

// The argument is written bare - no `&` - which is what a person writes.
const BARE = `import colls;

struct Money { cents: int64 }

impl Ord for Money {
  fn cmp(&self, o: Money) -> int64 { return self.cents - o.cents; }
}

fn main() {
  var v: Vec<Money> = Vec::new();
  v.push(Money { cents: 250 });
  v.push(Money { cents: 100 });
  let s = colls::sort_with(v);
  print(to_string(s[0].cents));
  print(to_string(s[1].cents));
}
`;

test('a bare argument to a reference parameter infers, on the interpreter', () => {
  const p = write('bare.ruu', BARE);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '100\n250');
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`a bare argument to a reference parameter infers on ${backend}`, () => {
    const r = buildAndRun(backend, 'bare', BARE);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '100\n250');
  });
}

// THE BORROW IS STILL CHECKED. The strip decides the type; mutability is decided afterwards, so a
// `let` handed to a `&mut` parameter is refused with the same code and the same position as before.
const MUT_REFUSED = `fn bump<T>(v: &mut Vec<T>, x: T) { v.push(x); }

fn main() {
  let v: Vec<int64> = Vec::new();
  bump(v, 1);
  print(to_string(v.len()));
}
`;

test('an immutable place handed to a &mut parameter is still refused', () => {
  const p = write('mutno.ruu', MUT_REFUSED);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /mutno\.ruu:5:8: error\[E0300\]: cannot borrow as mutable: 'v' is not mutable/);
  assert.equal(r.stdout.trim(), '');
});

test('the same call with a var binding works, and the write lands', () => {
  const p = write('mutyes.ruu', MUT_REFUSED.replace('let v: Vec<int64>', 'var v: Vec<int64>'));
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '1');
});
