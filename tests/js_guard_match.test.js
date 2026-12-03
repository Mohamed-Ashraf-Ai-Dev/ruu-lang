import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// A match guard that reads its own arm's bindings must compile on js and behave exactly like the
// interpreter: arms in order, a failed guard falls through, a guard runs only after its pattern
// matched, effects and traps land the same.
const dir = mkdtempSync(join(tmpdir(), 'ruu-guard-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
let n = 0;
function both(src) {
  const p = join(dir, `p${n++}.ruu`);
  writeFileSync(p, src);
  const interp = run([RUU, 'run', p]);
  const out = join(dir, `o${n}`);
  const b = run([RUU, 'build', p, '--backend=js', `--out=${out}`]);
  assert.equal(b.status, 0, `js compiles it: ${b.stderr}`);
  const js = run([join(out, 'program.mjs')]);
  assert.equal(js.stdout, interp.stdout, 'stdout');
  assert.equal(js.status, interp.status, 'exit code');
  const at = (t) => (String(t).match(/([^/\\]+:\d+:\d+: runtime error.*)/) ?? [])[1] ?? null;
  assert.equal(at(js.stderr), at(interp.stderr), 'trap position');
  return interp;
}

test('the minimal repro: a guard reading its own binding', () => {
  const r = both('fn b(n: int32) -> string { match n { x if x < 0 => "neg", 0 => "zero", _ => "other" } }\nfn main() { print(b(-4)); print(b(0)); print(b(7)); }');
  assert.equal(r.stdout, 'neg\nzero\nother\n');
});
test('guarded match nested inside guarded match arms (labels must not collide)', () => {
  const r = both(`fn f(a: int32, b: int32) -> string {
  match a {
    x if x > 0 => match b { y if y > x => match y { z if z > 100 => "huge", z => "b bigger " + to_string(z) }, y => "a positive" },
    x => "a not positive",
  }
}
fn main() { print(f(1, 500)); print(f(1, 5)); print(f(3, 2)); print(f(-1, 0)); }`);
  assert.equal(r.stdout, 'huge\nb bigger 5\na positive\na not positive\n');
});
test('guard effects: once per arm tried, in order, none for a non-matching pattern', () => {
  const r = both(`fn probe(n: int32) -> bool { print("guard " + to_string(n)); return n > 1; }
enum E { A(int32), B }
fn main() {
  match E::A(1) { E::A(n) if probe(n) => { print("first"); } E::A(n) if probe(n + 5) => { print("second"); } _ => { print("none"); } }
  match E::B { E::A(n) if probe(n) => { print("never"); } _ => { print("b"); } }
}`);
  assert.equal(r.stdout, 'guard 1\nguard 6\nsecond\nb\n');
});
test('continue and break inside a guarded arm reach the enclosing loop', () => {
  const r = both(`fn main() {
  var i = 0;
  while i < 10 {
    match i {
      v if v == 2 => { i = i + 1; continue; }
      v if v == 5 => { break; }
      v => { print(to_string(v)); }
    }
    i = i + 1;
  }
}`);
  assert.equal(r.stdout, '0\n1\n3\n4\n');
});
test('a guarded match as a value, a returning arm, and a trap inside a guard', () => {
  const r = both(`fn pick(n: int32) -> int32 {
  let r = match n { y if y > 3 => y * 2, y => y };
  match r { z if z > 100 => { return 100; } z => { return z + 1; } }
}
fn main() {
  print(to_string(pick(5)));
  print(to_string(pick(60)));
  let big: int32 = 2147483647;
  match big { n if n + 1 > 0 => { print("no"); } _ => { print("none"); } }
}`);
  assert.equal(r.stdout, '11\n100\n');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /overflow/);
});
test('string, bool and struct-field-free arms with guards', () => {
  const r = both(`fn g(s: string, ok: bool) -> string {
  match s {
    t if ok && t == "a" => "A",
    t if t == "b" => "B",
    t => "other " + t,
  }
}
fn main() { print(g("a", true)); print(g("a", false)); print(g("b", false)); }`);
  assert.equal(r.stdout, 'A\nother a\nB\n');
});
