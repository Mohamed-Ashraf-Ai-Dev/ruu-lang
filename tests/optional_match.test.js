import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSource} from '../compiler/semantic/checker.js';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
const cli=new URL('../bin/ruu.js',import.meta.url).pathname;
const dir=mkdtempSync(join(tmpdir(),'ruu-opt-match-'));test.after(()=>rmSync(dir,{recursive:true,force:true}));
const errors=s=>checkSource(s).diagnostics.filter(d=>d.severity==='error');
let serial=0;
function same(src,expected){const file=join(dir,`${++serial}.ruu`),out=join(dir,`out${serial}`);writeFileSync(file,src);const a=spawnSync(process.execPath,[cli,'run',file],{encoding:'utf8'});assert.equal(a.status,0,a.stderr);assert.equal(a.stdout,expected);const b=spawnSync(process.execPath,[cli,'build',file,`--out=${out}`],{encoding:'utf8'});assert.equal(b.status,0,b.stderr);const c=spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});assert.equal(c.status,0,c.stderr);assert.equal(c.stdout,expected);}
test('some and none bind payloads and select arms on interpreter and JS',()=>{
 same('fn read(x:?uint64)->uint64 {match x {some(v)=>v,none=>0}} fn main(){print(to_string(read(7)));print(to_string(read(none)));}','7\n0\n');
 same('fn read(x:?int32)->int32 {match x {some(v) if v>3=>v,some(v)=>v+1,none=>0}} fn main(){print(to_string(read(2)));print(to_string(read(8)));print(to_string(read(none)));}','3\n8\n0\n');
 same('fn main(){let x:?int32=2;match x {some(1)=>print("one"),some(v)=>print(to_string(v)),none=>print("none")}}','2\n');
});
test('optional match exhaustiveness respects guards and refutable payload patterns',()=>{
 for(const arms of ['some(v)=>v','none=>0','some(1)=>1,none=>0','some(v) if v>0=>v,none=>0'])assert.ok(errors(`fn f(x:?int32)->int32 {match x {${arms}}}`).some(d=>d.code==='E0213'),arms);
 assert.deepEqual(errors('fn f(x:?int32)->int32 {match x {some(v)=>v,none=>0}}'),[]);
 assert.deepEqual(errors('fn f(x:?int32)->int32 {match x {_=>0}}'),[]);
});
test('bad some patterns have located diagnostics and correct grammar',()=>{
 assert.ok(errors('fn f(x:?int32){match x {some()=>{},none=>{}}}').some(d=>d.code==='E0212'));
 assert.ok(errors('fn f(x:int32){match x {some(v)=>{},_=>{}}}').some(d=>d.code==='E0212'&&/an enum/.test(d.message)));
});
test('some payload references preserve escape provenance',()=>{
 const pre='struct H {n:int32} ';
 assert.ok(errors(pre+'fn f(p:&H)->&H {let h=H {n:2};let x:?&H=&h;return match x {some(r)=>r,none=>p};}').some(d=>d.code==='E0703'));
 assert.deepEqual(errors(pre+'fn f(p:&H)->&H {let x:?&H=p;return match x {some(r)=>r,none=>p};}'),[]);
});
