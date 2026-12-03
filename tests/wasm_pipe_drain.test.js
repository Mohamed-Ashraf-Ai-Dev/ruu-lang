import test from 'node:test';import assert from 'node:assert/strict';import{mkdtempSync,writeFileSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';import{spawnSync}from'node:child_process';import{llvmInternals}from'../compiler/backend/llvm.js';
const dir=mkdtempSync(join(tmpdir(),'ruu-wasm-drain-'));test.after(()=>rmSync(dir,{recursive:true,force:true}));
test('WASM completes all200000lines through a captured pipe30times',{timeout:120000,skip:!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const file=join(dir,'main.ruu'),out=join(dir,'wasm');writeFileSync(file,'fn main(){var i=0;while i<200000{print("line");i+=1;}}');
 const b=spawnSync(process.execPath,['bin/ruu.js','build',file,'--backend=wasm','--out='+out],{encoding:'utf8',timeout:60000});assert.equal(b.status,0,b.stderr);
 const expected='line\n'.repeat(200000);
 for(let i=0;i<30;i++){const r=spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8',maxBuffer:4<<20,timeout:20000});assert.equal(r.status,0,r.stderr);assert.equal(r.stdout.length,expected.length,`run${i+1}`);assert.equal(r.stdout,expected);}
});

for(const stderr of [false,true])test(`WASM ${stderr?'stderr':'stdout'} retries complete410000byte output30times`,{timeout:120000,skip:!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const file=join(dir,stderr?'err.ruu':'big1.ruu'),out=join(dir,stderr?'err':'big1'),line='x'.repeat(40);
 writeFileSync(file,`fn main(){var i=0;while i<10000{${stderr?'io::eprint_line':'print'}("${line}");i+=1;}}`);
 const b=spawnSync(process.execPath,['bin/ruu.js','build',file,'--backend=wasm','--out='+out],{encoding:'utf8',timeout:60000});assert.equal(b.status,0,b.stderr);
 for(let i=0;i<30;i++){const r=spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8',maxBuffer:4<<20,timeout:20000,env:{...process.env,NODE_NO_WARNINGS:'1'}});assert.equal(r.status,0,r.stderr);assert.equal(stderr?r.stderr:r.stdout,(line+'\n').repeat(10000),`run${i+1}`);}
});
