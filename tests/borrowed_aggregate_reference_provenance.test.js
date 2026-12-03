import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSource} from '../compiler/semantic/checker.js';
const ds=(body,ret='&H')=>checkSource(`struct H {n:int32} struct W {left:&H,right:&H} fn f(p:&H,i:uint64)->${ret} {${body}}`).diagnostics.filter(d=>d.severity==='error');
function bad(body,ret){const d=ds(body,ret);assert.ok(d.some(x=>x.code==='E0703'),body+': '+JSON.stringify(d));}
function good(body,ret){assert.deepEqual(ds(body,ret),[],body);}
test('shared borrowed structs retain reference-valued field origins',()=>{
 bad('let h=H {n:2};let w=W {left:&h,right:p};let b=&w;return b.left;');
 good('let h=H {n:2};let w=W {left:&h,right:p};let b=&w;return b.right;');
 bad('let h=H {n:2};let w=W {left:&h,right:p};let b=&w;let alias=b;return alias.left;');
 good('let w=W {left:p,right:p};let b=&w;return b.left;');
});
test('shared borrowed arrays preserve constant and dynamic element origins',()=>{
 bad('let h=H {n:2};let a=[&h,p];let b=&a;return b[0];');
 good('let h=H {n:2};let a=[&h,p];let b=&a;return b[1];');
 bad('let h=H {n:2};let a=[&h,p];let b=&a;return b[i];');
 good('let a=[p,p];let b=&a;return b[i];');
});
test('explicit aggregate dereference retains field origins',()=>{
 bad('let h=H {n:2};let w=W {left:&h,right:p};let b=&w;return (*b).left;');
 good('let h=H {n:2};let w=W {left:&h,right:p};let b=&w;return (*b).right;');
 bad('let h=H {n:2};let w=W {left:&h,right:p};let b=&w;return *b;','W');
});
