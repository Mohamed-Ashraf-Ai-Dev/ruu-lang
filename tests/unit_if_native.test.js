import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { compileFileToIr } from '../compiler/ir/run.js';
import { llvmInternals } from '../compiler/backend/llvm.js';
const dir=mkdtempSync(join(tmpdir(),'ruu-unit-if-'));
test.after(()=>rmSync(dir,{recursive:true,force:true}));
const file=join(dir,'main.ruu');
writeFileSync(file,'fn main(){var i=0;while i<3 {i+=1;if i>1 {print(to_string(i));}}}');
test('unit if without else at the end of a loop lowers as control flow',()=>{
  const {optimized}=compileFileToIr(file);
  assert.doesNotThrow(()=>new llvmInternals.Generator(optimized.env).program(optimized.program));
});
for(const backend of ['llvm','wasm'])test(`unit if at loop tail executes on ${backend}`,{skip:!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const out=join(dir,backend);
 const b=spawnSync(process.execPath,['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8'});
 assert.equal(b.status,0,b.stderr);
 const run=backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8'}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});
 assert.equal(run.status,0,run.stderr);assert.equal(run.stdout,'2\n3\n');
});

for(const backend of ['llvm','wasm'])test(`match-arm block tail unit if executes on ${backend}`,{skip:!llvmInternals.findZig()&&'Zig unavailable'},()=>{
 const input=join(dir,'match-arm.ruu'),out=join(dir,'match-arm-'+backend);
 writeFileSync(input,'enum E{Ok(string),Err}fn main(){var n=0;match E::Ok("line"){E::Ok(l)=>{n+=1;if n<4{print(l);}},E::Err=>{}}}');
 const b=spawnSync(process.execPath,['bin/ruu.js','build',input,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8'});assert.equal(b.status,0,b.stderr);
 const r=backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8'}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'line\n');
});
