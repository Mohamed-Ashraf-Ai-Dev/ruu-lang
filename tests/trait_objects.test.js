import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';
import { compileFileToIr } from '../compiler/ir/run.js';
import { checkSource } from '../compiler/semantic/checker.js';

// Trait objects by value: `let x: Shape = Sq { s: 2.0 }; x.area()`.
//
// Every program that runs is run twice - once by the interpreter, once by the js backend -
// and the two must agree on stdout, on the exit status, and on a trap's position.

const dirs = [];
function tempDir() {
  const d = mkdtempSync(join(tmpdir(), 'ruu-dyn-'));
  dirs.push(d);
  return d;
}
function tempProgram(src) {
  const p = join(tempDir(), 'main.ruu');
  writeFileSync(p, src);
  return p;
}
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function compiled(src) {
  const path = tempProgram(src);
  const { optimized } = compileFileToIr(path);
  const artifact = getBackend('js').emit(optimized);
  const dir = tempDir();
  for (const f of artifact.files) writeFileSync(join(dir, f.path), f.contents);
  const run = spawnSync(process.execPath, [join(dir, artifact.entry)], { encoding: 'utf8' });
  return { stdout: run.stdout, stderr: run.stderr, status: run.status, artifact };
}

function interpreted(src) {
  const path = tempProgram(src);
  const run = spawnSync(process.execPath, ['bin/ruu.js', 'run', path], { encoding: 'utf8' });
  return { stdout: run.stdout, stderr: run.stderr, status: run.status };
}

// Trap text without the file name, which each side prints differently.
const trapOf = (stderr) => {
  const m = stderr.match(/^.*?:(\d+):(\d+): runtime error (.*)$/m);
  return m ? `${m[1]}:${m[2]}: ${m[3].trim()}` : null;
};

function same(src, why) {
  const a = interpreted(src);
  const b = compiled(src);
  assert.equal(b.stdout, a.stdout, why ?? 'compiled stdout matches the interpreter');
  assert.equal(b.status, a.status, why ?? 'compiled exit status matches the interpreter');
  assert.equal(trapOf(b.stderr), trapOf(a.stderr), why ?? 'compiled trap matches the interpreter');
  return { a, b };
}

const codes = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const main = (body) => `fn main() { ${body} }`;

const SHAPES = `
  trait Shape {
    fn area(&self) -> float64;
    fn name(&self) -> string { return "shape"; }
  }
  struct Sq { s: float64 }
  struct Rc { w: float64, h: float64 }
  impl Shape for Sq {
    fn area(&self) -> float64 { return self.s * self.s; }
    fn name(&self) -> string { return "sq"; }
  }
  impl Shape for Rc {
    fn area(&self) -> float64 { return self.w * self.h; }
  }
`;

test('a trait object holds either implementor and dispatches on the value\'s own type', () => {
  const src = SHAPES + main(`
    let a: Shape = Sq { s: 2.0 };
    let b: Shape = Rc { w: 2.0, h: 3.0 };
    print(a.name() + " " + to_string(a.area()));
    print(b.name() + " " + to_string(b.area()));
  `);
  const { a } = same(src);
  assert.equal(a.stdout, 'sq 4.0\nshape 6.0\n');
});

test('`dyn Shape` and `Shape` name the same type', () => {
  const src = SHAPES + `
    fn take(s: dyn Shape) -> float64 { return s.area(); }
  ` + main(`
    let x: dyn Shape = Sq { s: 3.0 };
    let y: Shape = x;
    print(to_string(y.area()) + " " + to_string(take(Rc { w: 1.0, h: 5.0 })));
  `);
  const { a } = same(src);
  assert.equal(a.stdout, '9.0 5.0\n');
});

test('a Vec of trait objects dispatches per element', () => {
  const src = SHAPES + main(`
    var shapes: Vec<Shape> = Vec::new();
    shapes.push(Sq { s: 3.0 });
    shapes.push(Rc { w: 1.0, h: 4.0 });
    shapes.push(Sq { s: 0.5 });
    var total = 0.0;
    for s in shapes { total += s.area(); }
    print(to_string(total) + " " + to_string(len(shapes)));
  `);
  const { a } = same(src);
  assert.equal(a.stdout, '13.25 3\n');
});

test('a method that takes a trait object by reference dispatches through it', () => {
  const src = SHAPES + `
    fn announce(s: &Shape) -> string { return s.name() + "=" + to_string(s.area()); }
    fn twice(s: &Shape) -> string { return announce(s) + "|" + announce(s); }
  ` + main(`
    let owned: Shape = Rc { w: 2.0, h: 2.0 };
    print(announce(&owned));
    print(twice(&owned));
    print(announce(&Sq { s: 4.0 }));
  `);
  const { a } = same(src);
  assert.equal(a.stdout, 'shape=4.0\nshape=4.0|shape=4.0\nsq=16.0\n');
});

test('a mutating trait method through an owning trait object needs a mutable binding', () => {
  const src = `
    trait Bump { fn bump(&mut self); fn value(&self) -> int32; }
    struct A { n: int32 }
    impl Bump for A {
      fn bump(&mut self) { self.n += 1; }
      fn value(&self) -> int32 { return self.n; }
    }
  ` + main(`
    var a: Bump = A { n: 0 };
    a.bump();
    a.bump();
    print(to_string(a.value()));
  `);
  const { a } = same(src);
  assert.equal(a.stdout, '2\n');
  // The same call on an immutable binding is refused, as it is on the concrete type.
  assert.deepEqual(codes(`
    trait Bump { fn bump(&mut self); }
    struct A { n: int32 }
    impl Bump for A { fn bump(&mut self) { self.n += 1; } }
  ` + main('let a: Bump = A { n: 0 }; a.bump();')), ['E0300']);
});

test('a trap inside a dynamically dispatched method reports the same position on both backends', () => {
  const src = `
    trait Guard { fn check(&self) -> int32; }
    struct G { n: int32 }
    impl Guard for G {
      fn check(&self) -> int32 {
        assert self.n > 0, "n must be positive";
        return self.n;
      }
    }
  ` + main(`
    let g: Guard = G { n: 0 };
    print(to_string(g.check()));
  `);
  const { a, b } = same(src);
  assert.equal(a.status, 1);
  assert.match(trapOf(a.stderr), /\[contract\] assert failed: n must be positive$/);
  assert.equal(trapOf(b.stderr), trapOf(a.stderr), 'same trap text and position on both backends');
});

test('a statically typed call stays a direct call; only a trait-typed call goes through the vtable', () => {
  const src = SHAPES + `
    fn staticArea(s: &Sq) -> float64 { return s.area(); }
  ` + main(`
    let concrete = Sq { s: 2.0 };
    let dynamic: Shape = Sq { s: 2.0 };
    print(to_string(staticArea(&concrete)) + " " + to_string(dynamic.area()));
  `);
  const { b } = same(src);
  const program = b.artifact.files.find((f) => f.path === 'program.mjs').contents;
  const staticFn = program.slice(program.indexOf('function $f_staticArea'), program.indexOf('function $f_main'));
  assert.match(staticFn, /Sq_area|m_Sq_area/, 'a concrete receiver calls the method directly');
  assert.doesNotMatch(staticFn, /R\.dynCall/, 'a concrete receiver does not dispatch through the vtable');
  assert.match(program, /const \$vt = \{/, 'the vtable is emitted');
  assert.match(program, /"Shape\|Sq": \{ "area": [^,]+, "name": [^}]+ \}/, 'one row per trait and implementing type');
  assert.match(program, /"Shape\|Rc": \{ "area": [^,]+, "name": [^}]+ \}/, 'a type that inherits a default gets the default in its row');
});

// ---- programs that must be refused ----

test('a mutating trait method cannot be called through a shared reference to a trait object', () => {
  const src = `
    trait Bump { fn bump(&mut self); fn value(&self) -> int32; }
    struct A { n: int32 }
    impl Bump for A {
      fn bump(&mut self) { self.n += 1; }
      fn value(&self) -> int32 { return self.n; }
    }
    fn touch(b: &Bump) -> int32 { b.bump(); return b.value(); }
  ` + main('let a: Bump = A { n: 0 }; print(to_string(touch(&a)));');
  assert.deepEqual(codes(src), ['E0300']);
  const diag = checkSource(src).diagnostics.find((d) => d.code === 'E0300');
  assert.match(diag.message, /mutates its receiver, through a shared reference/);
});

test('a primitive cannot be a trait object by value, and the message says what to do instead', () => {
  const src = `
    trait Show { fn show(&self) -> string; }
    impl Show for int32 { fn show(&self) -> string { return "int " + to_string(*self); } }
  ` + main('let n: Show = 7; print(n.show());');
  assert.deepEqual(codes(src), ['E0602']);
  const diag = checkSource(src).diagnostics.find((d) => d.code === 'E0602');
  assert.match(diag.message, /Take a reference instead/);
  // The reference form is the one that works, and it is what the message points at.
  assert.deepEqual(codes(`
    trait Show { fn show(&self) -> string; }
    impl Show for int32 { fn show(&self) -> string { return "int " + to_string(*self); } }
    fn out(v: &Show) -> string { return v.show(); }
  ` + main('let n: int32 = 7; print(out(&n));')), []);
});

test('a type that does not implement the trait cannot be a trait object', () => {
  const src = SHAPES + `
    struct Other { v: int32 }
  ` + main('let o: Shape = Other { v: 1 };');
  assert.deepEqual(codes(src), ['E0200']);
});
