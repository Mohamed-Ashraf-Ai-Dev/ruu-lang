import test from 'node:test';import assert from 'node:assert/strict';import{mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';import{spawnSync}from'node:child_process';import{llvmInternals}from'../compiler/backend/llvm.js';
const dir=mkdtempSync(join(tmpdir(),'ruu-path-trap-'));test.after(()=>rmSync(dir,{recursive:true,force:true}));
for(const nested of [false,true])test(`trap paths are entry-relative across all backends: ${nested}`,()=>{
 const root=join(dir,String(nested));mkdirSync(join(root,'lib'),{recursive:true});const file=join(root,'main.ruu');
 writeFileSync(file,nested?'import lib.fail;fn main(){fail::crash(0);}':'fn crash(n:int64){print(to_string(1/n));}fn main(){crash(0);}');
 if(nested)writeFileSync(join(root,'lib','fail.ruu'),'pub fn crash(n:int64){print(to_string(1/n));}');
 const a=spawnSync(process.execPath,['bin/ruu.js','run',file],{encoding:'utf8'});assert.equal(a.status,1);assert.doesNotMatch(a.stderr,/\/tmp\//);
 for(const backend of ['js',...(llvmInternals.findZig()?['llvm','wasm']:[])]){
  const out=join(root,backend);const b=spawnSync(process.execPath,['bin/ruu.js','build',file,'--fs-open',`--backend=${backend}`,`--out=${out}`],{encoding:'utf8'});assert.equal(b.status,0,b.stderr);
  const r=backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8'}):spawnSync(process.execPath,[...(backend==='wasm'?['--disable-warning=ExperimentalWarning']:[]),join(out,'program.mjs')],{encoding:'utf8'});assert.equal(r.status,1);assert.equal(r.stderr,a.stderr);
  if(backend==='llvm'||backend==='wasm'){const ir=readFileSync(join(out,'program.ll'),'utf8');assert.equal(ir.includes(root),false);}
 }
});
