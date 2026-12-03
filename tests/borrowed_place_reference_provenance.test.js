import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSource} from '../compiler/semantic/checker.js';
const ds=src=>checkSource(src).diagnostics.filter(d=>d.severity==='error');
function bad(src){const found=ds(src);assert.ok(found.some(d=>d.code==='E0703'),src+': '+JSON.stringify(found));}
function good(src){assert.deepEqual(ds(src),[],src);}
test('borrows of local array elements cannot escape directly or through aliases',()=>{
 bad('fn f()->&int32 {let a=[2,3];return &a[0];}');
 bad('fn f(i:uint64)->&int32 {let a=[2,3];let r=&a[i];return r;}');
 bad('struct W {a:[int32;2]} fn f()->&int32 {let w=W {a:[2,3]};return &w.a[0];}');
 bad('struct W {n:int32} fn f()->&int32 {let a=[W {n:2}];return &a[0].n;}');
});
test('borrows of caller-owned array elements remain valid',()=>{
 good('fn f(a:&[int32;2])->&int32 {return &a[0];}');
 good('fn f(a:&[int32;2],i:uint64)->&int32 {let r=&a[i];return r;}');
 good('struct W {a:[int32;2]} fn f(w:&W)->&int32 {return &w.a[0];}');
});
test('borrowed temporaries cannot escape',()=>{
 bad('struct H {n:int32} fn f()->&H {return &H {n:2};}');
 bad('fn f()->&int32 {return &(2+3);}');
 bad('fn f()->&int32 {let r=&(2+3);return r;}');
 bad('fn f()->&int32 {return &[2,3][0];}');
});
test('borrowing a by-value parameter element still refers to this call',()=>{
 bad('fn f(a:[int32;2])->&int32 {return &a[0];}');
});
