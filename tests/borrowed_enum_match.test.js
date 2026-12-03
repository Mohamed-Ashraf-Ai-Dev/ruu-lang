import test from 'node:test';
import assert from 'node:assert/strict';
import {getBackend} from '../compiler/backend/index.js';
import {checkSource} from '../compiler/semantic/checker.js';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
const cli=new URL('../bin/ruu.js',import.meta.url).pathname;
const dir=mkdtempSync(join(tmpdir(),'ruu-borrow-match-'));
test.after(()=>rmSync(dir,{recursive:true,force:true}));
let serial=0;
function same(src,expected) {
 const file=join(dir,`case${++serial}.ruu`),out=join(dir,`out${serial}`);writeFileSync(file,src);
 const a=spawnSync(process.execPath,[cli,'run',file],{encoding:'utf8'});assert.equal(a.status,0,a.stderr);assert.equal(a.stdout,expected);
 const build=spawnSync(process.execPath,[cli,'build',file,`--out=${out}`],{encoding:'utf8'});assert.equal(build.status,0,build.stderr);
 const b=spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});assert.equal(b.status,0,b.stderr);assert.equal(b.stdout,expected);
}
test('matches borrowed enums, including nested references and guards',()=>{
 same('enum E {A,B(int32)} fn read(e:&E)->int32 {match e {A=>0,B(n) if n>3=>n,B(n)=>n+1}} fn main(){let e=E::B(7);let r=&e;print(to_string(read(&e)));print(to_string(match &e {A=>0,B(n)=>n}));print(to_string(match &r {A=>0,B(n)=>n}));}','7\n7\n7\n');
});
test('mutable reference matching reads payloads without consuming the enum',()=>{
 same('enum E {A,B(int32)} fn main(){var e=E::B(4);print(to_string(match &mut e {A=>0,B(n)=>n}));print(to_string(match e {A=>0,B(n)=>n}));}','4\n4\n');
});
test('borrowed enum reference payloads keep local origins',()=>{
 const pre='struct H {n:int32} enum E {A,B(&H)} ';
 const bad=checkSource(pre+'fn bad(p:&H)->&H {let h=H {n:2};let e=E::B(&h);return match &e {A=>p,B(r)=>r};}').diagnostics;
 assert.ok(bad.some(d=>d.code==='E0703'));
 const good=checkSource(pre+'fn good(p:&H)->&H {let e=E::B(p);return match &e {A=>p,B(r)=>r};}').diagnostics;
 assert.deepEqual(good.filter(d=>d.severity==='error'),[]);
});
test('exhaustiveness checks and unknown variants still work behind references',()=>{
 assert.ok(checkSource('enum E {A,B(int32)} fn f(e:&E)->int32 {match e {B(n)=>n}}').diagnostics.some(d=>d.code==='E0213'&&/missing A/.test(d.message)));
 assert.ok(checkSource('enum E {A,B(int32)} fn f(e:&E)->int32 {match e {C(n)=>n,A=>0}}').diagnostics.some(d=>d.code==='E0212'));
});

test('borrowed enum matches run on LLVM and WASM too',t=>{
 if(!getBackend('llvm').available().ok) return t.skip('Zig unavailable');
 const file=join(dir,'native.ruu');
 writeFileSync(file,'enum E {A,B(int32)} fn read(e:&E)->int32 {match e {A=>0,B(n)=>n}} fn main(){let e=E::B(7);print(to_string(read(&e)));}');
 for(const backend of ['llvm','wasm']) {
  const out=join(dir,backend);
  const built=spawnSync(process.execPath,[cli,'build',file,`--backend=${backend}`,`--out=${out}`],{encoding:'utf8'});assert.equal(built.status,0,built.stderr);
  const run=backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8'}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);assert.equal(run.stdout,'7\n');
 }
});
