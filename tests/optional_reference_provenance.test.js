import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSource} from '../compiler/semantic/checker.js';
const errors=(body,ret='?&H')=>checkSource(`struct H { n:int32 } fn f(p:&H,flag:bool)->${ret} { ${body} }`).diagnostics.filter(d=>d.severity==='error');
const bad=(body,ret)=>assert.ok(errors(body,ret).some(d=>d.code==='E0703'),body+': '+JSON.stringify(errors(body,ret)));
const good=(body,ret)=>assert.deepEqual(errors(body,ret),[],body);

test('optional return checks direct, aliased and tail references',()=>{
 bad('let h=H {n:2};return &h;');
 bad('let h=H {n:2};let r:?&H=&h;return r;');
 bad('let h=H {n:2};let r:?&H=&h;r');
 good('return p;');good('return none;');
 good('let r:?&H=p;return r;');
});
test('optional reference assignment replaces origins without changing prior aliases',()=>{
 bad('let h=H {n:2};var r:?&H=none;r=&h;return r;');
 good('let h=H {n:2};var r:?&H=&h;r=none;return r;');
 good('let h=H {n:2};var r:?&H=&h;r=p;return r;');
 bad('let h=H {n:2};var r:?&H=&h;let alias=r;r=none;return alias;');
 good('let h=H {n:2};var r:?&H=p;let alias=r;r=&h;return alias;');
});
test('coalescing and propagation retain optional reference provenance',()=>{
 bad('let h=H {n:2};let r:?&H=&h;return r ?? p;','&H');
 bad('let h=H {n:2};let r:?&H=none;return r ?? &h;','&H');
 bad('let h=H {n:2};let r:?&H=&h;return r?;');
 good('let r:?&H=p;return r?;');
 good('let r:?&H=p;return r ?? p;','&H');
});
test('optional tuple payloads retain per-element origins when unwrapped',()=>{
 bad('let h=H {n:2};let t:?(&H,int32)=(&h,3);return t;','?(&H,int32)');
 bad('let h=H {n:2};let t:?(&H,int32)=(&h,3);return t?;','?(&H,int32)');
 bad('let h=H {n:2};let t:?(&H,&H)=(&h,p);return (t ?? (p,p)).0;','&H');
 good('let h=H {n:2};let t:?(&H,&H)=(&h,p);return (t ?? (p,p)).1;','&H');
 good('let t:?(&H,int32)=(p,3);return t;','?(&H,int32)');
});
test('branches and destructured optional references preserve their own origins',()=>{
 bad('let h=H {n:2};let r:?&H=if flag { &h } else { p };return r;');
 bad('let h=H {n:2};let r:?&H=&h;let (x,n)=(r,3);return x;');
 good('let h=H {n:2};let r:?&H=p;let (x,n)=(r,3);return x;');
});
