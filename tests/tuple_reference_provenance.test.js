import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSource} from '../compiler/semantic/checker.js';
const ds=(body,ret='&H')=>checkSource(`struct H { n:int32 } fn f(p:&H,flag:bool)->${ret} { ${body} }`).diagnostics.filter(d=>d.severity==='error');
function bad(body,ret) { const found=ds(body,ret); assert.ok(found.some(d=>d.code==='E0703'),body+': '+JSON.stringify(found)); }
function good(body,ret) {assert.deepEqual(ds(body,ret),[],body);}

test('tuple destructuring preserves each reference origin independently',()=>{
 bad('let h=H {n:2};let (r,n)=(&h,3);return r;');
 bad('let h=H {n:2};let t=(&h,3);let (r,n)=t;return r;');
 good('let h=H {n:2};let (a,b)=(&h,p);return b;');
 bad('let h=H {n:2};let (a,b)=(&h,p);return a;');
});
test('tuple fields and nested tuple fields retain their own origins',()=>{
 bad('let h=H {n:2};let t=(&h,p);return t.0;');
 good('let h=H {n:2};let t=(&h,p);return t.1;');
 bad('let h=H {n:2};let t=((&h,p),3);return (t.0).0;');
 good('let h=H {n:2};let t=((&h,p),3);return (t.0).1;');
});
test('returning a tuple whole checks local references recursively',()=>{
 bad('let h=H {n:2};return (&h,3);','(&H,int32)');
 bad('let h=H {n:2};let t=(&h,3);return t;','(&H,int32)');
 bad('let h=H {n:2};let t=((p,&h),3);return t;','((&H,&H),int32)');
 good('return (p,3);','(&H,int32)');
});
test('tuple field writes do not rewrite a previously destructured reference',()=>{
 good('let h=H {n:2};var t=(p,3);let (r,n)=t;t.0=&h;return r;');
 bad('let h=H {n:2};var t=(&h,3);let (r,n)=t;t.0=p;return r;');
 bad('let h=H {n:2};var t=(p,3);let (r,n)=t;t.0=&h;return t.0;');
 good('let h=H {n:2};var t=(&h,3);let (r,n)=t;t.0=p;return t.0;');
});
test('tuple reassignment, branch joins and block tails preserve element provenance',()=>{
 bad('let h=H {n:2};var t=(p,3);t=(&h,4);return t.0;');
 good('let h=H {n:2};var t=(&h,3);t=(p,4);return t.0;');
 bad('let h=H {n:2};var t=(p,3);if flag { t.0=&h; } return t.0;');
 bad('let h=H {n:2};let t=if flag { (&h,p) } else { (p,p) };return t.0;');
 good('let h=H {n:2};let t=if flag { (&h,p) } else { (p,p) };return t.1;');
 bad('let t={let h=H {n:2};(&h,3)};let (r,n)=t;return r;');
});
