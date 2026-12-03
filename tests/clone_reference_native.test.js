import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {spawnSync} from 'node:child_process';
import {llvmInternals} from '../compiler/backend/llvm.js';
const dir=mkdtempSync(join(tmpdir(),'ruu-clone-ref-'));test.after(()=>rmSync(dir,{recursive:true,force:true}));
const source=`struct P{x:int64}
fn main(){
 var s="a";{let r=&s;print(core::clone(r));}{let r=&mut s;print(core::clone(r));}
 var n:int64=42;{let r=&n;print(to_string(core::clone(r)));}{let r=&mut n;print(to_string(core::clone(r)));}
 var v:Vec<int64> = Vec::from([1,2]);
 {let r=&v;var copy=core::clone(r);copy.push(3);print(to_string(copy));}
 {let r=&mut v;var copy=core::clone(r);copy.push(4);print(to_string(copy));}print(to_string(v));
 var m=collections::map_new();m=collections::map_set(m,"a",1);
 {let r=&m;var copy=core::clone(r);copy=collections::map_set(copy,"b",2);print(to_string(collections::map_keys(copy)));}
 {let r=&mut m;var copy=core::clone(r);copy=collections::map_set(copy,"c",3);print(to_string(collections::map_keys(copy)));}print(to_string(collections::map_keys(m)));
 var p=P{x:7};{let r=&p;var copy=core::clone(r);copy.x=8;print(to_string(copy.x));}
 {let r=&mut p;var copy=core::clone(r);copy.x=9;print(to_string(copy.x));}print(to_string(p.x));
 print(core::clone(&s));print(core::clone(&mut s));
}`;
const want='a\na\n42\n42\n[1, 2, 3]\n[1, 2, 4]\n[1, 2]\n[a, b]\n[a, c]\n[a]\n8\n9\n7\na\na\n';
for(const backend of ['interp','js','llvm','wasm'])test(`clone bound shared and mutable references on ${backend}`,{skip:['llvm','wasm'].includes(backend)&&!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const file=join(dir,backend+'.ruu'),out=join(dir,backend);writeFileSync(file,source);let r;
 if(backend==='interp')r=spawnSync(process.execPath,['bin/ruu.js','run',file],{encoding:'utf8'});
 else{const b=spawnSync(process.execPath,['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8'});assert.equal(b.status,0,b.stderr);r=backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8'}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});}
 assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,want);
});
