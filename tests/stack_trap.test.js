import test from 'node:test';import assert from 'node:assert/strict';import{mkdtempSync,writeFileSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';import{spawnSync}from'node:child_process';import{llvmInternals}from'../compiler/backend/llvm.js';
const dir=mkdtempSync(join(tmpdir(),'ruu-stack-'));test.after(()=>rmSync(dir,{recursive:true,force:true}));
for(const backend of ['interp','js','llvm','wasm'])test(`recursion gives a located stack trap on ${backend}`,{skip:['llvm','wasm'].includes(backend)&&!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const file=join(dir,backend+'.ruu'),out=join(dir,backend);writeFileSync(file,'fn deep(n:int64)->int64{return deep(n+1)+1;}fn main(){print(to_string(deep(0)));}');
 let r;if(backend==='interp')r=spawnSync(process.execPath,['bin/ruu.js','run',file],{encoding:'utf8'});else{const b=spawnSync(process.execPath,['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8'});assert.equal(b.status,0,b.stderr);r=backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8'}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});}
 assert.equal(r.status,1,r.stderr);assert.equal(r.signal,null);assert.match(r.stderr,/:1:1: runtime error \[stack\] call depth limit exceeded/);assert.doesNotMatch(r.stderr,/RangeError|internal error|Maximum call stack/);
});

test('a recursing test fails without aborting later tests',()=>{
 const file=join(dir,'tests.ruu');writeFileSync(file,'fn deep(n:int64)->int64{return deep(n+1)+1;}fn test_bad(){print(to_string(deep(0)));}fn test_after(){print("still running");}');
 const r=spawnSync(process.execPath,['bin/ruu.js','test',file],{encoding:'utf8'});assert.equal(r.status,1,r.stderr);assert.match(r.stdout,/FAIL test_bad/);assert.match(r.stdout,/ok\s+test_after/);
});

for(const backend of ['interp','js','llvm','wasm'])test(`5000 recursive calls succeed on ${backend}`,{skip:['llvm','wasm'].includes(backend)&&!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const file=join(dir,'finite-'+backend+'.ruu'),out=join(dir,'finite-'+backend);writeFileSync(file,'fn deep(n:int64)->int64{if n==0{return 0;}return deep(n-1)+1;}fn main(){print(to_string(deep(5000)));}');
 let r;if(backend==='interp')r=spawnSync(process.execPath,['bin/ruu.js','run',file],{encoding:'utf8'});else{const b=spawnSync(process.execPath,['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8'});assert.equal(b.status,0,b.stderr);r=backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8'}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});}
 assert.equal(r.status,0,r.stderr);assert.equal(r.signal,null);assert.equal(r.stdout,'5000\n');
});

for(const [name,body,expected] of [
 ['chain','print(to_string(1'+'+1'.repeat(4999)+'));','5000\n'],
 ['ifs','var x=1;'+'if x==1 {'.repeat(400)+'print("deep");'+'}'.repeat(400),'deep\n'],
])for(const backend of ['interp','js','llvm','wasm'])test(`${name} large source succeeds on ${backend}`,{skip:['llvm','wasm'].includes(backend)&&!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const file=join(dir,name+'-'+backend+'.ruu'),out=join(dir,name+'-'+backend);writeFileSync(file,'fn main(){'+body+'}');
 let r;if(backend==='interp')r=spawnSync(process.execPath,['bin/ruu.js','run',file],{encoding:'utf8'});else{const b=spawnSync(process.execPath,['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8'});assert.equal(b.status,0,b.stderr);r=backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8'}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});}
 assert.equal(r.status,0,r.stderr);assert.equal(r.signal,null);assert.equal(r.stdout,expected);
});
