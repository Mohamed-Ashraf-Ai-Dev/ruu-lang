import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSource} from '../compiler/semantic/checker.js';
const ds=body=>checkSource(`struct H {n:int32} struct W {left:&H,right:&H} fn f(p:&H,flag:bool)->&H {${body}}`).diagnostics.filter(d=>d.severity==='error');
function bad(body){const d=ds(body);assert.ok(d.some(x=>x.code==='E0703'),body+': '+JSON.stringify(d));}
function good(body){assert.deepEqual(ds(body),[],body);}
test('writes through aggregate references update the original local provenance',()=>{
 bad('let h=H {n:2};var w=W {left:p,right:p};{let b=&mut w;b.left=&h;}return w.left;');
 bad('let h=H {n:2};var a=[p,p];{let b=&mut a;b[0]=&h;}return a[0];');
 good('let h=H {n:2};var w=W {left:p,right:p};{let b=&mut w;b.left=&h;}return w.right;');
});
test('reference aliases read the current aggregate rather than a stale snapshot',()=>{
 bad('let h=H {n:2};var w=W {left:p,right:p};let b=&mut w;let alias=b;b.left=&h;return alias.left;');
 good('let h=H {n:2};var w=W {left:&h,right:p};let b=&mut w;let alias=b;b.left=p;return alias.left;');
});
test('copied aggregate payloads remain snapshots even when borrowed storage changes',()=>{
 bad('let h=H {n:2};var w=W {left:&h,right:p};let saved=w;let b=&mut w;b.left=p;return saved.left;');
 good('let h=H {n:2};var w=W {left:p,right:p};let saved=w;let b=&mut w;b.left=&h;return saved.left;');
});
