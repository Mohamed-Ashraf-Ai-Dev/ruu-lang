// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Shared by the reference interpreter and emitted Node programs.
import {Worker} from 'node:worker_threads';
import {AsyncLocalStorage} from 'node:async_hooks';
const handles = new WeakMap();
const ERROR_CAPACITY = 65536;
// The directory of the program being run. bin/ruu.js spells a trap's file relative to it, so a
// worker's message has to be relativised the same way or the same worker reports two spellings
// depending on where the program was started from.
let entryDir = null;
export function setEntryDir(dir) { entryDir = dir || null; }
export function spawnInt64(moduleUrl, entry, input, context = null, kind = 'int64') {
  const state = new SharedArrayBuffer(16 + ERROR_CAPACITY);
  // A TRANSFER COPIES, and for an `owned` payload the copy is the message itself: worker_threads
  // structured-clones what it posts, so the worker gets its own value and the parent's is untouched -
  // the same rule ownership.js states for the payload and the same rule the design's fixture checks.
  // An owned payload is a plain Ruu value (structs, Vecs, strings, int64s), which structured clone
  // copies; anything it could not copy - a function value, a secret - is refused at the spawn site
  // in the checker, so a worker never receives half a value.
  if(kind==='string'||kind==='bytes'){if(kind==='bytes')input=new Uint8Array(input);}else if(kind!=='int64'&&kind!=='vec_int64'&&kind!=='owned')input=transferShared(input,kind);
  const data = {state, moduleUrl, entry, input, context, kind, runtimeUrl:import.meta.url, ruuConcurrent:true, entryDir};
  const worker = new Worker(`
    const {workerData:d}=require('node:worker_threads');
    const status=new Int32Array(d.state,0,2);
    let runtime,input;
    process.on('exit',()=>{
      if(runtime&&['sender','receiver'].includes(d.kind))runtime.closeEndpoint(input,d.kind);
      if(Atomics.load(status,0)===0){
        const bytes=new TextEncoder().encode('worker exited without returning');
        new Uint8Array(d.state,16,bytes.length).set(bytes);
        Atomics.store(status,1,bytes.length);Atomics.store(status,0,2);Atomics.notify(status,0);
      }
    });
    (async()=>{
      try {
        runtime=await import(d.runtimeUrl);
        input=(d.kind==='int64'||d.kind==='string'||d.kind==='bytes'||d.kind==='vec_int64'||d.kind==='owned')?d.input:runtime.adoptShared(d.input,d.kind);
        const m=await import(d.moduleUrl);
        const value=d.context ? await m.runInt64Worker(d.context,d.entry,input) : await m[d.entry](input);
        if(typeof value!=='bigint'||value<-(1n<<63n)||value>=(1n<<63n))throw new Error('worker did not return int64');
        new BigInt64Array(d.state,8,1)[0]=value;
        Atomics.store(status,0,1);
      }catch(e){
        // A trap knows where it happened, and the joining thread cannot see the worker's stack:
        // the place has to travel with the message or it is lost, leaving "worker failed" and no
        // way to tell which of three workers, or which line inside it.
        const raw=String(e?.kind&&String(e.message).startsWith('['+e.kind+'] ')?e.message.slice(e.kind.length+3):e?.message??e);
        let w='';
        if(e){
          if(typeof e.where==='string')w=e.where;
          else if(e.where&&e.where.line)w=(e.where.file?e.where.file+':':'')+e.where.line+':'+e.where.col;
          else if(e.line){
            // The interpreter's trap carries an absolute path; the trap line above this one
            // spells it relative to the program's directory, so this does the same.
            let f=e.file||'';
            const base=d.entryDir;
            if(base&&f.startsWith(base+'/'))f=f.slice(base.length+1);
            else if(f.includes('/'))f=f.slice(f.lastIndexOf('/')+1);
            w=(f?f+':':'')+e.line+':'+e.col;
          }
        }
        const at=w?' (at '+w+')':'';
        const bytes=new TextEncoder().encode(raw+at);
        const size=Math.min(bytes.length,${ERROR_CAPACITY});
        new Uint8Array(d.state,16,size).set(bytes.subarray(0,size));
        Atomics.store(status,1,size);Atomics.store(status,0,2);
      }finally{if(runtime&&['sender','receiver'].includes(d.kind))runtime.closeEndpoint(input,d.kind);Atomics.notify(status,0);}
    })();`, {eval:true, workerData:data, argv:process.argv.slice(2)});
  // Join is synchronous. Worker failure details arrive through shared memory, not
  // event callbacks that cannot run while the joining thread is blocked.
  worker.on('error',()=>{});
  worker.unref();
  const handle = Object.freeze({$joinInt64:true});
  handles.set(handle,{state,worker,joined:false});
  return handle;
}
export function joinInt64(handle) {
  const h=handles.get(handle);
  if(!h||h.joined)throw new Error('join handle is invalid or already joined');
  h.joined=true;
  const status=new Int32Array(h.state,0,2);
  while(Atomics.load(status,0)===0)Atomics.wait(status,0,0);
  if(Atomics.load(status,0)===2){
    const message=new TextDecoder().decode(new Uint8Array(h.state,16,Atomics.load(status,1)));
    throw new Error('worker failed: '+message);
  }
  return new BigInt64Array(h.state,8,1)[0];
}

// Single-producer/single-consumer bounded FIFO. A generation counter prevents
// missed notifications between releasing the lock and sleeping for a state change.
const endpoints=new WeakMap();
function endpoint(state,kind){const h=Object.freeze({});endpoints.set(h,{state,kind,active:true});return h;}
function checked(h,kind){const e=endpoints.get(h);if(!e||!e.active||e.kind!==kind)throw new Error('channel endpoint is invalid or moved');return e;}
function locked(state,body){const a=new Int32Array(state,0,8);while(Atomics.compareExchange(a,0,0,1)!==0)Atomics.wait(a,0,1);try{return body(a,new BigInt64Array(state,32));}finally{Atomics.store(a,0,0);Atomics.notify(a,0);}}
function changed(a){Atomics.add(a,1,1);Atomics.notify(a,1);}
export function channelInt64(capacity){
 if(typeof capacity!=='bigint'||capacity<1n||capacity>1048576n)throw new Error('channel capacity must be between 1 and 1048576');
 const state=new SharedArrayBuffer(32+Number(capacity)*8);const a=new Int32Array(state,0,8);a[7]=Number(capacity);a[5]=1;
 return {$t:[endpoint(state,'sender'),endpoint(state,'receiver')]};
}
export function transferSender(handle){const e=checked(handle,'sender');e.active=false;return e.state;}
export function adoptSender(state){return endpoint(state,'sender');}
export function closeSender(handle){const e=endpoints.get(handle);if(!e?.active)return;e.active=false;locked(e.state,a=>{Atomics.sub(a,5,1);changed(a);});}
export function closeReceiver(handle){const e=checked(handle,'receiver');e.active=false;locked(e.state,a=>{Atomics.store(a,6,1);changed(a);});}
export function sendInt64(handle,value){const e=checked(handle,'sender');for(;;){const r=locked(e.state,(a,b)=>{
 if(a[6])throw new Error('channel receiver disconnected');if(!a[5])throw new Error('channel sender closed');
 if(a[4]===a[7])return {wait:Atomics.load(a,1)};
 b[a[3]]=value;a[3]=(a[3]+1)%a[7];a[4]++;changed(a);return null;
 });if(!r)return;Atomics.wait(new Int32Array(e.state,0,8),1,r.wait);}}
export function recvInt64(handle){const e=checked(handle,'receiver');for(;;){const r=locked(e.state,(a,b)=>{
 if(a[4]){const value=b[a[2]];a[2]=(a[2]+1)%a[7];a[4]--;changed(a);return {value};}
 if(!a[5])throw new Error('channel sender disconnected');return {wait:Atomics.load(a,1)};
 });if('value'in r)return r.value;Atomics.wait(new Int32Array(e.state,0,8),1,r.wait);}}

// Shared scalar handles expose only synchronized operations. They are never
// readable as language fields or duplicated by the language's generic clone.
const shared=new WeakMap();
function sharedHandle(state,kind){const h=Object.freeze({});shared.set(h,{state,kind,active:true});return h;}
function sharedEntry(h,kind){const e=shared.get(h);if(!e?.active||e.kind!==kind)throw new Error('shared handle is invalid or moved');return e;}
export function transferShared(h,kind){if(['sender','receiver'].includes(kind)){const e=checked(h,kind);e.active=false;return e.state;}const e=sharedEntry(h,kind);e.active=false;return e.state;}
export function adoptShared(state,kind){return ['sender','receiver'].includes(kind)?endpoint(state,kind):sharedHandle(state,kind);}
export function atomicInt64(value){const state=new SharedArrayBuffer(16);new BigInt64Array(state,8,1)[0]=value;return sharedHandle(state,'atomic');}
export function cloneAtomic(h){return sharedHandle(sharedEntry(h,'atomic').state,'atomic');}
export function atomicLoad(h){return Atomics.load(new BigInt64Array(sharedEntry(h,'atomic').state,8,1),0);}
export function atomicStore(h,value){Atomics.store(new BigInt64Array(sharedEntry(h,'atomic').state,8,1),0,value);}
export function atomicAdd(h,value){return Atomics.add(new BigInt64Array(sharedEntry(h,'atomic').state,8,1),0,value);}
export function mutexInt64(value){const state=new SharedArrayBuffer(16);new BigInt64Array(state,8,1)[0]=value;return sharedHandle(state,'mutex');}
export function cloneMutex(h){return sharedHandle(sharedEntry(h,'mutex').state,'mutex');}
export function mutexUpdate(h,fn){const e=sharedEntry(h,'mutex'),a=new Int32Array(e.state,0,2);while(Atomics.compareExchange(a,0,0,1)!==0)Atomics.wait(a,0,1);
 try{if(Atomics.load(a,1))throw new Error('mutex poisoned');const b=new BigInt64Array(e.state,8,1);try{const value=fn(b[0]);if(typeof value!=='bigint'||value<-(1n<<63n)||value>=(1n<<63n))throw new Error('mutex callback did not return int64');b[0]=value;return value;}catch(error){Atomics.store(a,1,1);throw error;}}
 finally{Atomics.store(a,0,0);Atomics.notify(a,0);}}

const futures=new WeakMap(),tasks=new WeakMap(),asyncScopes=new AsyncLocalStorage();
class Cancelled extends Error{constructor(){super('async task cancelled');}}
export function lazyInt64(fn){const h=Object.freeze({});futures.set(h,{fn,used:false});return h;}
function takeFuture(h){const f=futures.get(h);if(!f||f.used)throw new Error('future is invalid or already awaited');f.used=true;return f;}
function checkCancelled(){if(asyncScopes.getStore()?.signal.aborted)throw new Cancelled();}
async function runFuture(f,signal){const scope={signal,children:new Set()};return asyncScopes.run(scope,async()=>{
 try{checkCancelled();return await f.fn();}
 finally{for(const t of scope.children)t.controller.abort();await Promise.allSettled([...scope.children].map(t=>t.promise));}
});}
export async function awaitInt64(h){checkCancelled();const scope=asyncScopes.getStore();return runFuture(takeFuture(h),scope?.signal??new AbortController().signal);}
export function sleepInt64(ms){return lazyInt64(()=>{if(ms<0n||ms>2147483647n)throw new Error('sleep duration must be between 0 and 2147483647 ms');checkCancelled();
 return new Promise((resolve,reject)=>{const signal=asyncScopes.getStore()?.signal;const abort=()=>{clearTimeout(timer);reject(new Cancelled());};const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve(0n);},Number(ms));signal?.addEventListener('abort',abort,{once:true});});});}
export function startInt64(future){const scope=asyncScopes.getStore();if(!scope)throw new Error('starting a task requires an async scope');checkCancelled();const controller=new AbortController(),t={controller,owner:scope,used:false,promise:null};
 const abort=()=>controller.abort();scope.signal.addEventListener('abort',abort,{once:true});
 t.promise=runFuture(takeFuture(future),controller.signal).finally(()=>scope.signal.removeEventListener('abort',abort));t.promise.catch(()=>{});scope.children.add(t);
 const h=Object.freeze({});tasks.set(h,t);return h;}
function takeTask(h){const t=tasks.get(h);if(!t||t.used)throw new Error('task is invalid or already consumed');t.used=true;return t;}
export function taskResult(h){const t=takeTask(h);return lazyInt64(async()=>{try{return await t.promise;}finally{t.owner.children.delete(t);}});}
export function cancelTask(h){takeTask(h).controller.abort();}

export function closeEndpoint(h,kind){const e=endpoints.get(h);if(e?.active){if(kind==='sender')closeSender(h);else closeReceiver(h);}}
export function cloneSender(h){const e=checked(h,'sender');locked(e.state,a=>{Atomics.add(a,5,1);});return endpoint(e.state,'sender');}
export function trySendInt64(h,value){const e=checked(h,'sender');return locked(e.state,(a,b)=>{if(a[6])throw new Error('channel receiver disconnected');if(a[4]===a[7])return false;b[a[3]]=value;a[3]=(a[3]+1)%a[7];a[4]++;changed(a);return true;});}
export function tryRecvInt64(h){const e=checked(h,'receiver');return locked(e.state,(a,b)=>{if(!a[4]){if(!a[5])throw new Error('channel sender disconnected');return null;}const value=b[a[2]];a[2]=(a[2]+1)%a[7];a[4]--;changed(a);return value;});}

// Variable-length channels (string and bytes). Messages are length-prefixed in a byte ring
// whose size is fixed at creation: clamp(capacity*1024, 64 KiB, 16 MiB). Capacity still
// bounds the message count; a message larger than the ring minus its 4-byte prefix can
// never fit and traps. A string travels as UTF-8, bytes are copied. Header words reuse the
// int64 layout (4 count, 5 senders, 6 receiver closed, 7 capacity) so close, clone and
// transfer are shared; 8 ring size, 9 read, 10 write, 11 used, 12 payload tag.
const TAGS={string:1,bytes:2};
function msgChannel(capacity,tag){
 if(typeof capacity!=='bigint'||capacity<1n||capacity>1048576n)throw new Error('channel capacity must be between 1 and 1048576');
 const ring=Math.min(Math.max(Number(capacity)*1024,65536),16777216);
 const state=new SharedArrayBuffer(64+ring);const a=new Int32Array(state,0,16);a[7]=Number(capacity);a[5]=1;a[8]=ring;a[12]=TAGS[tag];
 return {$t:[endpoint(state,'sender'),endpoint(state,'receiver')]};
}
export const channelString=c=>msgChannel(c,'string'),channelBytes=c=>msgChannel(c,'bytes');
function lockedMsg(state,body){const a=new Int32Array(state,0,16);while(Atomics.compareExchange(a,0,0,1)!==0)Atomics.wait(a,0,1);try{return body(a,new Uint8Array(state,64));}finally{Atomics.store(a,0,0);Atomics.notify(a,0);}}
function payloadOf(e,tag){const a=new Int32Array(e.state,0,16);if(a[12]!==TAGS[tag])throw new Error('channel endpoint carries a different payload type');}
function encode(value,tag){
 if(tag==='string'){if(typeof value!=='string')throw new Error('channel payload must be a string');return new TextEncoder().encode(value);}
 if(!(value instanceof Uint8Array))throw new Error('channel payload must be bytes');return value;
}
function decode(u8,tag){return tag==='string'?new TextDecoder('utf-8',{fatal:true}).decode(u8):u8;}
function ringPut(a,r,u8){let w=a[10];const put=b=>{r[w]=b;w=(w+1)%a[8];};const n=u8.length;put(n&255);put((n>>>8)&255);put((n>>>16)&255);put((n>>>24)&255);for(let i=0;i<n;i++)put(u8[i]);a[10]=w;a[11]+=4+n;}
function ringGet(a,r){let p=a[9];const get=()=>{const b=r[p];p=(p+1)%a[8];return b;};const n=get()|(get()<<8)|(get()<<16)|(get()<<24);const out=new Uint8Array(n);for(let i=0;i<n;i++)out[i]=get();a[9]=p;a[11]-=4+n;return out;}
function sendMsg(h,value,tag,block){const e=checked(h,'sender');payloadOf(e,tag);const u8=encode(value,tag);
 for(;;){const r=lockedMsg(e.state,(a,ring)=>{
  if(a[6])throw new Error('channel receiver disconnected');if(!a[5])throw new Error('channel sender closed');
  if(u8.length+4>a[8])throw new Error('message of '+u8.length+' bytes exceeds the channel limit of '+(a[8]-4)+' bytes');
  if(a[4]===a[7]||a[8]-a[11]<u8.length+4)return {wait:Atomics.load(a,1)};
  ringPut(a,ring,u8);a[4]++;changed(a);return {done:true};});
  if(r.done)return block?undefined:true;if(!block)return false;Atomics.wait(new Int32Array(e.state,0,16),1,r.wait);}}
function recvMsg(h,tag,block){const e=checked(h,'receiver');payloadOf(e,tag);
 for(;;){const r=lockedMsg(e.state,(a,ring)=>{
  if(a[4]){const u8=ringGet(a,ring);a[4]--;changed(a);return {value:u8};}
  if(!a[5])throw new Error('channel sender disconnected');return {wait:Atomics.load(a,1)};});
  if(r.value)return decode(r.value,tag);if(!block)return null;Atomics.wait(new Int32Array(e.state,0,16),1,r.wait);}}
export const sendString=(h,v)=>sendMsg(h,v,'string',true),sendBytes=(h,v)=>sendMsg(h,v,'bytes',true);
export const trySendString=(h,v)=>sendMsg(h,v,'string',false),trySendBytes=(h,v)=>sendMsg(h,v,'bytes',false);
export const recvString=h=>recvMsg(h,'string',true),recvBytes=h=>recvMsg(h,'bytes',true);
export const tryRecvString=h=>recvMsg(h,'string',false),tryRecvBytes=h=>recvMsg(h,'bytes',false);
export const cloneSenderString=cloneSender,cloneSenderBytes=cloneSender;
export const closeSenderString=closeSender,closeSenderBytes=closeSender,closeReceiverString=closeReceiver,closeReceiverBytes=closeReceiver;

// Shared bool and non-blocking mutex entry. The bool lives in one Int32 word and uses
// sequentially consistent Atomics. try_update takes the lock once and gives up when it is held.
export function atomicBool(v){const state=new SharedArrayBuffer(16);new Int32Array(state,8,1)[0]=v?1:0;return sharedHandle(state,'atomicbool');}
const boolWord=h=>new Int32Array(sharedEntry(h,'atomicbool').state,8,1);
export function cloneAtomicBool(h){return sharedHandle(sharedEntry(h,'atomicbool').state,'atomicbool');}
export const atomicLoadBool=h=>Atomics.load(boolWord(h),0)===1;
export function atomicStoreBool(h,v){Atomics.store(boolWord(h),0,v?1:0);}
export const atomicSwapBool=(h,v)=>Atomics.exchange(boolWord(h),0,v?1:0)===1;
export const atomicCompareSwapBool=(h,expected,v)=>Atomics.compareExchange(boolWord(h),0,expected?1:0,v?1:0)===1;
export function mutexTryUpdate(h,fn){const e=sharedEntry(h,'mutex'),a=new Int32Array(e.state,0,2);if(Atomics.compareExchange(a,0,0,1)!==0)return null;
 try{if(Atomics.load(a,1))throw new Error('mutex poisoned');const b=new BigInt64Array(e.state,8,1);try{const value=fn(b[0]);if(typeof value!=='bigint'||value<-(1n<<63n)||value>=(1n<<63n))throw new Error('mutex callback did not return int64');b[0]=value;return value;}catch(error){Atomics.store(a,1,1);throw error;}}
 finally{Atomics.store(a,0,0);Atomics.notify(a,0);}}
