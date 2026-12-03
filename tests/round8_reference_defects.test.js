import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkSource } from '../compiler/semantic/checker.js';
import { coreCall, ref } from '../compiler/backend/runtime.js';
import { createRegistry } from '../std/registry.js';

const dir=mkdtempSync(join(tmpdir(),'ruu-round8-defects-'));
const cli=new URL('../bin/ruu.js',import.meta.url).pathname;
test.after(()=>rmSync(dir,{recursive:true,force:true}));
let serial=0;
function build(src) {
  const file=join(dir,`case${++serial}.ruu`), out=join(dir,`out${serial}`);
  writeFileSync(file,src);
  const r=spawnSync(process.execPath,[cli,'build',file,`--out=${out}`],{encoding:'utf8'});
  return {r,file,out};
}

test('a guard using pattern-bound data compiles and runs the same as the interpreter',()=>{
  const cases=[
    ['enum Shape { Circle(int32), Dot } fn main() { let s = Shape::Circle(5); match s { Shape::Circle(r) if r > 3 => print("large"), _ => print("small") } }','large\n'],
    ['fn main() { match (4, 5) { (a, b) if a < b => print("less"), _ => print("other") } }','less\n'],
    ['fn main() { match 4 { n if n > 3 => print("large"), _ => print("small") } }','large\n'],
  ];
  for (const [body,want] of cases) {
    const {r,file,out}=build(body);
    assert.equal(r.status,0,r.stderr);
    const a=spawnSync(process.execPath,[cli,'run',file],{encoding:'utf8'});
    const b=spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});
    assert.equal(b.status,0,b.stderr);
    assert.doesNotMatch(b.stderr,/ReferenceError/);
    assert.equal(b.stdout,a.stdout);
    assert.equal(b.stdout,want);
  }
});

test('literal and wildcard match guards keep working',()=>{
  const {r,file,out}=build('fn main() { var cutoff = 3; match 4 { 4 if cutoff < 2 => print("wrong"), _ if cutoff == 3 => print("yes"), _ => print("wrong") } }');
  assert.equal(r.status,0,r.stderr);
  const a=spawnSync(process.execPath,[cli,'run',file],{encoding:'utf8'});
  const b=spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});
  assert.equal(a.status,0,a.stderr);assert.equal(b.status,0,b.stderr);assert.equal(b.stdout,a.stdout);assert.equal(b.stdout,'yes\n');
});

test('type_name covers every documented value shape without changing the interpreter',()=>{
  const registry=createRegistry();
  const values=[
    [undefined,'unit'],[null,'none'],[1n,'int'],[1.5,'float'],[true,'bool'],['x','string'],
    [new Uint8Array([1]),'bytes'],[{$secret:new Uint8Array([1])},'secret'],
    [{d:true,u:10n,s:1,m:false},'decimal'],[{d:true,u:10n,s:1,m:true},'money'],
    [[1n,2n],'array'],[{$vec:[1n]},'vec'],[{$s:'P',f:{}},'struct:P'],
    [{$e:'E',tag:'A',vals:[]},'enum:E'],[{$t:[1n,true]},'tuple'],
    [{$r:{get:()=>null,set:()=>{}}},'reference'],[{$fn:()=>{}},'unknown'],
    [{},'unknown'],[()=>{},'unknown'],[Symbol('x'),'unknown'],
  ];
  for (const [value,expected] of values) {
    assert.equal(registry.call('core::type_name',[value]),expected);
    // coreCall is after the native adapter's dereference step; a reference passed
    // directly here is dereferenced just like a source-level std call.
    if (!value?.$r) assert.equal(coreCall('core::type_name',[value]),expected);
  }
  assert.equal(coreCall('core::type_name',[ref(()=>1n,()=>{})]),'int');
});

test('type_name agrees in compiled source for values, containers, closures and borrows',()=>{
  const {r,file,out}=build(`
struct P { x: int32 }
enum E { A }
fn noop() { }
fn main() {
  print(core::type_name(1 as int8)); print(core::type_name(1 as uint64));
  print(core::type_name(1.5)); print(core::type_name(true)); print(core::type_name("s"));
  print(core::type_name(none)); print(core::type_name(noop()));
  print(core::type_name(crypto::utf8("b"))); print(core::type_name(crypto::secret_from_bytes(crypto::utf8("s"))));
  print(core::type_name(1.0d)); print(core::type_name([1,2]));
  let v: Vec<int32> = Vec::from([1,2]); print(core::type_name(&v));
  print(core::type_name(P { x: 1 })); print(core::type_name(E::A));
  print(core::type_name((1,true))); let f = || 1; print(core::type_name(f));
  print(core::type_name(Result::Ok(1)));
}`);
  assert.equal(r.status,0,r.stderr);
  const a=spawnSync(process.execPath,[cli,'run',file],{encoding:'utf8'});
  const b=spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});
  assert.equal(a.status,0,a.stderr);assert.equal(b.status,0,b.stderr);assert.equal(b.stdout,a.stdout);
  assert.equal(b.stdout,'int\nint\nfloat\nbool\nstring\nnone\nunit\nbytes\nsecret\ndecimal\narray\nvec\nstruct:P\nenum:E\ntuple\nunknown\nenum:Result\n');
});

const errors=src=>checkSource(src).diagnostics.filter(d=>d.severity==='error');
test('a mutable Vec receiver conflicts with a live shared borrow, using E0705',()=>{
  for (const action of ['v.push(4)','v.pop()','v.clear()','v.set(0,4)']) {
    const ds=errors(`fn main() { var v: Vec<int32> = Vec::from([1]); let r = &v; ${action}; print(to_string(r.len())); }`);
    assert.deepEqual(ds.map(d=>d.code),['E0705'],action);
    assert.match(ds[0].message,/'v'.*borrowed/);
    assert.ok(ds[0].line>0 && ds[0].col>0);
  }
});

test('mutable receiver conflict also covers fields and user methods; expired borrows remain valid',()=>{
  assert.deepEqual(errors('struct P { n: int32 } impl P { fn bump(&mut self) { self.n += 1; } } fn main() { var p = P { n: 0 }; let r = &p; p.bump(); print(to_string(r.n)); }').map(d=>d.code),['E0705']);
  assert.deepEqual(errors('struct Bag { items: Vec<int32> } fn main() { var b = Bag { items: Vec::from([1]) }; let r = &b.items; b.items.push(4); print(to_string(r.len())); }').map(d=>d.code),['E0705']);
  assert.deepEqual(errors('fn main() { var v: Vec<int32> = Vec::new(); let r = &v; print(to_string(r.len())); v.push(4); }'),[]);
  assert.deepEqual(errors('fn mutate(v: &mut Vec<int32>) { v.push(4); } fn main() { var v: Vec<int32> = Vec::new(); mutate(&mut v); }'),[]);
});
