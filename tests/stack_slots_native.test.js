import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {llvmInternals} from '../compiler/backend/llvm.js';
const dir=mkdtempSync(join(tmpdir(),'ruu-stack-slots-'));
test.after(()=>rmSync(dir,{recursive:true,force:true}));
function run(source,backend,name){
 const file=join(dir,name+'.ruu'),out=join(dir,name+'-'+backend);writeFileSync(file,source);
 if(backend==='interp')return spawnSync(process.execPath,['bin/ruu.js','run',file],{encoding:'utf8',timeout:180000});
 const b=spawnSync(process.execPath,['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8',timeout:60000});assert.equal(b.status,0,b.stderr);
 if(backend!=='js'){
  let entry=false;
  for(const line of readFileSync(join(out,'program.ll'),'utf8').split('\n')){
   if(line.startsWith('define '))entry=true;
   else if(/^[\w.]+:$/.test(line)&&line!=='entry:')entry=false;
   if(line.includes(' = alloca '))assert.ok(entry,`non-entry stack slot: ${line}`);
  }
 }
 return backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8',timeout:180000}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8',timeout:180000});
}
for(const backend of ['interp','js','llvm','wasm'])test(`5M Vec growth and iteration on ${backend}`,{skip:['llvm','wasm'].includes(backend)&&!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const r=run('fn main(){var v:Vec<int64> = Vec::new();var i:int64=0;while i<5000000{v.push(i*3);i=i+1;}var sum:int64=0;for x in v{sum+=x;}print(to_string(sum));}',backend,'vec64');
 assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'37499992500000\n');
});
const cases={
 range:['fn main(){var sum:int64=0;for i in 0..10000000{let n=i as int64;sum+=n;}print(to_string(sum));}','49999995000000\n'],
 vec32:['fn main(){var v:Vec<int32> = Vec::new();var i:int32=0;while i<5000000{v.push(i);i+=1;}var sum:int64=0;for x in v{sum+=x as int64;}print(to_string(sum));}','12499997500000\n'],
 strings:['fn main(){var v:Vec<string> = Vec::new();var i:int64=0;while i<5000000{v.push("x");i+=1;}var sum:int64=0;for x in v{sum+=len(x) as int64;}print(to_string(sum));}','5000000\n'],
 locals:['fn main(){var i:int64=0;var sum:int64=0;while i<10000000{let x=i;sum+=x;i+=1;}print(to_string(sum));}','49999995000000\n'],
 match:['fn main(){var i:int64=0;var sum:int64=0;while i<10000000{let x:int64=match i%2{0=>1,_=>2};sum+=x;i+=1;}print(to_string(sum));}','15000000\n'],
 closure:['fn main(){let f=|n:int64|->int64{var x=n;x+=1;return x;};var i:int64=0;var sum:int64=0;while i<10000000{sum+=f(i);i+=1;}print(to_string(sum));}','50000005000000\n'],
 struct:['struct P{x:int64} fn main(){var i:int64=0;var sum:int64=0;while i<10000000{let p=P{x:i};sum+=p.x;i+=1;}print(to_string(sum));}','49999995000000\n'],
 map:['fn main(){var m=collections::map_new();var i:int64=0;while i<100000{m=collections::map_set(m,to_string(i),i);i+=1;}let values=collections::map_values(m);var sum:int64=0;for x in values{sum+=x;}print(to_string(sum));}','4999950000\n'],
};
for(const backend of ['llvm','wasm'])for(const [name,[source,want]]of Object.entries(cases))test(`${name} stack slots stay bounded on ${backend}`,{skip:!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const r=run(source,backend,name);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,want);
});
