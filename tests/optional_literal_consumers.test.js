import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';import{spawnSync}from'node:child_process';
import{llvmInternals}from'../compiler/backend/llvm.js';
const dir=mkdtempSync(join(tmpdir(),'ruu-opt-lit-'));test.after(()=>rmSync(dir,{recursive:true,force:true}));
const source=`fn echo(v:?int32)->?int32{return v;}
fn main(){
 let o:?int32=5;print(to_string(o));print(to_string(echo(o)));print(to_string(o??0));
 let b:?bool=true;print(to_string(b));
 let f:?float64=1.5;print(to_string(f));
 let s:?string="hi";print(to_string(s));
 let n:?int32=none;print(to_string(n));
 let copy=o;print(to_string(copy));
}`;
for(const backend of ['interp','js','llvm','wasm'])test(`optional literal bindings retain their representation on ${backend}`,{skip:['llvm','wasm'].includes(backend)&&!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const file=join(dir,backend+'.ruu'),out=join(dir,backend);writeFileSync(file,source);let r;
 if(backend==='interp')r=spawnSync(process.execPath,['bin/ruu.js','run',file],{encoding:'utf8'});
 else{const b=spawnSync(process.execPath,['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8'});assert.equal(b.status,0,b.stderr);r=backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8'}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});}
 assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'5\n5\n5\ntrue\n1.5\nhi\nnone\n5\n');
});
