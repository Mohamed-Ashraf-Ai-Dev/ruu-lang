import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { runSource } from '../compiler/interpreter/interpreter.js';

const root = mkdtempSync(join(tmpdir(), 'ruu-result-abi-'));
const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
test.after(() => rmSync(root, { recursive: true, force: true }));
let serial = 0;
function both(src, expected) {
  const file = join(root, `case${++serial}.ruu`), out = join(root, `out${serial}`);
  writeFileSync(file, src);
  const interp = spawnSync(process.execPath, [cli, 'run', file], {encoding:'utf8'});
  const build = spawnSync(process.execPath, [cli, 'build', file, `--out=${out}`], {encoding:'utf8'});
  assert.equal(build.status,0,build.stderr);
  const js = spawnSync(process.execPath, [join(out,'program.mjs')], {encoding:'utf8'});
  assert.equal(interp.status,0,interp.stderr);
  assert.equal(js.status,0,js.stderr);
  assert.equal(js.stderr,interp.stderr);
  assert.equal(js.stdout,interp.stdout);
  assert.equal(js.stdout,expected);
  const ast = [];
  runSource(src,{out:s=>ast.push(s)});
  assert.equal(ast.join('\n')+'\n', expected, 'checked AST and lowered IR agree');
}

test('explicit and inferred Results use the same value ABI as native Results', () => {
  both(`
fn declared() -> Result<int64> { return Result::Ok(42 as int64); }
fn explicit_err() -> Result<int64> { return Result::Err(StdError { code: "mine", message: "detail" }); }
fn unwrap() -> Result<int64> { let value = declared()?; return Result::Ok(value + 1 as int64); }
fn main() {
  let inferred = Result::Ok(42 as int64);
  let annotated: Result<int64> = Result::Ok(42);
  let native = string::parse_int("42");
  print(to_string(core::is_ok(inferred)) + " " + to_string(core::is_err(inferred)));
  print(to_string(core::is_ok(annotated)) + " " + to_string(core::is_err(annotated)));
  print(to_string(core::is_ok(native)) + " " + to_string(core::is_err(native)));
  print(to_string(core::equal(inferred, native)) + " " + to_string(core::equal(annotated, native)));
  print(to_string(core::is_ok(declared())) + " " + to_string(core::unwrap_or(declared(), 0 as int64)));
  let failure = explicit_err();
  print(to_string(core::is_ok(failure)) + " " + to_string(core::is_err(failure)) + " " + core::error_code(failure));
  print(to_string(core::is_ok(unwrap())));
  match unwrap() { Ok(v) => print(to_string(v)), Err(e) => print(e.code) }
  print(to_string(inferred));
}`, 'true false\ntrue false\ntrue false\ntrue true\ntrue 42\nfalse true mine\ntrue\n43\nResult::Ok(42)\n');
});

test('a Result stored in a struct field keeps its enum identity', () => {
  both(`
struct Holder { result: Result<int64> }
fn main() {
  let h = Holder { result: Result::Ok(19) };
  print(to_string(core::is_ok(h.result)) + " " + to_string(core::is_err(h.result)));
  print(testing::describe(testing::eq(h.result, string::parse_int("19"), "field")));
  match h.result { Ok(v) => print(to_string(v)), Err(e) => print(e.code) }
}`, 'true false\nok\n19\n');
});

test('Results in a Vec and nested Results retain both payload and propagation semantics', () => {
  both(`
fn nested() -> Result<Result<int64>> { return Result::Ok(Result::Ok(7 as int64)); }
fn main() {
  var items: Vec<Result<int64>> = Vec::new();
  items.push(Result::Ok(5)); items.push(string::parse_int("bad"));
  for r in &items { print(to_string(core::is_ok(r)) + " " + to_string(core::is_err(r))); }
  match nested() { Ok(inner) => { print(to_string(core::is_ok(inner))); match inner { Ok(v) => print(to_string(v)), Err(e) => print(e.code) } } Err(e) => print(e.code) }
}`, 'true false\nfalse true\ntrue\n7\n');
});

test('generic user enums keep their concrete runtime identity', () => {
  both(`
enum Envelope<T> { Value(T) }
fn main() { let e = Envelope::Value(4); print(to_string(e)); }
`, 'Envelope<int32>::Value(4)\n');
});
