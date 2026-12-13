import test from'node:test';import assert from'node:assert/strict';
import { skipWithoutZig } from './helpers/toolchain.js';
import{mkdtempSync,writeFileSync,rmSync}from'node:fs';import{join}from'node:path';import{tmpdir}from'node:os';import{spawnSync}from'node:child_process';
import{checkSource}from'../compiler/semantic/checker.js';
import{mutexInt64,cloneMutex,mutexUpdate,mutexTryUpdate}from'../compiler/interpreter/concurrency.js';
// AtomicBool and mutex_try_update: interpreter, Node js and native llvm run them (see
// concurrency_bool_native.test.js); wasm and the browser target refuse them by name.
const dir=mkdtempSync(join(tmpdir(),'ruu-bool-'));test.after(()=>rmSync(dir,{recursive:true,force:true}));
function run(source,backend){const file=join(dir,backend+'.ruu'),out=join(dir,backend);writeFileSync(file,source);
 if(backend==='interp')return spawnSync(process.execPath,['bin/ruu.js','run',file],{encoding:'utf8',timeout:20000});
 const b=spawnSync(process.execPath,['bin/ruu.js','build',file,'--backend=js',`--out=${out}`],{encoding:'utf8',timeout:20000});assert.equal(b.status,0,b.stderr);return spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8',timeout:20000});}
for(const backend of['interp','js']){
 test(`bool atomic load, store, swap and compare_swap return previous values on ${backend}`,()=>{
  const r=run('fn main(){let a=concurrent::atomic_bool(false);print(to_string(concurrent::atomic_load_bool(a)));concurrent::atomic_store_bool(a,true);print(to_string(concurrent::atomic_swap_bool(a,false)));print(to_string(concurrent::atomic_compare_swap_bool(a,false,true)));print(to_string(concurrent::atomic_compare_swap_bool(a,false,false)));print(to_string(concurrent::atomic_load_bool(a)));}',backend);
  assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'false\ntrue\nfalse\ntrue\ntrue\n');});
 test(`a cloned bool handle is shared with a worker on ${backend}`,()=>{
  const r=run('fn flip(a:AtomicBool)->int64{concurrent::atomic_store_bool(a,true);return 1;}fn main(){let a=concurrent::atomic_bool(false);let c=concurrent::clone_atomic_bool(a);let h=concurrent::spawn_atomic_bool(flip,c);concurrent::join_int64(h);print(to_string(concurrent::atomic_load_bool(a)));}',backend);
  assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'true\n');});
 test(`only one of many workers wins a compare_swap on ${backend}`,()=>{
  const r=run('fn race(a:AtomicBool)->int64{if concurrent::atomic_compare_swap_bool(a,false,true)==false{return 1;}return 0;}fn main(){let a=concurrent::atomic_bool(false);let h1=concurrent::spawn_atomic_bool(race,concurrent::clone_atomic_bool(a));let h2=concurrent::spawn_atomic_bool(race,concurrent::clone_atomic_bool(a));let h3=concurrent::spawn_atomic_bool(race,concurrent::clone_atomic_bool(a));print(to_string(concurrent::join_int64(h1)+concurrent::join_int64(h2)+concurrent::join_int64(h3)));}',backend);
  assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'1\n');});
 test(`mutex_try_update takes a free lock and returns the new value on ${backend}`,()=>{
  const r=run('fn inc(n:int64)->int64{return n+1;}fn main(){let m=concurrent::mutex_int64(5);print(to_string(concurrent::mutex_try_update(m,inc)??0));print(to_string(concurrent::mutex_update(m,inc)));}',backend);
  assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'6\n7\n');});
 test(`a failed try_update poisons the mutex on ${backend}`,()=>{
  const r=run('fn bad(n:int64)->int64{assert(false);return n;}fn inc(n:int64)->int64{return n+1;}fn main(){let m=concurrent::mutex_int64(1);concurrent::mutex_try_update(m,bad);print("x");}',backend);
  assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/assert|failed/);
  const r2=run('fn bad(n:int64)->int64{assert(false);return n;}fn inc(n:int64)->int64{return n+1;}fn worker(m:MutexInt64)->int64{concurrent::mutex_try_update(m,bad);return 0;}fn main(){let m=concurrent::mutex_int64(1);let c=concurrent::clone_mutex(m);let h=concurrent::spawn_mutex_int64(worker,c);let r=concurrent::join_int64(h);}',backend);
  assert.equal(r2.status,1,r2.stderr);
  const r3=run('fn bad(n:int64)->int64{assert(false);return n;}fn inc(n:int64)->int64{return n+1;}fn worker(m:MutexInt64)->int64{let v=concurrent::mutex_try_update(m,bad);return 0;}fn main(){let m=concurrent::mutex_int64(1);let c=concurrent::clone_mutex(m);let h=concurrent::spawn_mutex_int64(worker,c);concurrent::join_int64(h);}',backend);
  assert.equal(r3.status,1,r3.stderr);});
}
test('try_update gives up with none while the lock is held, then succeeds after release',()=>{
 const m=mutexInt64(10n),c=cloneMutex(m);
 let inner='unset';
 assert.equal(mutexUpdate(m,n=>{inner=mutexTryUpdate(c,x=>x+1n);return n+1n;}),11n);
 assert.equal(inner,null);
 assert.equal(mutexTryUpdate(c,x=>x+1n),12n);
});
test('try_update on a poisoned mutex throws',()=>{
 const m=mutexInt64(1n);assert.throws(()=>mutexUpdate(m,()=>{throw new Error('boom');}),/boom/);
 assert.throws(()=>mutexTryUpdate(m,x=>x),/poisoned/);
});
for(const[name,source,code]of[
 ['bool handle is consumed by spawn','fn f(a:AtomicBool)->int64{return 1;}fn main(){let a=concurrent::atomic_bool(true);let h=concurrent::spawn_atomic_bool(f,a);concurrent::atomic_load_bool(a);}','E0700'],
 ['bool handle clone rejected','fn main(){let a=concurrent::atomic_bool(true);let c=core::clone(&a);}','E0800'],
 ['bool handle cannot be forged','fn main(){let a=AtomicBool{};}','E0800'],
 ['int64 atomic is not a bool atomic','fn main(){let a=concurrent::atomic_int64(1);concurrent::atomic_load_bool(a);}','E0200'],
 ['store needs a bool','fn main(){let a=concurrent::atomic_bool(true);concurrent::atomic_store_bool(a,1);}','E0200'],
 ['spawn_atomic_bool worker signature checked','fn f(n:int64)->int64{return n;}fn main(){let a=concurrent::atomic_bool(true);let h=concurrent::spawn_atomic_bool(f,a);}','E0800'],
 ['try_update needs a top-level worker','fn main(){let m=concurrent::mutex_int64(1);concurrent::mutex_try_update(m,|n:int64|->int64{return n;});}','E0800'],
 ['try_update result is optional','fn inc(n:int64)->int64{return n+1;}fn main(){let m=concurrent::mutex_int64(1);let v:int64=concurrent::mutex_try_update(m,inc);}','E0200'],
 ['reusable closure cannot capture a bool atomic','fn main(){let a=concurrent::atomic_bool(true);let f=||->bool{return concurrent::atomic_load_bool(a);};}','E0800'],
])test(name,()=>assert.ok(checkSource(source).diagnostics.some(d=>d.code===code),name));
const REFUSE='fn main(){let a=concurrent::atomic_bool(true);concurrent::atomic_store_bool(a,false);}';
for(const backend of['wasm'])test(`${backend} refuses bool atomics by operation name`,{skip:skipWithoutZig()},()=>{
 const file=join(dir,'ref-'+backend+'.ruu');writeFileSync(file,REFUSE);
 const r=spawnSync(process.execPath,['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${join(dir,'ro-'+backend)}`],{encoding:'utf8'});
 assert.equal(r.status,1);assert.match(r.stderr,new RegExp(`E-BACKEND.*${backend} cannot compile.*concurrent::atomic_(bool|store_bool)`));});
for(const backend of['wasm'])test(`${backend} refuses mutex_try_update by operation name`,{skip:skipWithoutZig()},()=>{
 const file=join(dir,'mt-'+backend+'.ruu');writeFileSync(file,'fn inc(n:int64)->int64{return n+1;}fn main(){let m=concurrent::mutex_int64(1);concurrent::mutex_try_update(m,inc);}');
 const r=spawnSync(process.execPath,['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${join(dir,'mo-'+backend)}`],{encoding:'utf8'});
 assert.equal(r.status,1);assert.match(r.stderr,new RegExp(`E-BACKEND.*${backend} cannot compile.*concurrent::(mutex_int64|mutex_try_update)`));});
test('browser target refuses bool atomics',()=>{const file=join(dir,'ref-html.ruu');writeFileSync(file,REFUSE);
 const r=spawnSync(process.execPath,['bin/ruu.js','build',file,'--backend=js','--target=html',`--out=${join(dir,'ro-html')}`],{encoding:'utf8'});
 assert.equal(r.status,1);assert.match(r.stderr,/E-BACKEND.*Node worker_threads/);});
