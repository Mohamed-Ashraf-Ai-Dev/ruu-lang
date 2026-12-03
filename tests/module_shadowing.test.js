import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
const dir = mkdtempSync(join(tmpdir(), 'ruu-mod-shadow-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
let serial = 0;

// Both execution paths must resolve a local value before a module item.
function same(lib, body, expected) {
  const name = `mod${++serial}`;
  const file = join(dir, `main${serial}.ruu`);
  const out = join(dir, `out${serial}`);
  writeFileSync(join(dir, name + '.ruu'), lib);
  writeFileSync(file, `import ${name};fn main(){${body.replaceAll('lib::', name + '::')}}`);
  const run = spawnSync(process.execPath, [cli, 'run', file], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, expected);
  const build = spawnSync(process.execPath, [cli, 'build', file, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(js.status, 0, js.stderr);
  assert.equal(js.stdout, expected);
}

test('imported function parameters shadow module functions with the same name',()=>{
 same('fn value(w:int32)->string{return "function";} pub fn style(w:int32,value:string){print(value);}', 'lib::style(1,"parameter");','parameter\n');
});
test('locals shadow functions only after their initializer and restore at block end',()=>{
 same('fn value()->string{return "function";} pub fn f(){print(value());{let value=value();print(value);}print(value());}', 'lib::f();','function\nfunction\nfunction\n');
});
test('closure parameters, loop variables and tuple bindings shadow module functions',()=>{
 same('fn value()->string{return "function";} pub fn f(){let cb=|value:string|{print(value);};cb("closure");for value in [2,3]{print(to_string(value));}let (value,n)=("tuple",1);print(value);}', 'lib::f();','closure\n2\n3\ntuple\n');
});
test('match pattern bindings and guards shadow module functions only inside their arm',()=>{
 same('fn value()->string{return "function";} pub fn f(){let e:?string="payload";match e {some(value) if value=="payload"=>print(value),_=>{}}print(value());}', 'lib::f();','payload\nfunction\n');
});
test('function-valued locals shadow same-named module functions at call sites',()=>{
 same('fn value(x:int32)->int32{return x+100;} pub fn f(){let value=|x:int32|x+1;print(to_string(value(2)));}', 'lib::f();','3\n');
});

test('captured mutable locals keep their binding inside closures', () => {
 same('fn value()->int32{return 99;} pub fn f(){var value=1;let cb=||{value=value+1;print(to_string(value));};cb();cb();}', 'lib::f();', '2\n3\n');
});
test('contract parameters and result binding shadow module functions', () => {
 same('fn value()->int32{return 99;} fn result()->int32{return 99;} pub fn f(value:int32)->int32 require value>0 ensure result==value {return value;}', 'print(to_string(lib::f(2)));', '2\n');
});

// Module qualifiers are a separate namespace from one-segment local values.
for (const [name, body] of Object.entries({
  let: 'let lib=5;print(to_string(lib));print(lib::foo());',
  match: 'match 5 {lib=>{print(to_string(lib));print(lib::foo());}}',
  parameter: 'call(5);',
})) test(`qualified imports survive a same-named ${name} binding`, () => {
  const sub = join(dir, `qualified-${name}`);
  mkdirSync(sub);
  writeFileSync(join(sub, 'lib.ruu'), 'pub fn foo()->string{return "module-fn";}');
  const source = 'import lib;fn call(lib:int32){print(to_string(lib));print(lib::foo());}fn main(){' + body + '}';
  const file = join(sub, 'main.ruu');
  const out = join(sub, 'out');
  writeFileSync(file, source);
  const run = spawnSync(process.execPath, [cli, 'run', file], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, '5\nmodule-fn\n');
  const build = spawnSync(process.execPath, [cli, 'build', file, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(js.status, 0, js.stderr);
  assert.equal(js.stdout, '5\nmodule-fn\n');
});
