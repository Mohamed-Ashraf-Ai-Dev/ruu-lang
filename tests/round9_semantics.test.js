import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root=mkdtempSync(join(tmpdir(),'ruu-round9-semantics-'));
const cli=new URL('../bin/ruu.js',import.meta.url).pathname;
test.after(()=>rmSync(root,{recursive:true,force:true}));
const errors=src=>checkSource(src).diagnostics.filter(d=>d.severity==='error');
let serial=0;
function same(src,expected) {
 const file=join(root,`case${++serial}.ruu`), out=join(root,`out${serial}`);
 writeFileSync(file,src);
 const a=spawnSync(process.execPath,[cli,'run',file],{encoding:'utf8'});
 const built=spawnSync(process.execPath,[cli,'build',file,`--out=${out}`],{encoding:'utf8'});
 assert.equal(built.status,0,built.stderr);
 const b=spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});
 assert.equal(a.status,0,a.stderr);assert.equal(b.status,0,b.stderr);assert.equal(b.stdout,a.stdout);assert.equal(b.stdout,expected);
}

test('? propagates none while leaving the successful payload type free',()=>{
 same(`
fn items(ok: bool) -> ?Vec<int32> { if !ok { return none; } return Vec::from([2,3]); }
fn sum(ok: bool) -> ?int32 { var total = 0; for x in items(ok)? { total += x; } return total; }
fn text(ok: bool) -> ?string { return to_string(sum(ok)?); }
fn main() { print(text(true) ?? "none"); print(text(false) ?? "none"); }`, '5\nnone\n');
});

test('? propagates StdError while leaving a Result success type free',()=>{
 same(`
fn text(s: string) -> Result<string> { let value = string::parse_int(s)?; return Result::Ok(to_string(value + 1 as int64)); }
fn main() { match text("4") { Ok(v) => print(v), Err(e) => print(e.code) } match text("bad") { Ok(v) => print(v), Err(e) => print(e.code) } }`, '5\nstd::bad_number\n');
});

test('propagation still rejects optional/Result return-category mismatches',()=>{
 assert.ok(errors('fn maybe() -> ?int32 { return none; } fn bad() -> int32 { return maybe()?; }').some(d=>d.code==='E0501'));
 assert.ok(errors('fn bad() -> ?string { return to_string(string::parse_int("4")?); }').some(d=>d.code==='E0501'));
});

test('is_none dereferences shared arguments just like the interpreter adapter',()=>{
 same('fn main() { let z: ?int32 = none; let n: ?int32 = 3; print(to_string(core::is_none(&z))); print(to_string(core::is_none(&n))); }','true\nfalse\n');
});

test('returning a local borrow through aliases is E0703; caller-owned references remain valid',()=>{
 for(const body of ['let r = &h; return r;','let r = &h; let alias = r; return alias;','let r = &h; return (r);','let r = &h; return &*r;','let r = &h; return if true { r } else { r };','let r = &h; return match true { true => r, false => r };']) {
  const ds=errors(`struct H { n: int32 } fn bad() -> &H { let h = H { n: 1 }; ${body} }`);
  assert.ok(ds.some(d=>d.code==='E0703'),JSON.stringify(ds));
 }
 assert.ok(errors('struct H { n: int32 } fn bad() -> &H { let h = H { n: 1 }; let r = &h; r }').some(d=>d.code==='E0703'));
 assert.deepEqual(errors('struct H { n: int32 } fn valid(h: &H) -> &H { let r = h; return r; }'),[]);
 assert.deepEqual(errors('struct H { n: int32 } fn valid(h: &H) -> &H { let temporary = { let local = H { n: 2 }; &local }; return h; }'),[]);
});

test('Some is not an optional pattern for either ordinary values or trait objects',()=>{
 for(const src of [
  'fn main() { let z: ?int32 = none; match z { Some(x) => print(to_string(x)), _ => print("none") } }',
  'trait T { fn n(&self) -> int32; } fn use(z: ?T) { match z { Some(x) => print("some"), _ => print("none") } }'
 ]) assert.ok(errors(src).some(d=>d.code==='E0212'));
});

test('a trap in a vendored package reports the dependency file in both runtimes',()=>{
 const base=join(root,'package'), app=join(base,'app'), util=join(base,'util');
 mkdirSync(app,{recursive:true});mkdirSync(util,{recursive:true});
 const manifest=(name,entry)=>JSON.stringify({name,version:'1.0.0',entry,dependencies:{}});
 writeFileSync(join(util,'ruu.json'),manifest('util','lib.ruu'));
 writeFileSync(join(util,'lib.ruu'),'pub fn div(a: int32, b: int32) -> int32 {\n  let first = a;\n  return first / b;\n}\n');
 writeFileSync(join(app,'ruu.json'),manifest('application','main.ruu'));
 writeFileSync(join(app,'main.ruu'),'import util;\nfn main() { print(to_string(util::div(7,0))); }\n');
 const command=(...args)=>spawnSync(process.execPath,[cli,...args],{cwd:app,encoding:'utf8'});
 const add=command('add','../util');assert.equal(add.status,0,add.stderr);
 const a=command('run','main.ruu');const build=command('build','main.ruu','--out=build');assert.equal(build.status,0,build.stderr);
 const b=spawnSync(process.execPath,[join(app,'build/program.mjs')],{cwd:app,encoding:'utf8'});
 assert.equal(a.status,1,a.stderr);assert.equal(b.status,1,b.stderr);assert.equal(a.stderr,b.stderr);
 assert.match(a.stderr,/deps\/util\/lib\.ruu:3:\d+: runtime error \[divzero\] division by zero/);
 assert.doesNotMatch(a.stderr,/main\.ruu:3:/);
});
