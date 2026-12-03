import test from 'node:test';import assert from 'node:assert/strict';
import {checkSource} from '../compiler/semantic/checker.js';
const errors=s=>checkSource(s).diagnostics.filter(d=>d.severity==='error');
const main=b=>'fn main(){'+b+'}';
const negatives=[
 'var x:int32;print(to_string(x));',
 'var x:int32;print("x={x}");',
 'var x:int32;x+=1;',
 'var x:int32;x=x+1;',
 'var x:int32;if true{x=1;}print(to_string(x));',
 'var x:int32;while false{x=1;}print(to_string(x));',
 'var x:int32;for i in 0..1{x=1;}print(to_string(x));',
 'var x:int32;{var x:int32=1;}print(to_string(x));',
 'var x:int32;let f=||->int32{return x;};',
 'var x:int32;let r=&x;',
 'var i=0;while i<5{var x:int32;if i%2==0{x=i;}if i%2==1{print(to_string(x));}i=i+1;}',
];
for(const [i,body]of negatives.entries())test(`reject maybe-unassigned local ${i}`,()=>{
 const ds=errors(main(body));assert.ok(ds.some(d=>d.code==='E0220'),JSON.stringify(ds));
 const d=ds.find(d=>d.code==='E0220');assert.ok(d.line>0&&d.col>0);
});
const positives=[
 'var x:int32;x=1;print(to_string(x));',
 'var x:int32;if true{x=1;}else{x=2;}print(to_string(x));',
 'var x:int32;if true{return;}else{x=2;}print(to_string(x));',
 'var x:int32;{x=1;}print(to_string(x));',
 'var x:int32;x=1;while false{x+=1;}print(to_string(x));',
 'var x:int32;x=1;{var x:int32; x=2;print(to_string(x));}print(to_string(x));',
 'var x:int32;match true{true=>{x=1;},false=>{x=2;}}print(to_string(x));',
];
for(const[i,body]of positives.entries())test(`accept definitely-assigned local ${i}`,()=>assert.deepEqual(errors(main(body)),[]));

import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {spawnSync} from 'node:child_process';
import {llvmInternals} from '../compiler/backend/llvm.js';
const dir=mkdtempSync(join(tmpdir(),'ruu-definite-'));test.after(()=>rmSync(dir,{recursive:true,force:true}));
for(const backend of ['interp','js','llvm','wasm'])test(`definite-assignment rejection and success on ${backend}`,{skip:['llvm','wasm'].includes(backend)&&!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const file=join(dir,backend+'.ruu'),out=join(dir,backend);
 const call=()=>spawnSync(process.execPath,backend==='interp'?['bin/ruu.js','run',file]:['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8'});
 writeFileSync(file,main(negatives.at(-1)));const bad=call();assert.equal(bad.status,1);assert.match(bad.stderr,/:1:\d+: error\[E0220\]/);assert.doesNotMatch(bad.stderr,/runtime error|TypeError|<error>/);
 writeFileSync(file,main('var x:int32;if true{x=7;}else{x=8;}print(to_string(x));'));let good=call();assert.equal(good.status,0,good.stderr);
 if(backend!=='interp')good=backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8'}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});
 assert.equal(good.status,0,good.stderr);assert.equal(good.stdout,'7\n');
});
