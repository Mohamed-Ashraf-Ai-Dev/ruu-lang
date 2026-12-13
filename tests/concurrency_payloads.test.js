import base from'node:test';const test=base;import assert from'node:assert/strict';
import{mkdtempSync,writeFileSync,rmSync}from'node:fs';import{join}from'node:path';import{tmpdir}from'node:os';import{spawnSync}from'node:child_process';
import{checkSource}from'../compiler/semantic/checker.js';
// string and bytes channels and spawn payloads: the interpreter, Node js and native llvm run them with the
// same output and traps; wasm (no threads) and the browser target refuse them by name.
const dir=mkdtempSync(join(tmpdir(),'ruu-payload-'));test.after(()=>rmSync(dir,{recursive:true,force:true}));
function run(source,backend){source=source.split('\\u{0}').join('');// a string cannot hold a NUL on ANY backend: the checker refuses the literal (E0902) and every other way into a string refuses one too, so the NUL payload this fixture used to carry lives in the bytes test below, where arbitrary bytes belong
 const file=join(dir,backend+'.ruu'),out=join(dir,backend);writeFileSync(file,source);
 if(backend==='interp')return spawnSync(process.execPath,['bin/ruu.js','run',file],{encoding:'utf8',timeout:20000});
 if(backend==='llvm'){const b=spawnSync(process.execPath,['bin/ruu.js','build',file,'--backend=llvm',`--out=${out}`],{encoding:'utf8',timeout:110000});assert.equal(b.status,0,b.stderr);return spawnSync(join(out,'program'),{encoding:'utf8',timeout:20000});}
 const b=spawnSync(process.execPath,['bin/ruu.js','build',file,'--backend=js',`--out=${out}`],{encoding:'utf8',timeout:20000});assert.equal(b.status,0,b.stderr);return spawnSync(process.execPath,[join(out,'program.mjs')],{encoding:'utf8',timeout:20000});}
const PRODUCE='fn produce(s:SenderString)->int64{var i:int64=0;while i<50{concurrent::send_string(s,"m"+to_string(i)+" é😀 \\u{0}x");i+=1;}return i;}';
const NATIVE=!!process.env.RUU_ZIG;
for(const backend of['interp','js','llvm']){
 const test=(name,fn)=>backend==='llvm'?base(name,{skip:!NATIVE&&'RUU_ZIG is not set'},fn):base(name,fn);
 test(`string channel keeps FIFO and unicode under capacity-one backpressure on ${backend}`,()=>{
  const r=run(PRODUCE+'fn main(){let(s,r)=concurrent::channel_string(1);let h=concurrent::spawn_sender_string(produce,s);var i:int64=0;var ok:int64=0;while i<50{let m=concurrent::recv_string(r);if m=="m"+to_string(i)+" é😀 \\u{0}x"{ok+=1;}i+=1;}print(to_string(ok));print(to_string(concurrent::join_int64(h)));concurrent::close_receiver_string(r);}',backend);
  assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'50\n50\n');});
 test(`bytes channel preserves every byte value and empty messages on ${backend}`,()=>{
  const r=run('fn main(){let(s,r)=concurrent::channel_bytes(3);let z=binary::zero(3);concurrent::send_bytes(s,z);concurrent::send_bytes(s,binary::zero(0));concurrent::send_bytes(s,binary::from_utf8("é"));let a=concurrent::recv_bytes(r);let b=concurrent::recv_bytes(r);let c=concurrent::recv_bytes(r);print(binary::hex_encode(a));print(to_string(binary::len(b)));print(binary::hex_encode(c));concurrent::close_sender_bytes(s);concurrent::close_receiver_bytes(r);}',backend);
  assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'000000\n0\nc3a9\n');});
 test(`try operations report full, empty and values on ${backend}`,()=>{
  const r=run('fn main(){let(s,r)=concurrent::channel_string(1);print(to_string(concurrent::try_recv_string(r)==none));print(to_string(concurrent::try_send_string(s,"a")));print(to_string(concurrent::try_send_string(s,"b")));let v=concurrent::try_recv_string(r)??"none";print(v);concurrent::close_sender_string(s);concurrent::close_receiver_string(r);}',backend);
  assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'true\ntrue\nfalse\na\n');});
 test(`two producers and counted close on ${backend}`,()=>{
  const r=run('fn p(s:SenderString)->int64{var i:int64=0;while i<20{concurrent::send_string(s,"x");i+=1;}return i;}fn main(){let(s,r)=concurrent::channel_string(4);let c=concurrent::clone_sender_string(s);let a=concurrent::spawn_sender_string(p,s);let b=concurrent::spawn_sender_string(p,c);var n:int64=0;while n<40{concurrent::recv_string(r);n+=1;}print(to_string(concurrent::join_int64(a)+concurrent::join_int64(b)));concurrent::recv_string(r);}',backend);
  assert.equal(r.status,1,r.stderr);assert.equal(r.stdout,'40\n');assert.match(r.stderr,/sender disconnected/);});
 test(`spawn payloads move a string and bytes into the worker on ${backend}`,()=>{
  const r=run('fn s(x:string)->int64{return string::char_len(x) as int64;}fn b(x:bytes)->int64{return binary::len(x) as int64;}fn main(){let a=concurrent::spawn_string(s,"héllo😀");let c=concurrent::spawn_bytes(b,binary::zero(7));print(to_string(concurrent::join_int64(a)));print(to_string(concurrent::join_int64(c)));}',backend);
  assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'6\n7\n');});
 test(`a message larger than the ring traps instead of blocking on ${backend}`,()=>{
  const r=run('fn main(){let(s,r)=concurrent::channel_bytes(1);concurrent::send_bytes(s,binary::zero(70000));}',backend);
  assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/exceeds the channel limit of 65532 bytes/);});
 test(`receiver close and invalid capacity trap on ${backend}`,()=>{
  let r=run('fn main(){let(s,r)=concurrent::channel_string(1);concurrent::close_receiver_string(r);concurrent::send_string(s,"a");}',backend);assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/receiver disconnected/);
  r=run('fn main(){let(s,r)=concurrent::channel_bytes(0);}',backend);assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/channel capacity/);});
}
for(const[name,source,code]of[
 ['sender is consumed by spawn','fn p(s:SenderString)->int64{return 1;}fn main(){let(s,r)=concurrent::channel_string(1);let h=concurrent::spawn_sender_string(p,s);concurrent::send_string(s,"a");}','E0700'],
 ['string endpoint cannot carry bytes','fn main(){let(s,r)=concurrent::channel_string(1);concurrent::send_bytes(s,binary::zero(1));}','E0200'],
 ['string endpoint is not an int64 endpoint','fn main(){let(s,r)=concurrent::channel_string(1);concurrent::send_int64(s,1);}','E0200'],
 ['payload endpoint clone rejected','fn main(){let(s,r)=concurrent::channel_bytes(1);let c=core::clone(&s);}','E0800'],
 ['payload endpoint cannot be forged','fn main(){let s=SenderBytes{};}','E0800'],
 ['receiver close consumes','fn main(){let(s,r)=concurrent::channel_string(1);concurrent::close_receiver_string(r);concurrent::recv_string(r);}','E0700'],
 ['spawn_string worker signature checked','fn p(n:int64)->int64{return n;}fn main(){let h=concurrent::spawn_string(p,"a");}','E0800'],
 ['spawn_bytes rejects a string','fn p(n:bytes)->int64{return 1;}fn main(){let h=concurrent::spawn_bytes(p,"a");}','E0200'],
 ['reusable closure cannot capture a payload endpoint','fn main(){let(s,r)=concurrent::channel_string(1);let f=||->int64{concurrent::send_string(s,"a");return 1;};}','E0800'],
])test(name,()=>assert.ok(checkSource('fn main(){}\n'.length&&source).diagnostics.some(d=>d.code===code),name));
const REFUSE='fn main(){let(s,r)=concurrent::channel_string(1);concurrent::send_string(s,"a");}';
for(const backend of['wasm'])test(`${backend} refuses payload channels by operation name`,{skip:!process.env.RUU_ZIG&&'RUU_ZIG is not set'},()=>{
 const file=join(dir,'ref-'+backend+'.ruu');writeFileSync(file,REFUSE);
 const r=spawnSync(process.execPath,['bin/ruu.js','build',file,`--backend=${backend}`,`--out=${join(dir,'ro-'+backend)}`],{encoding:'utf8'});
 assert.equal(r.status,1);assert.match(r.stderr,new RegExp(`E-BACKEND.*${backend} cannot compile.*concurrent::(channel|send)_string`));});
test('browser target refuses payload channels',()=>{const file=join(dir,'ref-html.ruu');writeFileSync(file,REFUSE);
 const r=spawnSync(process.execPath,['bin/ruu.js','build',file,'--backend=js','--target=html',`--out=${join(dir,'ro-html')}`],{encoding:'utf8'});
 assert.equal(r.status,1);assert.match(r.stderr,/E-BACKEND.*Node worker_threads/);});

// Pinned contract, not a defect report. docs/CONCURRENCY.md:245-247 states the int64 rule - "try_recv_int64
// returns none when empty, a present int64 on delivery and traps on disconnect" - and :277-286 says the
// string and bytes channels keep "the disconnect traps ... of the int64 channels". So try_recv_string
// returns none on an empty channel that still has a live sender, and traps once every sender has closed.
// This is here so that a later change from trap to none has to change a test that says why it was a trap.
for(const backend of['interp','js','llvm'])test(`try_recv_string is none while a sender is live and traps on disconnect on ${backend}`,{skip:backend==='llvm'&&!process.env.RUU_ZIG&&'RUU_ZIG is not set'},()=>{
 const r=run('fn main(){let(s,r)=concurrent::channel_string(2);print(concurrent::try_recv_string(r)??"none");concurrent::close_sender_string(s);print(concurrent::try_recv_string(r)??"none");print("after");}',backend);
 assert.equal(r.status,1,r.stderr);assert.equal(r.stdout,'none\n');assert.match(r.stderr,/channel sender disconnected/);});
