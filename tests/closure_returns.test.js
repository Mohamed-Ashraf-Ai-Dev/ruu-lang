import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';
import { runSource } from '../compiler/interpreter/interpreter.js';
const prefix='fn ap(f:fn(int64)->int64,x:int64)->int64{return f(x);}';
test('context-typed closure block returns from the closure',()=>{
 const source=prefix+'fn main(){print(to_string(ap(|x|{return x+1;},1)));}';
 assert.deepEqual(checkSource(source).diagnostics.filter(d=>d.severity==='error'),[]);
 const out=[];runSource(source,{out:s=>out.push(s)});assert.deepEqual(out,['2']);
});
test('all explicit returns and the body tail must agree',()=>{
 const bad=[prefix+'fn main(){let f=|x:int64|{if x>0{return x;}return "bad";};}',prefix+'fn main(){let f=|x:int64|{if x>0{return x;}"bad"};}'];
 for(const source of bad)assert.ok(checkSource(source).diagnostics.some(d=>d.code==='E0200'));
});
test('Result closure return and try follow expected function result',()=>{
 const source='fn ap(f:fn(string)->Result<int64>)->Result<int64>{return f("2");}fn main(){let r=ap(|s|{let n=string::parse_int(s)?;return core::ok(n);});}';
 assert.deepEqual(checkSource(source).diagnostics.filter(d=>d.severity==='error'),[]);
});

test('closure return executes on JS, LLVM and WASM',async()=>{
 const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs');const{tmpdir}=await import('node:os');const{join}=await import('node:path');const{spawnSync}=await import('node:child_process');
 const{llvmInternals}=await import('../compiler/backend/llvm.js');
 const dir=mkdtempSync(join(tmpdir(),'ruu-closure-return-'));
 try{
  const file=join(dir,'main.ruu');writeFileSync(file,prefix+'fn main(){print(to_string(ap(|x|{return x+1;},1)));}');
  for(const backend of ['js',...(llvmInternals.findZig()?['llvm','wasm']:[])]){
   const out=join(dir,backend);const b=spawnSync(process.execPath,['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8'});assert.equal(b.status,0,b.stderr);
   const r=backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8'}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'2\n');
  }
 }finally{rmSync(dir,{recursive:true,force:true});}
});
