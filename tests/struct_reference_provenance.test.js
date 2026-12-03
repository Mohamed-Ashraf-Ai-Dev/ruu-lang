import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSource} from '../compiler/semantic/checker.js';
const ds=(body,ret='&H')=>checkSource(`struct H {n:int32} struct W {left:&H,right:&H} struct N {w:W} fn f(p:&H,flag:bool)->${ret} { ${body} }`).diagnostics.filter(d=>d.severity==='error');
function bad(body,ret) {const found=ds(body,ret);assert.ok(found.some(d=>d.code==='E0703'),body+': '+JSON.stringify(found));}
function good(body,ret) {assert.deepEqual(ds(body,ret),[],body);}

test('whole structs and their fields preserve local reference origins',()=>{
 bad('let h=H {n:2};return W {left:&h,right:p};','W');
 bad('let h=H {n:2};let w=W {left:&h,right:p};return w;','W');
 bad('let h=H {n:2};let w=W {right:p,left:&h};return w.left;');
 good('let h=H {n:2};let w=W {right:p,left:&h};return w.right;');
 good('return W {left:p,right:p};','W');
});
test('struct field assignments preserve snapshots and replace only the selected field',()=>{
 bad('let h=H {n:2};var w=W {left:p,right:p};w.left=&h;return w.left;');
 good('let h=H {n:2};var w=W {left:&h,right:p};w.left=p;return w.left;');
 bad('let h=H {n:2};var w=W {left:&h,right:p};let r=w.left;w.left=p;return r;');
 good('let h=H {n:2};var w=W {left:p,right:p};let r=w.left;w.left=&h;return r;');
});
test('nested struct fields retain precise origins',()=>{
 bad('let h=H {n:2};let n=N {w:W {left:&h,right:p}};return n.w.left;');
 good('let h=H {n:2};let n=N {w:W {left:&h,right:p}};return n.w.right;');
 bad('let h=H {n:2};return N {w:W {left:&h,right:p}};','N');
 bad('let h=H {n:2};var n=N {w:W {left:p,right:p}};n.w.left=&h;return n.w.left;');
});
test('struct values propagate through arrays, tuples, blocks and branches',()=>{
 bad('let h=H {n:2};let a=[W {left:&h,right:p}];return a[0].left;');
 good('let h=H {n:2};let a=[W {left:&h,right:p}];return a[0].right;');
 bad('let h=H {n:2};let (w,k)=(W {left:&h,right:p},3);return w.left;');
 bad('let w={let h=H {n:2};W {left:&h,right:p}};return w.left;');
 bad('let h=H {n:2};var w=W {left:p,right:p};if flag {w.left=&h;}return w.left;');
 good('let h=H {n:2};var w=W {left:&h,right:p};w=W {left:p,right:p};return w.left;');
});
