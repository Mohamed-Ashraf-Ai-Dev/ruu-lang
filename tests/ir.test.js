import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { runSource, runFile, loadFile, Trap } from '../compiler/interpreter/interpreter.js';
import { compileIr } from '../compiler/ir/lower.js';
import { optimize } from '../compiler/ir/optimize.js';
import { printIr } from '../compiler/ir/print.js';
import { runIrFile } from '../compiler/ir/run.js';

const run = (src) => { const out = []; runSource(src, { out: (s) => out.push(s) }); return out; };
const main = (body) => `fn main() { ${body} }`;

// Compiles a source string all the way to optimized IR.
function ir(src) {
  const r = loadFile(writeTemp(src));
  assert.equal(r.ok, true, r.diagnostics.map((d) => d.message).join('; '));
  const unit = compileIr(r.program, r.env);
  const opt = optimize(unit);
  return { raw: printIr(unit.program), text: printIr(opt.program), stats: opt.stats, unit, opt };
}

const dirs = [];
function writeTemp(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-ir-'));
  dirs.push(dir);
  const p = join(dir, 'main.ruu');
  writeFileSync(p, src);
  return p;
}
process.on('exit', () => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

test('constant folding: an operator tree of literals becomes one literal', () => {
  const r = ir(main('print(to_string(2 * 3 + 1));'));
  assert.match(r.raw, /\(2 \* 3\)/);
  assert.doesNotMatch(r.text, /\* 3/);
  assert.match(r.text, /7/);
  assert.equal(r.stats.folded, 2);
});

test('constant folding keeps exact decimal behaviour', () => {
  // Decimals are left to the interpreter: their exact representation lives there.
  const src = main('print(to_string(0.1d + 0.2d));');
  assert.deepEqual(run(src), ['0.3']);
  const r = ir(src);
  assert.deepEqual(r.stats.folded, 0);
});

test('constant propagation replaces reads of an immutable literal binding', () => {
  const r = ir(main('let a = 5; print(to_string(a + 1));'));
  assert.ok(r.stats.propagated >= 1);
  assert.match(r.text, /6/);
});

test('propagation does not touch a binding that is assigned somewhere', () => {
  const r = ir(main('var a = 5; a = 6; print(to_string(a));'));
  assert.equal(r.stats.propagated, 0);
  assert.match(r.text, /var a/);
});

test('dead code elimination removes unreachable statements and unused bindings', () => {
  const r = ir(`fn f() -> int32 { return 1; print("never"); } ` + main('let unused = 42; print(to_string(f()));'));
  assert.equal(r.stats.droppedStatements, 1);
  assert.ok(r.stats.droppedBindings >= 1);
  assert.doesNotMatch(r.text, /never/);
});

test('a binding whose initialiser can have an effect is kept', () => {
  const r = ir(main('let x = to_string(1); print("done");'));
  assert.equal(r.stats.droppedBindings, 0);
});

test('if on a constant condition collapses to the branch that runs', () => {
  const r = ir(main('if false { print("a"); } else { print("b"); }'));
  assert.equal(r.stats.branches, 1);
  assert.doesNotMatch(r.text, /"a"/);
  assert.match(r.text, /"b"/);
});

test('while false is removed', () => {
  const r = ir(main('while false { print("a"); } print("b");'));
  assert.equal(r.stats.loops, 1);
  assert.doesNotMatch(r.text, /"a"/);
});

test('a fold that would trap is not folded, so the trap still happens', () => {
  const src = main('let big: int64 = 9223372036854775807; let over = big + 1; print(to_string(over));');
  assert.throws(() => run(src), (e) => e instanceof Trap && e.kind === 'overflow');
  const r = ir(src);
  assert.equal(r.stats.folded, 0, 'an overflowing fold must be left for the runtime');
});

test('the IR names the target of every call', () => {
  const r = ir(`
    struct P { x: int32 }
    impl P { fn get(&self) -> int32 { return self.x; } }
  ` + main('let p = P { x: 1 }; print(to_string(p.get())); print(to_string(len("ab")));'));
  assert.match(r.text, /method:P::get/);
  assert.match(r.text, /builtin:len/);
  assert.match(r.text, /builtin:print/);
});

test('the IR carries closure captures and loop kinds', () => {
  const r = ir(main('var n = 1; let f = || { n += 1; }; f(); for i in 0..3 { print(to_string(i)); }'));
  assert.match(r.text, /captures: n/);
  assert.match(r.text, /\[range\]/);
});

test('the IR has no Paren nodes and every expression keeps its type', () => {
  const r = ir(main('let a: int64 = (1 + 2) * 3; print(to_string(a));'));
  assert.doesNotMatch(r.raw, /Paren/);
  assert.match(r.raw, /3:int64/);
});

// ---- the IR runs, and agrees with the AST interpreter ----

const EXAMPLES = ['fib', 'interest', 'shapes', 'shapes2', 'vec', 'generics', 'vault', 'bank'];

test('every example behaves the same through the IR pipeline', () => {
  for (const name of EXAMPLES) {
    const path = new URL(`../examples/${name}.ruu`, import.meta.url).pathname;
    const astOut = [], irOut = [];
    let astErr = null, irErr = null;
    try { runFile(path, { out: (s) => astOut.push(s) }); } catch (e) { astErr = e; }
    try { runIrFile(path, { out: (s) => irOut.push(s) }); } catch (e) { irErr = e; }
    assert.deepEqual(irOut, astOut, `output of ${name} differs between AST and IR`);
    assert.equal(irErr?.message ?? null, astErr?.message ?? null, `trap of ${name} differs between AST and IR`);
    assert.equal(irErr?.line ?? null, astErr?.line ?? null, `trap position of ${name} differs`);
  }
});

test('features added with the IR behave the same through it', () => {
  const programs = [
    `fn apply(f: fn(int32) -> int32, x: int32) -> int32 { return f(x); }
     fn main() { var t = 0; let add = |n: int32| { t += n; }; add(2); add(3); print(to_string(apply(|x: int32| x * 10, t))); }`,
    `trait S { fn a(&self) -> int32; fn d(&self) -> string { return "d" + to_string(self.a()); } }
     struct A { v: int32 }
     impl S for A { fn a(&self) -> int32 { return self.v; } }
     fn main() { let x = A { v: 4 }; let r: &dyn S = &x; print(r.d()); }`,
    `fn half(x: int32) -> ?int32 { if x % 2 != 0 { return none; } return x / 2; }
     fn q(x: int32) -> ?int32 { let a = half(x)?; return half(a)?; }
     fn main() { print(to_string(q(8) ?? -1)); print(to_string(q(3) ?? -1)); }`,
    `struct Box<T> { v: T }
     impl<T> Box<T> { fn map<U>(self, f: fn(T) -> U) -> Box<U> { return Box { v: f(self.v) }; } }
     fn main() { let b: Box<int32> = Box { v: 2 }; print(to_string(b.map(|x: int32| x + 1).v)); }`,
  ];
  for (const src of programs) {
    const path = writeTemp(src);
    const astOut = [], irOut = [];
    runFile(path, { out: (s) => astOut.push(s) });
    runIrFile(path, { out: (s) => irOut.push(s) });
    assert.deepEqual(irOut, astOut);
  }
});

test('ruu run --emit-ir prints the optimized IR and then runs the program', () => {
  const bin = new URL('../bin/ruu.js', import.meta.url).pathname;
  const path = new URL('../examples/fib.ruu', import.meta.url).pathname;
  const out = execFileSync(process.execPath, [bin, 'run', path, '--emit-ir'], { encoding: 'utf8' });
  assert.match(out, /^; ruu ir/);
  assert.match(out, /fn fib\(n: uint32\)/);
  assert.match(out, /55/);
  const raw = execFileSync(process.execPath, [bin, 'run', path, '--emit-ir=raw'], { encoding: 'utf8' });
  assert.match(raw, /^; ruu ir/);
  assert.match(raw, /fn fib/);
});

test('ruu build --emit-ir prints the IR and still writes the artifacts', () => {
  // The flag was accepted on `build` and never read: the output was empty and the exit code
  // was 0, so `ruu build --emit-ir > program.ll` produced an empty file that looked like a
  // successful dump. Both halves are asserted here: the IR is on stdout, and the build still
  // wrote what it writes without the flag.
  const bin = new URL('../bin/ruu.js', import.meta.url).pathname;
  const path = new URL('../examples/fib.ruu', import.meta.url).pathname;
  const dir = mkdtempSync(join(tmpdir(), 'ruu-buildeir-'));
  try {
    for (const [flag, out] of [['--emit-ir', join(dir, 'opt')], ['--emit-ir=raw', join(dir, 'raw')]]) {
      const r = spawnSync(process.execPath, [bin, 'build', path, '--backend=js', `--out=${out}`, flag], { encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /^; ruu ir/, `${flag}: the IR goes to stdout`);
      assert.match(r.stdout, /fn fib\(n: uint32\)/, `${flag}: it is the program's own function`);
      assert.ok(existsSync(join(out, 'program.mjs')), `${flag}: the js artifact was still written`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
