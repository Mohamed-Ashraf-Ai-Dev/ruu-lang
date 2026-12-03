import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';
const cases = {
  optional: 'let x=100;let o:?int64=5;match o {some(x)=>print(to_string(x)),none=>{}}',
  enum: 'let x=100;match E::A(5){E::A(x)=>print(to_string(x))}',
  tuple: 'let x=100;match (5,"s"){(x,s)=>print(to_string(x))}',
};
for (const [name,body] of Object.entries(cases)) test(`match ${name} cannot reuse an existing local`,()=>{
  const source='enum E {A(int64)} fn main(){'+body+'}';
  const ds=checkSource(source).diagnostics.filter(d=>d.severity==='error');
  assert.ok(ds.some(d=>d.code==='E0102'&&d.line===1&&d.col>0),JSON.stringify(ds));
});
test('separate arms may reuse a fresh payload name',()=>{
  const ds=checkSource('enum E{A(int64),B(int64)}fn main(){match E::A(5){E::A(x)=>print(to_string(x)),E::B(x)=>print(to_string(x))}}').diagnostics.filter(d=>d.severity==='error');
  assert.deepEqual(ds,[]);
});

test('LLVM refuses an optional payload collision even if the checker is bypassed', async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { compileFileToIr } = await import('../compiler/ir/run.js');
  const { llvmInternals } = await import('../compiler/backend/llvm.js');
  const dir=mkdtempSync(join(tmpdir(),'ruu-pattern-defense-'));
  try {
    const file=join(dir,'main.ruu');
    writeFileSync(file,'fn f(x:int64){let o:?int64=5;match o {some(y)=>print(to_string(y)),none=>{}}}fn main(){f(100);}');
    const {optimized}=compileFileToIr(file);
    function edit(n){if(!n||typeof n!=='object')return;if(n.type==='BindingPattern'&&n.name==='y')n.name='x';for(const [k,v] of Object.entries(n))if(k!=='ty'&&k!=='resolved')edit(v);}
    edit(optimized.program);
    assert.throws(()=>new llvmInternals.Generator(optimized.env).program(optimized.program),e=>e.line===1&&e.col>0&&/optional pattern binding.*shadows|pointer-backed optional/.test(e.message));
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
