import test from 'node:test';import assert from 'node:assert/strict';import{mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';import{spawnSync}from'node:child_process';import{llvmInternals}from'../compiler/backend/llvm.js';
const dir=mkdtempSync(join(tmpdir(),'ruu-reloc-fs-'));test.after(()=>rmSync(dir,{recursive:true,force:true}));const cli=new URL('../bin/ruu.js',import.meta.url).pathname;
for(const backend of ['js','llvm','wasm'])test(`relocatable cwd, explicit root and env override on ${backend}`,{skip:backend!=='js'&&!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const src=join(dir,backend+'-src'),cwd=join(dir,backend+'-cwd'),other=join(dir,backend+'-other');for(const d of[src,cwd,other])mkdirSync(d);const file=join(src,'main.ruu');writeFileSync(file,'fn main(){match fs::read_text("data.txt"){Ok(s)=>print(s),Err(e)=>print(e.code)}}');writeFileSync(join(src,'data.txt'),'source');writeFileSync(join(cwd,'data.txt'),'runtime');writeFileSync(join(other,'data.txt'),'override');
 for(const explicit of[false,true]){
  const out=join(dir,backend+'-out-'+explicit);const b=spawnSync(process.execPath,[cli,'build',file,`--backend=${backend}`,`--out=${out}`,...(explicit?[`--fs-root=${src}`]:[])],{encoding:'utf8'});assert.equal(b.status,0,b.stderr);
  for(const override of[false,true]){const env={...process.env,...(override?{RUU_FS_ROOT:other}:{})};const r=backend==='llvm'?spawnSync(join(out,'program'),[],{cwd,env,encoding:'utf8'}):spawnSync(process.execPath,[join(out,'program.mjs')],{cwd,env,encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,(override?'override':explicit?'source':'runtime')+'\n');}
  if(!explicit){const artifact=readFileSync(join(out,backend==='js'?'program.mjs':backend==='llvm'?'program':'program.wasm'));assert.equal(artifact.includes(Buffer.from(src)),false);}
 }
});
