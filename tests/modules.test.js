import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadFile, runFile, runTestsFile, CheckFailed } from '../compiler/interpreter/interpreter.js';
import { loadModules } from '../compiler/modules/loader.js';
import { check } from '../compiler/semantic/checker.js';

// Each test gets its own directory so module paths never collide.
function project(files) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-mod-'));
  for (const [name, text] of Object.entries(files)) {
    const full = join(dir, name);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, text);
  }
  return { dir, entry: join(dir, 'main.ruu'), done: () => rmSync(dir, { recursive: true, force: true }) };
}

const run = (p) => {
  const out = [];
  runFile(p.entry, { out: (s) => out.push(s) });
  return out;
};
const codes = (p) => loadFile(p.entry).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);

test('a program can use functions, types, consts and methods from another file', () => {
  const p = project({
    'lib/util.ruu': `
      pub fn add(a: int32, b: int32) -> int32 { return a + b; }
      pub struct Point { x: int32, y: int32 }
      impl Point {
        pub fn new(x: int32, y: int32) -> Self { return Self { x, y }; }
        pub fn sum(&self) -> int32 { return self.x + self.y; }
      }
      pub const SCALE: int32 = 3;
      pub enum Dir { Up, Down }
    `,
    'main.ruu': `
      import lib.util;
      fn main() {
        print(to_string(util::add(2, 3)));
        let p = util::Point::new(1, 4);
        print(to_string(p.sum()));
        print(to_string(util::SCALE));
        match util::Dir::Up { util::Dir::Up => print("up"), util::Dir::Down => print("down") }
      }
    `,
  });
  assert.deepEqual(run(p), ['5', '5', '3', 'up']);
  p.done();
});

test('imports can be aliased and modules can import modules', () => {
  const p = project({
    'lib/util.ruu': 'pub fn twice(x: int32) -> int32 { return x * 2; }',
    'lib/shapes.ruu': `
      import lib.util;
      pub struct Box { pub v: int32 }
      pub fn grow(b: Box) -> Box { return Box { v: util::twice(b.v) }; }
    `,
    'main.ruu': `
      import lib.shapes as sh;
      fn main() { let b = sh::Box { v: 4 }; print(to_string(sh::grow(b).v)); }
    `,
  });
  assert.deepEqual(run(p), ['8']);
  p.done();
});

test('types from a module can be named in annotations and used in impls', () => {
  const p = project({
    'lib/geo.ruu': `
      pub struct Point { pub x: int32, pub y: int32 }
      pub fn origin() -> Point { return Point { x: 0, y: 0 }; }
    `,
    'main.ruu': `
      import lib.geo;
      impl geo::Point { pub fn norm1(&self) -> int32 { return self.x + self.y; } }
      fn shift(p: geo::Point) -> geo::Point { return geo::Point { x: p.x + 1, y: p.y + 1 }; }
      fn main() {
        let p: geo::Point = shift(geo::origin());
        print(to_string(p.norm1()));
      }
    `,
  });
  assert.deepEqual(run(p), ['2']);
  p.done();
});

test('mutually recursive modules link instead of hanging', () => {
  const p = project({
    'a.ruu': `
      import b;
      pub fn even(n: int32) -> bool { if n == 0 { return true; } return b::odd(n - 1); }
    `,
    'b.ruu': `
      import a;
      pub fn odd(n: int32) -> bool { if n == 0 { return false; } return a::even(n - 1); }
    `,
    'main.ruu': `
      import a;
      fn main() { print(to_string(a::even(10))); print(to_string(a::even(7))); }
    `,
  });
  assert.deepEqual(run(p), ['true', 'false']);
  const r = loadFile(p.entry);
  assert.equal(r.cycles.length, 1, 'the cycle is recorded, not followed twice');
  p.done();
});

test('a missing module is a located diagnostic', () => {
  const p = project({ 'main.ruu': 'import nope.missing;\nfn main() { }' });
  const d = loadFile(p.entry).diagnostics[0];
  assert.equal(d.code, 'E0401');
  assert.match(d.message, /cannot find module 'nope\.missing'/);
  assert.equal(d.line, 1);
  assert.equal(d.col, 1);
  p.done();
});

test('a name that is not exported is reported with its position', () => {
  const p = project({
    'lib/util.ruu': 'fn hidden() -> int32 { return 1; }\npub fn shown() -> int32 { return 2; }',
    'main.ruu': 'import lib.util;\nfn main() { print(to_string(util::hidden())); }',
  });
  const d = loadFile(p.entry).diagnostics[0];
  assert.equal(d.code, 'E0404');
  assert.match(d.message, /'hidden' is not exported by module 'util'/);
  assert.match(d.message, /not marked 'pub'/);
  assert.equal(d.line, 2);
  assert.equal(d.col, 29);
  p.done();
});

test('a module can use its own private items', () => {
  const p = project({
    'lib/util.ruu': 'fn hidden() -> int32 { return 1; }\npub fn shown() -> int32 { return hidden() + 1; }',
    'main.ruu': 'import lib.util;\nfn main() { print(to_string(util::shown())); }',
  });
  assert.deepEqual(run(p), ['2']);
  p.done();
});

test('two modules can use the same name without clashing', () => {
  const p = project({
    'a.ruu': 'pub fn f() -> int32 { return 1; }',
    'b.ruu': 'pub fn f() -> int32 { return 2; }',
    'main.ruu': 'import a;\nimport b;\nfn main() { print(to_string(a::f() + b::f())); }',
  });
  assert.deepEqual(run(p), ['3']);
  p.done();
});

test('a module that does not parse reports its own file', () => {
  const p = project({
    'lib/bad.ruu': 'pub fn f( -> int32 { return 1; }',
    'main.ruu': 'import lib.bad;\nfn main() { }',
  });
  const d = loadFile(p.entry).diagnostics[0];
  assert.equal(d.code, 'E0400');
  assert.match(d.file, /bad\.ruu$/);
  p.done();
});

test('tests in imported modules run under their qualified name', () => {
  const p = project({
    'lib/util.ruu': 'pub fn one() -> int32 { return 1; }\nfn test_one() { assert one() == 1; }',
    'main.ruu': 'import lib.util;\nfn main() { print(to_string(util::one())); }\nfn test_main() { assert true; }',
  });
  const results = runTestsFile(p.entry);
  assert.deepEqual(results.map((r) => r.name).sort(), ['lib::util::test_one', 'test_main']);
  assert.equal(results.every((r) => r.ok), true);
  p.done();
});

test('the loader reports the module table it linked', () => {
  const p = project({
    'lib/util.ruu': 'pub fn f() -> int32 { return 1; }',
    'main.ruu': 'import lib.util;\nfn main() { }',
  });
  const r = loadModules(p.entry);
  assert.deepEqual([...r.modules.keys()].sort(), ['<entry>', 'lib/util']);
  assert.deepEqual(r.modules.get('lib/util').exports, ['f']);
  assert.equal(check(r.program).ok, true);
  p.done();
});

test('an import of a module that only exists next to the importing file needs a declared root', () => {
  const p = project({
    'lib/deep/inner.ruu': 'pub fn v() -> int32 { return 9; }',
    'lib/deep/user.ruu': 'import inner;\npub fn v() -> int32 { return inner::v(); }',
    'main.ruu': 'import lib.deep.user;\nfn main() { print(to_string(user::v())); }',
  });
  // The importing file's own directory is not a search path: resolution is the entry
  // directory plus the roots the project declares. Undeclared, this is a located error
  // that says how to declare the root.
  const d = loadFile(p.entry).diagnostics.find((x) => x.code === 'E0401');
  assert.ok(d, 'the import must fail loudly rather than resolve by accident');
  assert.match(d.message, /ruu\.json/);
  assert.match(d.message, /--module-root/);
  // Declared, the same program runs.
  const out = [];
  runFile(p.entry, { out: (s) => out.push(s), moduleRoots: [join(p.dir, 'lib/deep')] });
  assert.deepEqual(out, ['9']);
  p.done();
});

test('the entry file keeps plain names, so main is found', () => {
  const p = project({ 'main.ruu': 'fn main() { print("hi"); }' });
  assert.deepEqual(run(p), ['hi']);
  const r = loadFile(p.entry);
  assert.equal(r.env.fns.has('main'), true);
  p.done();
});

test('a module error stops the run with CheckFailed, not a partial execution', () => {
  const p = project({
    'lib/util.ruu': 'pub fn f() -> int32 { return "no"; }',
    'main.ruu': 'import lib.util;\nfn main() { print(to_string(util::f())); }',
  });
  assert.throws(() => runFile(p.entry, { out: () => {} }), (e) => e instanceof CheckFailed);
  p.done();
});

test('a private qualified item reports one export diagnostic, not an unknown-name echo',()=>{
 const p=project({'lib.ruu':'fn hidden()->string{return "no";}','main.ruu':'import lib;fn main(){print(lib::hidden());}'});
 try{const ds=loadFile(p.entry).diagnostics.filter(d=>d.severity==='error');assert.deepEqual(ds.map(d=>d.code),['E0404']);}finally{p.done();}
});

test('a module constructs and matches its own enums and calls its own assoc fns', () => {
  const p = project({
    'lib/util.ruu': `
      pub enum E { A(int32), B }
      pub struct S { pub v: int32 }
      impl S { pub fn make() -> S { return S { v: 5 }; } }
      pub fn go() -> int32 {
        let e = E::A(3);
        let n = match e { E::A(x) => x, E::B => 0 };
        let d = Dir::Up;
        let m = match d { Dir::Up => 1, Dir::Down => 2 };
        return n + m + S::make().v;
      }
      enum Dir { Up, Down }
    `,
    'main.ruu': 'import lib.util;\nfn main() { print(to_string(util::go())); }',
  });
  assert.deepEqual(run(p), ['9']);
  p.done();
});

test('a pub enum in a module is matched inside its module and from outside it', () => {
  const p = project({
    'lib/util.ruu': `
      pub enum Dir { Up, Down }
      pub fn flip(d: Dir) -> Dir { return match d { Dir::Up => Dir::Down, Dir::Down => Dir::Up }; }
    `,
    'main.ruu': `
      import lib.util;
      fn main() {
        let d = util::flip(util::Dir::Up);
        match d { util::Dir::Up => print("up"), util::Dir::Down => print("down") }
      }
    `,
  });
  assert.deepEqual(run(p), ['down']);
  p.done();
});

test('std and crypto paths inside a module keep their shape', () => {
  const p = project({
    'lib/util.ruu': `
      pub fn len_of(s: string) -> uint64 { return string::char_len(s); }
      pub fn hashed(s: string) -> string { return crypto::to_hex(crypto::sha256(crypto::utf8(s))); }
    `,
    'main.ruu': `
      import lib.util;
      fn main() {
        print(to_string(util::len_of("abc")));
        print(to_string(string::char_len(util::hashed("abc"))));
      }
    `,
  });
  assert.deepEqual(run(p), ['3', '64']);
  p.done();
});

test('a module can write its own prefix to reach its items', () => {
  const p = project({
    'lib.ruu': `
      pub enum E { A(int32), B }
      pub struct S { pub v: int32 }
      impl S { pub fn make() -> S { return S { v: 4 }; } }
      pub fn go() -> int32 {
        let e = lib::E::A(3);
        let n = match e { lib::E::A(x) => x, lib::E::B => 0 };
        return n + lib::S::make().v;
      }
    `,
    'main.ruu': 'import lib;\nfn main() { print(to_string(lib::go())); }',
  });
  assert.deepEqual(run(p), ['7']);
  p.done();
});

test('a module whose name collides with a std namespace keeps both scopes straight', () => {
  const p = project({
    'string.ruu': `
      pub fn shout() -> int32 { return 11; }
      pub fn go() -> int32 { return string::shout() + string::char_len("hey") as int32; }
    `,
    'main.ruu': 'import string;\nfn main() { print(to_string(string::go())); }',
  });
  assert.deepEqual(run(p), ['14']);
  p.done();
});

test('a non-pub trait does not leak its methods across modules', () => {
  const p = project({
    'lib.ruu': `
      trait T { fn val(&self) -> int32; }
      pub struct P { pub x: int32 }
      impl T for P { fn val(&self) -> int32 { return 99; } }
    `,
    'main.ruu': 'import lib;\nfn main() { let p = lib::P { x: 1 }; print(to_string(p.val())); }',
  });
  assert.deepEqual(codes(p), ['E0404']);
  p.done();
});

test('a pub trait keeps its methods callable across modules', () => {
  const p = project({
    'lib.ruu': `
      pub trait T { fn val(&self) -> int32; }
      pub struct P { pub x: int32 }
      impl T for P { fn val(&self) -> int32 { return 99; } }
    `,
    'main.ruu': 'import lib;\nfn main() { let p = lib::P { x: 1 }; print(to_string(p.val())); }',
  });
  assert.deepEqual(run(p), ['99']);
  p.done();
});

test('a pub fn cannot expose a non-pub type in its signature', () => {
  const p = project({
    'lib.ruu': `
      struct S { pub v: int32 }
      pub fn make() -> S { return S { v: 5 }; }
      pub fn show(s: S) -> int32 { return s.v; }
    `,
    'main.ruu': 'import lib;\nfn main() { let s = lib::make(); print(to_string(lib::show(s))); }',
  });
  assert.deepEqual(codes(p), ['E0404', 'E0404']);
  p.done();
});

test('a pub fn cannot expose a non-pub enum', () => {
  const p = project({
    'lib.ruu': `
      enum E { A(int32), B }
      pub fn make() -> E { return E::A(3); }
    `,
    'main.ruu': 'import lib;\nfn main() { let e = lib::make(); }',
  });
  assert.deepEqual(codes(p), ['E0404']);
  p.done();
});

test('a pub struct field cannot have a non-pub type', () => {
  const p = project({
    'lib.ruu': `
      struct S { pub v: int32 }
      pub struct Wrap { pub inner: S }
    `,
    'main.ruu': 'import lib;\nfn main() { }',
  });
  assert.deepEqual(codes(p), ['E0404']);
  p.done();
});

test('a non-pub field of a pub struct may keep a non-pub type', () => {
  const p = project({
    'lib.ruu': `
      struct S { pub v: int32 }
      pub struct Wrap { pub a: int32, inner: S }
      pub fn mk() -> Wrap { return Wrap { a: 1, inner: S { v: 2 } }; }
    `,
    'main.ruu': 'import lib;\nfn main() { print(to_string(lib::mk().a)); }',
  });
  assert.deepEqual(run(p), ['1']);
  p.done();
});

test('builtin collection types are fine in pub signatures', () => {
  const p = project({
    'lib.ruu': `
      pub fn mk() -> Vec<string> { var v: Vec<string> = Vec::new(); v.push("a"); return v; }
      pub fn total(m: &Map) -> Result<int32> { return Result::Ok(collections::map_len(m) as int32); }
    `,
    'main.ruu': `
      import lib;
      fn main() {
        print(to_string(lib::mk().len()));
        match lib::total(collections::map_new()) { Result::Ok(n) => print(to_string(n)), Result::Err(e) => print("err") }
      }
    `,
  });
  assert.deepEqual(run(p), ['1', '0']);
  p.done();
});

test('a pub impl method cannot expose a non-pub type either', () => {
  const p = project({
    'lib.ruu': `
      struct S { pub v: int32 }
      pub struct P { pub x: int32 }
      impl P { pub fn leak() -> S { return S { v: 1 }; } }
    `,
    'main.ruu': 'import lib;\nfn main() { let p = lib::P { x: 1 }; }',
  });
  assert.deepEqual(codes(p), ['E0404']);
  p.done();
});

// One module, one file per target: gfx.wasm.ruu / gfx.canvas.ruu / gfx.js.ruu next to the portable
// gfx.ruu, chosen by what the build is for. One import line, one meaning. (The fixture names its
// variant gfx.wasm.ruu rather than an llvm one because the llvm variant's name is the path that
// engine/gpu/gfx.ruu used to have, and tests/gfx_module_path.test.js requires that no file in the
// tree names it.)
test('a backend-specific variant is read for its backend and the portable file is the fallback', () => {
  const p = project({
    'gfx.ruu': 'pub fn seam() -> string { return "portable"; }',
    'gfx.wasm.ruu': 'pub fn seam() -> string { return "wasm"; }',
    'main.ruu': 'import gfx;\nfn main() { print(gfx::seam()); }',
  });
  assert.equal(loadFile(p.entry, { backend: 'wasm' }).diagnostics.length, 0, 'a plain and a suffixed file are one module, not a duplicate');
  const seen = (opts) => { const out = []; runFile(p.entry, { ...opts, out: (s) => out.push(s) }); return out; };
  assert.deepEqual(seen({ backend: 'wasm' }), ['wasm']);
  assert.deepEqual(seen({ backend: 'llvm' }), ['portable'], 'no llvm file: the portable one is used');
  assert.deepEqual(seen({}), ['portable'], 'no backend: the portable one is used');
  p.done();
});

test('a surface variant wins over the backend variant, because it is what the target draws on', () => {
  const p = project({
    'gfx.ruu': 'pub fn seam() -> string { return "portable"; }',
    'gfx.wasm.ruu': 'pub fn seam() -> string { return "wasm"; }',
    'gfx.canvas.ruu': 'pub fn seam() -> string { return "canvas"; }',
    'main.ruu': 'import gfx;\nfn main() { print(gfx::seam()); }',
  });
  const out = [];
  runFile(p.entry, { backend: 'wasm', surface: 'canvas', out: (s) => out.push(s) });
  assert.deepEqual(out, ['canvas']);
  p.done();
});

test('two files with the same suffix are still a duplicate, and the error names the suffix', () => {
  const p = project({
    'a/gfx.wasm.ruu': 'pub fn seam() -> string { return "a"; }',
    'b/gfx.wasm.ruu': 'pub fn seam() -> string { return "b"; }',
    'main.ruu': 'import gfx;\nfn main() { print(gfx::seam()); }',
  });
  const d = loadFile(p.entry, { backend: 'wasm', moduleRoots: [join(p.dir, 'a'), join(p.dir, 'b')] }).diagnostics.find((x) => x.code === 'E0402');
  assert.ok(d, 'two wasm variants of one name must not resolve by search order');
  assert.match(d.message, /for wasm/);
  p.done();
});

test('a missing module names the suffixes it looked for', () => {
  const p = project({ 'main.ruu': 'import gfx;\nfn main() { }' });
  const d = loadFile(p.entry, { backend: 'wasm', surface: 'canvas' }).diagnostics.find((x) => x.code === 'E0401');
  assert.ok(d);
  assert.match(d.message, /gfx\.canvas\.ruu/);
  assert.match(d.message, /gfx\.wasm\.ruu/);
  assert.match(d.message, /recognised suffixes are canvas, llvm, wasm, js, interpreted/);
  p.done();
});

test('two implementations and no backend named is an error that asks which one', () => {
  const p = project({
    'm.llvm.ruu': 'pub fn f() -> int32 { return 1; }',
    'm.wasm.ruu': 'pub fn f() -> int32 { return 2; }',
    'main.ruu': 'import m;\nfn main() { print(to_string(m::f())); }',
  });
  const d = loadFile(p.entry).diagnostics.find((x) => x.code === 'E0403');
  assert.ok(d, 'no portable file and no backend must not pick one by luck');
  assert.match(d.message, /m\.llvm\.ruu \(llvm\)/);
  assert.match(d.message, /--backend=<id>/);
  p.done();
});

test('the only implementation present is read, and the build says so', () => {
  const p = project({
    'm.llvm.ruu': 'pub fn f() -> int32 { return 7; }',
    'main.ruu': 'import m;\nfn main() { print(to_string(m::f())); }',
  });
  const r = loadFile(p.entry);
  assert.equal(r.ok, true);
  assert.equal(r.notes.length, 1, 'one note, however many imports name the module');
  assert.match(r.notes[0], /--backend=llvm/);
  const out = [];
  runFile(p.entry, { out: (s) => out.push(s) });
  assert.deepEqual(out, ['7']);
  p.done();
});

test('a module name that is a typo names the module that exists', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-typo-'));
  writeFileSync(join(dir, 'util.ruu'), 'fn helper() -> int32 { return 1; }\n');
  writeFileSync(join(dir, 'main.ruu'), 'import utill;\nfn main() { }\n');
  const r = loadFile(join(dir, 'main.ruu'));
  const d = r.diagnostics.find((x) => x.code === 'E0401');
  assert.ok(d, JSON.stringify(r.diagnostics));
  assert.match(d.message, /did you mean 'util'\?/);
  // a name nothing is close to gets no wrong pointer, and says how a package is installed
  writeFileSync(join(dir, 'other.ruu'), 'import zzzzzzz;\nfn main() { }\n');
  const far = loadFile(join(dir, 'other.ruu')).diagnostics.find((x) => x.code === 'E0401');
  assert.doesNotMatch(far.message, /did you mean/);
  assert.match(far.message, /ruu add <name>/);
});
