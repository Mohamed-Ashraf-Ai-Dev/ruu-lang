import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSource} from '../compiler/semantic/checker.js';
import {compileFileToIr} from '../compiler/ir/run.js';
import {getBackend} from '../compiler/backend/index.js';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const errors=s=>checkSource(s).diagnostics.filter(d=>d.severity==='error');

test('an unresolved enum payload does not produce a false exhaustiveness error',()=>{
 const ds=errors('enum E { A(int), B } fn f(e:E) { match e { E::A(x) => print("x") } }');
 assert.deepEqual(ds.map(d=>d.code),['E0101']);
});
test('invalid nested, wrong-enum and arity patterns suppress only exhaustiveness cascades',()=>{
 for(const pattern of ['A((true,x))','C(x)','A()']) {
  const ds=errors(`enum E { A(int32), B } fn f(e:E) { match e { ${pattern} => print("x") } }`);
  assert.ok(ds.some(d=>d.code==='E0212'));assert.ok(ds.every(d=>d.code!=='E0213'));
 }
 const ds=errors('enum E { A(int), B } fn f(e:E) { match e { A(x) => missing } }');
 assert.ok(ds.some(d=>d.code==='E0100'));assert.ok(ds.every(d=>d.code!=='E0213'));
});
test('valid but incomplete patterns still report missing variants, including body errors',()=>{
 for(const body of ['print("x")','missing']) {
  const ds=errors(`enum E { A(int32), B } fn f(e:E) { match e { A(x) => ${body} } }`);
  assert.ok(ds.some(d=>d.code==='E0213' && d.message==='non-exhaustive match: missing B'));
 }
});
test('LLVM compiles a function-valued return',t=>{
 const llvm=getBackend('llvm');
 if(!llvm.available().ok) return t.skip('Zig is unavailable');
 const dir=mkdtempSync(join(tmpdir(),'ruu-refusal-'));
 try {
  const file=join(dir,'case.ruu');
  writeFileSync(file,'\n\nfn maker() -> fn(int32) -> int32 { return |x:int32| x+1; }\nfn main() { let f=maker(); print(to_string(f(2))); }');
  // This construct used to be refused at the return annotation; closures are representable
  // now, so the check is that it lowers instead of refusing.
  const {optimized}=compileFileToIr(file);
  assert.doesNotThrow(()=>llvm.emit(optimized));
 }finally{rmSync(dir,{recursive:true,force:true});}
});
