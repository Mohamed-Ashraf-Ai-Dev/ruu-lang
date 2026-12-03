import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSource} from '../compiler/semantic/checker.js';
const ds=(body,ret='&H')=>checkSource(`struct H {n:int32} struct W {r:&H} fn f(p:&H)->${ret} {${body}}`).diagnostics.filter(d=>d.severity==='error');
function bad(body,ret){const d=ds(body,ret);assert.ok(d.some(x=>x.code==='E0703'),body+': '+JSON.stringify(d));}
function good(body,ret){assert.deepEqual(ds(body,ret),[],body);}
test('identity reference casts preserve local origins',()=>{
 bad('let h=H {n:2};return &h as &H;');
 bad('let h=H {n:2};let r=&h as &H;return r;');
 bad('let h=H {n:2};let r=&h;return (r as &H) as &H;');
 good('return p as &H;');
});
test('identity aggregate casts preserve per-element origins',()=>{
 bad('let h=H {n:2};let w=W {r:&h};return (w as W).r;');
 bad('let h=H {n:2};return (W {r:&h}) as W;','W');
 bad('let h=H {n:2};let a=[&h,p];return (a as [&H;2])[0];');
 good('let h=H {n:2};let a=[&h,p];return (a as [&H;2])[1];');
 bad('let h=H {n:2};let t=(&h,p);return (t as (&H,&H)).0;');
 good('let h=H {n:2};let t=(&h,p);return (t as (&H,&H)).1;');
});
test('casted aliases keep snapshots after their source changes',()=>{
 bad('let h=H {n:2};var r=&h;let alias=r as &H;r=p;return alias;');
 good('let h=H {n:2};var r=p;let alias=r as &H;r=&h;return alias;');
});
