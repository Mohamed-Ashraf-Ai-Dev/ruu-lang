import test from'node:test';import assert from'node:assert/strict';
import{mkdtempSync,writeFileSync,rmSync}from'node:fs';import{join}from'node:path';import{tmpdir}from'node:os';import{spawnSync}from'node:child_process';
import{checkSource}from'../compiler/semantic/checker.js';import{spawnInt64,joinInt64}from'../compiler/interpreter/concurrency.js';
const dir=mkdtempSync(join(tmpdir(),'ruu-threads-'));test.after(()=>rmSync(dir,{recursive:true,force:true}));
function run(source,backend){const file=join(dir,backend+'.ruu'),out=join(dir,backend);writeFileSync(file,source);
 if(backend==='interp')return spawnSync(process.execPath,['bin/ruu.js','run',file],{encoding:'utf8',timeout:15000});
 const b=spawnSync(process.execPath,['bin/ruu.js','build',file,'--backend=js',`--out=${out}`],{encoding:'utf8',timeout:15000});assert.equal(b.status,0,b.stderr);return spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8',timeout:15000});}
const worker='fn work(n:int64)->int64{var i:int64=0;var sum:int64=0;while i<n{sum+=i;i+=1;}return sum;}';
for(const backend of['interp','js']){
 test(`spawn starts owned workers and join returns int64 on ${backend}`,()=>{const r=run(worker+'fn main(){let a=concurrent::spawn_int64(work,1000);let b=concurrent::spawn_int64(work,2000);let moved=a;print(to_string(concurrent::join_int64(b)));print(to_string(concurrent::join_int64(moved)));}',backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'1999000\n499500\n');});
 // The joining thread cannot see the worker's stack, so the message has to carry the place: a
 // beginner with three workers cannot tell which one failed, or which line inside it, from
 // "worker failed" alone.
 test(`a worker trap names the line inside the worker on ${backend}`,()=>{const r=run('fn work(n:int64)->int64{var v:Vec<int64>=Vec::new();v.push(1);return v[n as uint64];}fn main(){let h=concurrent::spawn_int64(work,5);print(to_string(concurrent::join_int64(h)));}',backend);assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/worker failed: index 5 out of bounds for length 1 \(at [^:)]*:1:\d+\)/);});
 test(`worker checked trap propagates through join on ${backend}`,()=>{const r=run('fn fail(n:int64)->int64{return n+1;}fn main(){let h=concurrent::spawn_int64(fail,9223372036854775807);print(to_string(concurrent::join_int64(h)));}',backend);assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/worker failed:.*integer overflow/);assert.doesNotMatch(r.stderr,/at Worker|node:internal|TypeError/);});
}
for(const[description,body,code]of[
 ['join twice','let h=concurrent::spawn_int64(work,1);concurrent::join_int64(h);concurrent::join_int64(h);','E0701'],
 ['clone handle','let h=concurrent::spawn_int64(work,1);let copy=core::clone(&h);','E0800'],
 ['capture reference','var x:int64=1;let h=concurrent::spawn_int64(||->int64{return x;},1);','E0800'],
 ['reference input','var x:int64=1;let h=concurrent::spawn_int64(work,&x);','E0200'],
 ['forge handle','let h=JoinInt64{};','E0800'],
 ['destructure then join twice','let h=concurrent::spawn_int64(work,1);let(p,n)=(h,1);concurrent::join_int64(p);concurrent::join_int64(p);','E0701'],
 ['format handle','let h=concurrent::spawn_int64(work,1);print(to_string(h));','E0800'],
 ['clone tuple handle','let h=concurrent::spawn_int64(work,1);let p=(h,1);let c=core::clone(&p);','E0800'],
])test(description,()=>assert.ok(checkSource(worker+'fn main(){'+body+'}').diagnostics.some(d=>d.code===code)));

// BOTH DIRECTIONS OF THE JOIN'S ONE-SHOT RULE, and the reason in the message rather than only the rule:
// a reader who wrote two joins needs to know which line consumed the handle. The accepted arm is the same
// program with the second join removed, so the rule is proved to refuse exactly one thing.
test('a second join is refused, and the diagnostic names the join that consumed the handle',()=>{
 const twice=worker+'\nfn main(){\n  let h = concurrent::spawn_int64(work,1);\n  concurrent::join_int64(h);\n  concurrent::join_int64(h);\n}';
 const d=checkSource(twice).diagnostics.find(x=>x.code==='E0701');
 assert.ok(d,'the second join is refused at check time');
 assert.match(d.message,/consumed by the join on line 4/);
 const once=worker+'\nfn main(){\n  let h = concurrent::spawn_int64(work,1);\n  concurrent::join_int64(h);\n}';
 assert.deepEqual(checkSource(once).diagnostics.filter(x=>x.severity==='error'),[],'one join is accepted');
});

test('two actual worker threads rendezvous before either join completes',()=>{
 const module=join(dir,'barrier.mjs');writeFileSync(module,`export function work(state){const x=new Int32Array(state);Atomics.add(x,0,1);Atomics.notify(x,0);while(Atomics.load(x,0)<2){if(Atomics.wait(x,0,1,3000)==='timed-out')throw new Error('workers did not overlap');}return 7n;}`);
 const state=new SharedArrayBuffer(4),url=new URL('file://'+module).href;
 const a=spawnInt64(url,'work',state),b=spawnInt64(url,'work',state);
 assert.equal(joinInt64(a),7n);assert.equal(joinInt64(b),7n);assert.throws(()=>joinInt64(a),/already joined/);
});

test('worker process exit wakes join instead of hanging',()=>{const r=run('fn end(n:int64)->int64{os::exit(0);return n;}fn main(){let h=concurrent::spawn_int64(end,1);concurrent::join_int64(h);}', 'js');assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/worker failed: exit 0/);});

test('worker bootstrap failure wakes join with an error',()=>{
 const module=join(dir,'bad.mjs');writeFileSync(module,'this is not valid JavaScript');
 const h=spawnInt64(new URL('file://'+module).href,'work',1n);
 assert.throws(()=>joinInt64(h),/worker failed/);
});

test('browser target refuses Node worker concurrency',()=>{
 const file=join(dir,'html.ruu');writeFileSync(file,worker+'fn main(){let h=concurrent::spawn_int64(work,1);concurrent::join_int64(h);}');
 const r=spawnSync(process.execPath,['bin/ruu.js','build',file,'--backend=js','--target=html',`--out=${join(dir,'html')}`],{encoding:'utf8'});
 assert.equal(r.status,1);assert.match(r.stderr,/E-BACKEND.*Node worker_threads/);
});

for(const backend of ['interp','js']){
 test(`bounded channel FIFO and backpressure on ${backend}`,()=>{
 const source='fn produce(s:SenderInt64)->int64{var i:int64=0;while i<100{concurrent::send_int64(s,i);i+=1;}return i;}fn main(){let(s,r)=concurrent::channel_int64(1);let h=concurrent::spawn_sender_int64(produce,s);var i:int64=0;var sum:int64=0;while i<100{let n=concurrent::recv_int64(r);assert(n==i);sum+=n;i+=1;}concurrent::close_receiver(r);print(to_string(sum));print(to_string(concurrent::join_int64(h)));}';
 const r=run(source,backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'4950\n100\n');
 });
 test(`worker trap closes channel on ${backend}`,()=>{const r=run('fn fail(s:SenderInt64)->int64{assert(false);return 1;}fn main(){let(s,r)=concurrent::channel_int64(1);let h=concurrent::spawn_sender_int64(fail,s);concurrent::recv_int64(r);}',backend);assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/channel sender disconnected/);});
 test(`buffer drains after sender closes on ${backend}`,()=>{const r=run('fn main(){let(s,r)=concurrent::channel_int64(2);concurrent::send_int64(s,42);concurrent::close_sender(s);print(to_string(concurrent::recv_int64(r)));concurrent::recv_int64(r);}',backend);assert.equal(r.status,1,r.stderr);assert.equal(r.stdout,'42\n');assert.match(r.stderr,/sender disconnected/);});
 test(`receiver close wakes blocked producer on ${backend}`,()=>{const r=run('fn produce(s:SenderInt64)->int64{concurrent::send_int64(s,1);concurrent::send_int64(s,2);return 0;}fn main(){let(s,r)=concurrent::channel_int64(1);let h=concurrent::spawn_sender_int64(produce,s);concurrent::close_receiver(r);concurrent::join_int64(h);}',backend);assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/receiver disconnected/);});
 test(`invalid channel capacity traps on ${backend}`,()=>{const r=run('fn main(){let(s,r)=concurrent::channel_int64(0);}',backend);assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/channel capacity/);});
}
for(const [name,source,code] of [
 ['sender cannot be used after transfer','fn p(s:SenderInt64)->int64{return 1;}fn main(){let(s,r)=concurrent::channel_int64(1);let h=concurrent::spawn_sender_int64(p,s);concurrent::send_int64(s,1);}','E0700'],
 ['endpoint clone rejected','fn main(){let(s,r)=concurrent::channel_int64(1);let c=core::clone(&s);}','E0800'],
 ['receiver close consumes','fn main(){let(s,r)=concurrent::channel_int64(1);concurrent::close_receiver(r);concurrent::recv_int64(r);}','E0700'],
 ['endpoint cannot be forged','fn main(){let s=SenderInt64{};}','E0800'],
 ['sender worker signature checked','fn p(n:int64)->int64{return n;}fn main(){let(s,r)=concurrent::channel_int64(1);let h=concurrent::spawn_sender_int64(p,s);}','E0800'],
])test(name,()=>assert.ok(checkSource(source).diagnostics.some(d=>d.code===code)));

test('nested pattern aggregate containing endpoint remains move-only',()=>{
 const c=checkSource('fn consume(p:(SenderInt64,int64)){}fn main(){let(s,r)=concurrent::channel_int64(1);let(p,n)=((s,1),2);consume(p);consume(p);}');
 assert.ok(c.diagnostics.some(d=>d.code==='E0701'));
});

for(const backend of ['interp','js']){
 test(`shared atomic and mutex increments are synchronized on ${backend}`,()=>{
 const r=run('fn add(n:int64)->int64{return n+1;}fn work(a:AtomicInt64)->int64{var i:int64=0;while i<1000{concurrent::atomic_add(a,1);i+=1;}return i;}fn lockwork(m:MutexInt64)->int64{var i:int64=0;while i<1000{concurrent::mutex_update(m,add);i+=1;}return i;}fn main(){let a=concurrent::atomic_int64(0);let h=concurrent::spawn_atomic_int64(work,concurrent::clone_atomic(a));work(concurrent::clone_atomic(a));concurrent::join_int64(h);print(to_string(concurrent::atomic_load(a)));let m=concurrent::mutex_int64(0);let j=concurrent::spawn_mutex_int64(lockwork,concurrent::clone_mutex(m));lockwork(concurrent::clone_mutex(m));concurrent::join_int64(j);print(to_string(concurrent::mutex_update(m,add)));}',backend);
 assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'2000\n2001\n');
 });
 test(`atomic add returns old value and wraps at int64 boundary on ${backend}`,()=>{const r=run('fn main(){let a=concurrent::atomic_int64(9223372036854775807);print(to_string(concurrent::atomic_add(a,1)));print(to_string(concurrent::atomic_load(a)));concurrent::atomic_store(a,3);print(to_string(concurrent::atomic_load(a)));}',backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'9223372036854775807\n-9223372036854775808\n3\n');});
 test(`mutex callback overflow becomes worker failure on ${backend}`,()=>{const r=run('fn fail(n:int64)->int64{return n+1;}fn work(m:MutexInt64)->int64{return concurrent::mutex_update(m,fail);}fn main(){let m=concurrent::mutex_int64(9223372036854775807);let h=concurrent::spawn_mutex_int64(work,concurrent::clone_mutex(m));concurrent::join_int64(h);}',backend);assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/worker failed:.*integer overflow/);});
}

test('mutex poisons after callback failure and unlocks for later access',async()=>{
 const {mutexInt64,cloneMutex,mutexUpdate}=await import('../compiler/interpreter/concurrency.js');
 const m=mutexInt64(1n),copy=cloneMutex(m);
 assert.throws(()=>mutexUpdate(m,()=>{throw new Error('callback failed');}),/callback failed/);
 assert.throws(()=>mutexUpdate(copy,n=>n+1n),/mutex poisoned/);
});

for(const backend of ['interp','js']){
 test(`lazy async function and await timer suspension on ${backend}`,()=>{const r=run('async fn work(n:int64)->int64{print("started");let t=await concurrent::sleep_int64(1);return n+1;}async fn main(){let ignored=work(9);let f=work(41);print("before");let result=await f;print(to_string(result));}',backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'before\nstarted\n42\n');});
 test(`await in branches and loops on ${backend}`,()=>{const r=run('async fn work(n:int64)->int64{if n==1{return await concurrent::sleep_int64(0);}return n;}async fn main(){var i:int64=0;while i<3{let n=await work(i);print(to_string(n));i+=1;}}',backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'0\n0\n2\n');});
 test(`async traps keep source location on ${backend}`,()=>{const r=run('async fn work(n:int64)->int64{return n+1;}async fn main(){let n=await work(9223372036854775807);}',backend);assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/runtime error \[overflow\]|runtime error \[arith\]/);assert.match(r.stderr,/1:\d+:/);assert.doesNotMatch(r.stderr,/node:internal/);});
 test(`invalid async sleep is located on ${backend}`,()=>{const r=run('async fn main(){let n=await concurrent::sleep_int64(-1);}',backend);assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/1:\d+: runtime error \[concurrency\].*sleep duration/);});
}
for(const[name,source,code]of[
 ['future joined twice','async fn a(n:int64)->int64{return n;}async fn main(){let f=a(1);let x=await f;let y=await f;}','E0701'],
 ['future generic clone','async fn a(n:int64)->int64{return n;}fn main(){let f=a(1);let g=core::clone(&f);}','E0800'],
 ['await only in async','fn main(){let x=await concurrent::sleep_int64(1);}','E0800'],
 ['await rejects scalar','async fn main(){let x=await 1;}','E0800'],
 ['await expression outside first gate','async fn main(){print(to_string(await concurrent::sleep_int64(0)));}','E0800'],
])test(name,()=>assert.ok(checkSource(source).diagnostics.some(d=>d.code===code)));

test('timer future yields the event loop instead of blocking',async()=>{
 const {sleepInt64,awaitInt64}=await import('../compiler/interpreter/concurrency.js');let fired=false;setTimeout(()=>{fired=true;},0);assert.equal(await awaitInt64(sleepInt64(5n)),0n);assert.equal(fired,true);
});

test('await inside block value is refused rather than miscompiled',()=>{
 const r=checkSource('async fn main(){let x={let n=await concurrent::sleep_int64(0);n};}');
 assert.ok(r.diagnostics.some(d=>d.code==='E0800'));
});

test('worker overflow trap parity is exact apart from source filename',()=>{
 const src='fn fail(n:int64)->int64{return n+1;}fn main(){let h=concurrent::spawn_int64(fail,9223372036854775807);concurrent::join_int64(h);}';
 // The message names the source file twice now - the join site and the place inside the worker -
 // so the filename is normalised everywhere rather than only at the first occurrence.
 const a=run(src,'interp'),b=run(src,'js');assert.equal(a.status,b.status);assert.equal(a.stderr.replaceAll('interp.ruu','source.ruu'),b.stderr.replaceAll('js.ruu','source.ruu'));
});

test('interpreter worker inherits filesystem root and command arguments',()=>{
 const file=join(dir,'context.ruu');writeFileSync(join(dir,'sentinel.txt'),'ok');
 writeFileSync(file,'fn work(n:int64)->int64{assert(fs::exists("sentinel.txt"));let args=os::args();assert(len(args)==2);return n;}fn main(){let h=concurrent::spawn_int64(work,7);print(to_string(concurrent::join_int64(h)));}');
 // `ruu run` confines fs:: to the working directory (bin/ruu.js, commit 6b02fd1f), so the worker's
 // root is the directory the process was started in. The sentinel sits in that directory.
 const bin=join(process.cwd(),'bin','ruu.js');
 const r=spawnSync(process.execPath,[bin,'run','--cap=args',file,'--','one','two'],{encoding:'utf8',timeout:15000,cwd:dir});assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'7\n');
 // Control: from a directory that does not hold the sentinel the same worker must fail, or the
 // test above would pass whether or not the worker inherited the root.
 const c=spawnSync(process.execPath,[bin,'run','--cap=args',file,'--','one','two'],{encoding:'utf8',timeout:15000,cwd:process.cwd()});assert.notEqual(c.status,0,'the control run found sentinel.txt outside its root');
});

test('async main cannot be called as an int64 future',()=>{
 const r=checkSource('async fn main(){let x=await main();print(to_string(x));}');
 assert.ok(r.diagnostics.some(d=>d.code==='E0800'));
});

test('standalone await block is refused before synchronous JS wrapper generation',()=>{
 const r=checkSource('async fn main(){{let n=await concurrent::sleep_int64(0);}}');
 assert.ok(r.diagnostics.some(d=>d.code==='E0800'));
});

for(const backend of ['interp','js']){
 test(`structured async tasks overlap and join results on ${backend}`,()=>{const r=run('async fn work(n:int64)->int64{let t=await concurrent::sleep_int64(n);return n;}async fn main(){let a=concurrent::start_int64(work(1));let b=concurrent::start_int64(work(2));let x=await concurrent::task_result(a);let y=await concurrent::task_result(b);print(to_string(x+y));}',backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'3\n');});
 test(`scope cancels unjoined child timer on ${backend}`,()=>{const r=run('async fn work(n:int64)->int64{let t=await concurrent::sleep_int64(20000);print("should not run");return n;}async fn main(){let a=concurrent::start_int64(work(1));print("done");}',backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'done\n');});
 test(`explicit task cancellation clears pending timer on ${backend}`,()=>{const r=run('async fn work(n:int64)->int64{let t=await concurrent::sleep_int64(20000);print("should not run");return n;}async fn main(){let a=concurrent::start_int64(work(1));concurrent::cancel_task(a);print("done");}',backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'done\n');});
}
test('two started tasks both suspend before either is joined',async()=>{
 const {lazyInt64,awaitInt64,startInt64,taskResult}=await import('../compiler/interpreter/concurrency.js');let entered=0,release;const gate=new Promise(r=>release=r);
 const root=lazyInt64(async()=>{const a=startInt64(lazyInt64(async()=>{entered++;await gate;return 3n;}));const b=startInt64(lazyInt64(async()=>{entered++;await gate;return 4n;}));assert.equal(entered,2);release();return await awaitInt64(taskResult(a))+await awaitInt64(taskResult(b));});
 assert.equal(await awaitInt64(root),7n);
});
test('async task handle is consumed once',()=>{const r=checkSource('async fn work(n:int64)->int64{return n;}async fn main(){let a=concurrent::start_int64(work(1));let x=await concurrent::task_result(a);concurrent::cancel_task(a);}');assert.ok(r.diagnostics.some(d=>d.code==='E0701'));});

for(const backend of ['interp','js'])test(`task executes synchronous prefix before first await on ${backend}`,()=>{
 const r=run('async fn work(n:int64)->int64{print("one");print("two");let t=await concurrent::sleep_int64(0);print("after");return n;}async fn main(){let a=concurrent::start_int64(work(1));print("parent");let n=await concurrent::task_result(a);}',backend);
 assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'one\ntwo\nparent\nafter\n');
});

for(const backend of ['interp','js']){
 test(`multiple senders preserve every message and close count on ${backend}`,()=>{const r=run('fn produce(s:SenderInt64)->int64{var i:int64=0;while i<100{concurrent::send_int64(s,i);i+=1;}return i;}fn main(){let(s,r)=concurrent::channel_int64(2);let s2=concurrent::clone_sender(s);let a=concurrent::spawn_sender_int64(produce,s);let b=concurrent::spawn_sender_int64(produce,s2);var i:int64=0;var sum:int64=0;while i<200{sum+=concurrent::recv_int64(r);i+=1;}print(to_string(sum));concurrent::join_int64(a);concurrent::join_int64(b);}',backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'9900\n');});
 test(`receiver can transfer to worker on ${backend}`,()=>{const r=run('fn consume(r:ReceiverInt64)->int64{let a=concurrent::recv_int64(r);let b=concurrent::recv_int64(r);return a+b;}fn main(){let(s,r)=concurrent::channel_int64(1);let h=concurrent::spawn_receiver_int64(consume,r);concurrent::send_int64(s,4);concurrent::send_int64(s,5);print(to_string(concurrent::join_int64(h)));}',backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'9\n');});
 test(`nonblocking channel operations distinguish full empty and value on ${backend}`,()=>{const r=run('fn main(){let(s,r)=concurrent::channel_int64(1);assert(concurrent::try_recv_int64(r)==none);assert(concurrent::try_send_int64(s,7));assert(!concurrent::try_send_int64(s,8));let n=concurrent::try_recv_int64(r);print(to_string(n));let s2=concurrent::clone_sender(s);concurrent::close_sender(s);assert(concurrent::try_send_int64(s2,9));print(to_string(concurrent::recv_int64(r)));concurrent::close_sender(s2);}',backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'7\n9\n');});
}

for(const [label,body]of [
 ['join handle','let h=concurrent::spawn_int64(work,1);let c=||->int64{return concurrent::join_int64(h);};c();c();'],
 ['sender','let(s,r)=concurrent::channel_int64(1);let c=||{concurrent::close_sender(s);};c();c();'],
 ['nested aggregate','let h=concurrent::spawn_int64(work,1);let p=(h,1);let c=||{let q=p;};c();c();'],
])test(`reusable closure cannot capture ${label}`,()=>{
 const r=checkSource(worker+'fn main(){'+body+'}');assert.ok(r.diagnostics.some(d=>d.code==='E0800'));
});

for(const type of ['JoinInt64','SenderInt64','ReceiverInt64','AtomicInt64','MutexInt64','FutureInt64','TaskInt64'])test(`impl cannot forge ${type} through Self`,()=>{
 const r=checkSource('impl '+type+'{fn make()->'+type+'{return Self{};}}fn main(){}');assert.ok(r.diagnostics.some(d=>d.code==='E0800'));
});

for(const loop of ['while true','loop','for i in 0..2'])test(`outer join cannot be consumed repeatedly by ${loop}`,()=>{
 const r=checkSource(worker+'fn main(){let h=concurrent::spawn_int64(work,1);'+loop+'{concurrent::join_int64(h);}}');assert.ok(r.diagnostics.some(d=>d.code==='E0701'));
});
for(const backend of ['interp','js'])test(`fresh handle per loop iteration is accepted on ${backend}`,()=>{
 const r=run(worker+'fn main(){var i:int64=0;while i<2{let h=concurrent::spawn_int64(work,3);print(to_string(concurrent::join_int64(h)));i+=1;}}',backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'3\n3\n');
});

for(const [name,body]of [
 ['array index','let h=concurrent::spawn_int64(work,1);let a=[h];let b=a[0];let c=a[0];'],
 ['Vec get','let h=concurrent::spawn_int64(work,1);let v=Vec::from([h]);let a=v.get(0);let b=v.get(0);'],
 ['iteration','let h=concurrent::spawn_int64(work,1);let a=[h];for x in a{concurrent::join_int64(x);}for x in a{concurrent::join_int64(x);}'],
])test(`copying handle through ${name} is refused`,()=>{const r=checkSource(worker+'fn main(){'+body+'}');assert.ok(r.diagnostics.some(d=>d.code==='E0800'));});
for(const backend of ['interp','js'])test(`Vec pop transfers owned handle on ${backend}`,()=>{const r=run(worker+'fn main(){let h=concurrent::spawn_int64(work,3);var v=Vec::from([h]);match v.pop(){some(j)=>print(to_string(concurrent::join_int64(j))),none=>print("missing")}}',backend);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'3\n');});

test('matching optional handle consumes its owner',()=>{
 const r=checkSource(worker+'fn main(){let h=concurrent::spawn_int64(work,1);let o:?JoinInt64=h;match o{some(j)=>{concurrent::join_int64(j);}none=>{}}match o{some(j)=>{concurrent::join_int64(j);}none=>{}}}');assert.ok(r.diagnostics.some(d=>d.code==='E0701'));
});

test('identity cast cannot alias an owned join handle',()=>{
 const r=checkSource(worker+'fn main(){let h=concurrent::spawn_int64(work,1);let a=h as JoinInt64;concurrent::join_int64(h);concurrent::join_int64(a);}');assert.ok(r.diagnostics.some(d=>d.code==='E0701'));
});
test('generic std unwrap cannot copy a handle through shared Result',()=>{
 const r=checkSource(worker+'fn main(){let h=concurrent::spawn_int64(work,1);let r:Result<JoinInt64> =core::ok(h);let a=core::unwrap_or(&r,concurrent::spawn_int64(work,2));}');assert.ok(r.diagnostics.some(d=>d.code==='E0800'));
});

test('optional coalesce transfers fallback handle ownership',()=>{
 const r=checkSource(worker+'fn main(){let h=concurrent::spawn_int64(work,1);let o:?JoinInt64=none;let a=o??h;concurrent::join_int64(h);concurrent::join_int64(a);}');assert.ok(r.diagnostics.some(d=>d.code==='E0701'));
});

for(const backend of ['interp','js'])test(`unreached await branch does not add a suspension on ${backend}`,()=>{
 const r=run('async fn work(n:int64)->int64{print("one");if n<0{let t=await concurrent::sleep_int64(0);}print("two");return n;}async fn main(){let a=concurrent::start_int64(work(1));print("parent");let n=await concurrent::task_result(a);}',backend);
 assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'one\ntwo\nparent\n');
});

for(const [kind,source]of [
 ['precondition','fn consume(h:JoinInt64) require concurrent::join_int64(h)==1 {concurrent::join_int64(h);}'],
 ['postcondition','fn consume(h:JoinInt64)->int64 ensure concurrent::join_int64(h)==1 {return 1;}'],
])test(`${kind} cannot consume a concurrency handle`,()=>{const r=checkSource(source+'fn main(){}');assert.ok(r.diagnostics.some(d=>d.code==='E0800'));});
