import test from 'node:test';import assert from 'node:assert/strict';import{mkdtempSync,writeFileSync,rmSync}from'node:fs';import{join}from'node:path';import{tmpdir}from'node:os';import{spawnSync}from'node:child_process';import{checkSource}from'../compiler/semantic/checker.js';import{getBackend}from'../compiler/backend/index.js';
// llvm and wasm need zig cc; without it those cases skip.
const zig=getBackend('wasm').available(),skipFor=b=>(b==='llvm'||b==='wasm')&&!zig.ok?{skip:b+' backend unavailable: '+zig.reason}:{};
const dir=mkdtempSync(join(tmpdir(),'ruu-globals-')),cli=new URL('../bin/ruu.js',import.meta.url).pathname;test.after(()=>rmSync(dir,{recursive:true,force:true}));let serial=0;
function run(src,backend,files={}){const d=join(dir,'case'+serial++);writeFileSync(join(dir,'placeholder'),'');const fs=Object.entries(files);for(const[n,s]of fs)writeFileSync(join(dir,n),s);const file=d+'.ruu',out=d+'out';writeFileSync(file,src);if(backend==='interp')return spawnSync(process.execPath,[cli,'run',file],{encoding:'utf8',timeout:10000});const b=spawnSync(process.execPath,[cli,'build',file,'--backend='+backend,'--out='+out],{encoding:'utf8',timeout:60000});assert.equal(b.status,0,b.stderr);return backend==='llvm'?spawnSync(join(out,'program'),[],{encoding:'utf8',timeout:10000}):spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8',timeout:10000});}
const reactive='var subscribers:Vec<fn()> =Vec::new();var current:int64=0;fn main(){let register=||{subscribers.push(||{current+=1;});};register();register();let notify=||{var i:uint64=0;while i<subscribers.len(){let f=subscribers[i];f();i+=1;}};notify();notify();print(to_string(current));}';
for(const backend of ['interp','js','llvm','wasm']){
 test(`module reactive callback list and current effect on ${backend}`,skipFor(backend),()=>{const r=run(reactive,backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'4\n');});
 test(`module var initializer order and one execution on ${backend}`,skipFor(backend),()=>{const r=run('var count:int64=0;fn init()->int64{count+=1;return count+4;}var n:int64=init();fn bump(){n+=1;}fn shadow(){let n=99;print(to_string(n));}fn main(){bump();bump();shadow();print(to_string(n));print(to_string(count));}',backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'99\n7\n1\n');});
 test(`pub module var is one shared module slot on ${backend}`,skipFor(backend),()=>{const r=run('import state;fn main(){print(to_string(state::value));state::value+=2;state::bump();print(to_string(state::value));}',backend,{'state.ruu':'pub var value:int64=3;pub fn bump(){value+=1;}'});assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'3\n6\n');});
 test(`forward global read is located on ${backend}`,skipFor(backend),()=>{const r=run('var a:int64=b;var b:int64=2;fn main(){print(to_string(a));}',backend);assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/1:13: runtime error \[init\] module var 'b' read before initialization/);});
}
for(const backend of ['interp','js']){
 // THE 10-THEN-0 WITNESS, and the sentence REFERENCE.md now states: a module var is a per-worker
 // copy, so a worker does not see a write its parent made before it started. The parent sets n to
 // 10 and then starts the worker; the worker reads 0, the parent still reads 10.
 test(`a worker starts with its own copy: worker 0, parent 10 on ${backend}`,skipFor(backend),()=>{const r=run('var n:int64=0;fn read(x:int64)->int64{return n+x;}fn main(){n=10;let a=concurrent::spawn_int64(read,0);print(to_string(concurrent::join_int64(a)));print(to_string(n));}',backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'0\n10\n');});
 test(`worker globals initialize afresh on ${backend}`,skipFor(backend),()=>{const r=run('var n:int64=4;fn work(x:int64)->int64{n+=x;return n;}fn main(){n=100;let a=concurrent::spawn_int64(work,2);print(to_string(concurrent::join_int64(a)));print(to_string(n));}',backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'6\n100\n');});
 test(`async child interpreters share execution globals on ${backend}`,skipFor(backend),()=>{const r=run('var n:int64=0;async fn work(x:int64)->int64{n+=x;let t=await concurrent::sleep_int64(0);return n;}async fn main(){let a=concurrent::start_int64(work(2));let b=concurrent::start_int64(work(3));let x=await concurrent::task_result(a);let y=await concurrent::task_result(b);print(to_string(n));}',backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'5\n');});
}
for(const [label,src,code]of[
 ['noncopy move','var v:Vec<int64> =Vec::new();fn main(){let x=v;}','E0704'],
 ['noncopy return','var v:Vec<int64> =Vec::new();fn take()->Vec<int64>{return v;}fn main(){}','E0704'],
 ['initializer move','var a:Vec<int64> =Vec::new();var b:Vec<int64> =a;fn main(){}','E0704'],
 ['escaping reference','var n:int64=0;fn main(){let r=&n;}','E0703'],
 ['global reference storage','var n:int64=0;var r:&int64 = &n;fn main(){}','E0703'],
])test(label,()=>assert.ok(checkSource(src).diagnostics.some(d=>d.code===code)));
test('private module var is not imported',()=>{writeFileSync(join(dir,'private.ruu'),'var hidden:int64=1;');const file=join(dir,'private_main.ruu');writeFileSync(file,'import private;fn main(){print(to_string(private::hidden));}');const r=spawnSync(process.execPath,[cli,'check',file],{encoding:'utf8'});assert.equal(r.status,1);assert.match(r.stderr,/E0404/);});
for(const backend of ['interp','js','llvm','wasm'])test(`borrowed global Vec use and nonescaping explicit borrow on ${backend}`,skipFor(backend),()=>{const r=run('var v:Vec<int64> =Vec::new();fn size(x:&Vec<int64>)->uint64{return x.len();}fn main(){v.push(7);print(to_string(size(&v)));print(to_string(v.len()));}',backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'1\n1\n');});

test('borrowing call cannot launder an escaping global reference',()=>{const r=checkSource('var n:int64=0;fn identity(x:&int64)->&int64{return x;}fn main(){let p=identity(n);}');assert.ok(r.diagnostics.some(d=>d.code==='E0703'));});
for(const backend of ['interp','js','llvm','wasm'])test(`mutating borrowed scalar global on ${backend}`,skipFor(backend),()=>{const r=run('var n:int64=1;fn bump(x:&mut int64){*x+=2;}fn main(){bump(&mut n);print(to_string(n));}',backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'3\n');});

for(const source of [
 'var n:int64=0;fn make(x:&int64)->fn(){return ||{print(to_string(*x));};}fn main(){let c=make(n);}',
 'var n:int64=0;var callbacks:Vec<fn()> =Vec::new();fn keep(x:&int64){callbacks.push(||{print(to_string(*x));});}fn main(){keep(n);}',
])test('global borrow cannot escape through closure-producing call',()=>assert.ok(checkSource(source).diagnostics.some(d=>d.code==='E0703')));

test('by-value Copy globals are not subject to borrowing helper restrictions',()=>{const r=checkSource('var n:int64=1;fn twice(x:int64)->int64{let f=||->int64{return x+x;};return f();}fn main(){print(to_string(twice(n)));}');assert.equal(r.ok,true,JSON.stringify(r.diagnostics));});
