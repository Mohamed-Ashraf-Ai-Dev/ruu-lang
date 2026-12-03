import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
const dir=mkdtempSync(join(tmpdir(),'ruu-map-tree-'));
test.after(()=>rmSync(dir,{recursive:true,force:true}));
const source=`fn main(){
 var m=collections::map_new();var i:int64=0;
 while i<100000{m=collections::map_set(m,to_string(i),i);i+=1;}
 let snapshot=core::clone(&m); m=collections::map_set(m,"0",-1);m=collections::map_remove(m,"99999");
 print(to_string(collections::map_len(snapshot)));print(to_string(collections::map_len(m)));
 print(to_string(collections::map_get(snapshot,"0")??-2));print(to_string(collections::map_get(m,"0")??-2));
 print(to_string(collections::map_has(snapshot,"99999")));print(to_string(collections::map_has(m,"99999")));
 var a=collections::map_new();a=collections::map_set(a,"b",2);a=collections::map_set(a,"a",1);a=collections::map_set(a,"c",3);
 let keep=core::clone(&a);a=collections::map_remove(a,"b");a=collections::map_remove(a,"missing");
 print(to_string(collections::map_keys(a)));print(to_string(collections::map_values(a)));
 let merged=collections::map_merge(keep,core::clone(&a));print(to_string(collections::map_keys(merged)));print(to_string(collections::map_values(merged)));
 var u=collections::map_new();u=collections::map_set(u,"界",2);u=collections::map_set(u,"é",1);u=collections::map_set(u,"😀",3);
 print(to_string(collections::map_keys(u)));
 var j:int64=0;while j<1000{a=collections::map_set(a,to_string((j*7919)%1000),j);j+=1;}
 j=0;while j<1000{a=collections::map_remove(a,to_string((j*31)%1000));j+=1;}
 print(to_string(collections::map_keys(a)));
}`;
const want='100000\n99999\n0\n-1\ntrue\nfalse\n[a, c]\n[1, 3]\n[a, b, c]\n[1, 2, 3]\n[é, 界, 😀]\n[a, c]\n';
function run(source,backend){
 const file=join(dir,backend+'.ruu'),out=join(dir,backend);writeFileSync(file,source);
 if(backend==='interp')return spawnSync(process.execPath,['bin/ruu.js','run',file],{encoding:'utf8',timeout:20000});
 const b=spawnSync(process.execPath,['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8',timeout:60000});assert.equal(b.status,0,b.stderr);
 return backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8',timeout:20000}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8',timeout:20000});
}
for(const backend of ['interp','js','llvm','wasm'])test(`100k persistent Map preserves snapshots and sorted enumeration on ${backend}`,{skip:['llvm','wasm'].includes(backend)&&!llvmInternals.findZig()&&'Zig unavailable'},()=>{const r=run(source,backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,want);});
for(const backend of ['interp','js'])test(`materialized Map fields remain independent values on ${backend}`,()=>{
 const r=run(`fn main(){var m=collections::map_new();m=collections::map_set(m,"a",1);var snapshot=core::clone(&m);print(to_string(m.keys.len()));snapshot=collections::map_set(snapshot,"b",2);print(to_string(collections::map_keys(m)));print(to_string(collections::map_keys(snapshot)));let duplicate=core::clone(&m);print(to_string(duplicate));}`,backend);
 assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'1\n[a]\n[a, b]\nMap { keys: [a], values: [1] }\n');
});

test('Map field mutation and core::clone retain independent values', async () => {
 const {createRegistry}=await import('../std/registry.js');
 const reg=createRegistry({out:()=>{},err:()=>{},readStdin:()=>null});
 const call=(name,...args)=>reg.call(name,args);
 const m=call('collections::map_set',call('collections::map_new'),'a',1n);
 const snapshot=call('core::clone',m);
 m.f.values.$vec[0]=9n;
 assert.equal(call('collections::map_get',m,'a'),9n);
 assert.equal(call('collections::map_get',snapshot,'a'),1n);
 const copy=call('core::clone',m);copy.f.keys.$vec[0]='b';
 assert.equal(call('collections::map_has',m,'a'),true);
 assert.equal(call('collections::map_has',copy,'b'),true);
 const bad={$s:'Map',f:{keys:{$vec:['a']},values:{$vec:[]}}};
 assert.equal(call('collections::map_len',bad).tag,'Err');
});

for(const backend of ['interp','js','llvm','wasm'])test(`Map key pools and UTF-16 ordering on ${backend}`,{skip:['llvm','wasm'].includes(backend)&&!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const r=run(`fn main(){
  var m=collections::map_new();
  m=collections::map_set(m,"a😀",1);m=collections::map_set(m,"a\ue000",2);
  m=collections::map_set(m,"aé",3);m=collections::map_set(m,"aa",4);m=collections::map_set(m,"",5);
  let snapshot=core::clone(&m);
  m=collections::map_set(m,"aa",4);m=collections::map_remove(m,"absent");
  print(to_string(collections::map_keys(m)));print(to_string(collections::map_values(m)));
  var key="${'x'.repeat(65536)}";
  m=collections::map_set(m,key,9);key+="y";m=collections::map_set(m,key,10);
  print(to_string(collections::map_get(m,key)??-1));
  print(to_string(collections::map_len(snapshot)));print(to_string(collections::map_len(m)));
 }`,backend);
 assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'[, aa, aé, a😀, a\ue000]\n[5, 4, 3, 1, 2]\n10\n5\n7\n');
});
