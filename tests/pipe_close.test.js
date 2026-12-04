import test from 'node:test';import assert from 'node:assert/strict';import{mkdtempSync,writeFileSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';import{spawn,spawnSync}from'node:child_process';
const dir=mkdtempSync(join(tmpdir(),'ruu-pipe-')),file=join(dir,'main.ruu'),out=join(dir,'js');test.after(()=>rmSync(dir,{recursive:true,force:true}));
writeFileSync(file,'fn main(){var i=0;while i<200000{print("line");i+=1;}}');
async function closed(args){return await new Promise((resolve,reject)=>{const p=spawn(process.execPath,args,{stdio:['ignore','pipe','pipe']});let err='';p.stderr.on('data',b=>err+=b);p.stdout.destroy();p.on('error',reject);p.on('close',(code,signal)=>resolve({code,signal,err}));});}
test('run and CLI build exit quietly when their output pipe closes',{timeout:30000},async()=>{
 // 141 = 128 + SIGPIPE: the language's rule (docs/REFERENCE.md) is to stop at once when stdout's
 // reader is gone, with that code and nothing on stderr. A writer that keeps going either spins or
 // reports a write error the reader caused, and neither is the program's fault.
 // `run` prints the program's 200,000 lines, so the closed reader is a real EPIPE: 141. `build`
 // prints a couple of lines and may finish before the close lands, so it exits 0 or 141; what must
 // hold either way is that it never complains on stderr about a write the reader caused.
 {const r=await closed(['bin/ruu.js','run',file]);assert.equal(r.code,141,r.err);assert.equal(r.err,'');}
 {const r=await closed(['bin/ruu.js','build',file,'--backend=js','--out='+out]);assert.ok(r.code===0||r.code===141,`build exited ${r.code}`);assert.equal(r.err,'');}
});
test('standalone JS exits quietly when its output pipe closes',{timeout:30000},async()=>{
 const b=spawnSync(process.execPath,['bin/ruu.js','build',file,'--backend=js','--out='+out],{encoding:'utf8'});assert.equal(b.status,0,b.stderr);
 const r=await closed([join(out,'program.mjs')]);assert.equal(r.code,141,r.err);assert.equal(r.err,'');
});
test('open pipe retains the complete output, without truncating the tail',{timeout:30000},()=>{
 const r=spawnSync(process.execPath,['bin/ruu.js','run',file],{encoding:'utf8',maxBuffer:4<<20});assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'line\n'.repeat(200000));
});
