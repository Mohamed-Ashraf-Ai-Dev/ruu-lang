import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSource} from '../compiler/semantic/checker.js';
const ds=(body,ret='&H')=>checkSource(`struct H {n:int32} fn f(p:&H,i:uint64,flag:bool)->${ret} { ${body} }`).diagnostics.filter(d=>d.severity==='error');
function bad(body,ret) {const found=ds(body,ret);assert.ok(found.some(d=>d.code==='E0703'),body+': '+JSON.stringify(found));}
function good(body,ret) {assert.deepEqual(ds(body,ret),[],body);}

test('whole fixed-array returns retain every element reference origin',()=>{
 bad('let h=H {n:2};return [&h,p];','[&H;2]');
 bad('let h=H {n:2};let a=[&h,p];return a;','[&H;2]');
 good('return [p,p];','[&H;2]');
});
test('constant array indices select only their own reference origins',()=>{
 bad('let h=H {n:2};let a=[&h,p];return a[0];');
 good('let h=H {n:2};let a=[&h,p];return a[1];');
 bad('let h=H {n:2};let a=[&h,p];return a[0 as uint64];');
 bad('let h=H {n:2};let a=[(&h,p),(p,p)];return a[0].0;');
 good('let h=H {n:2};let a=[(&h,p),(p,p)];return a[0].1;');
});
test('dynamic array reads conservatively join possible elements',()=>{
 bad('let h=H {n:2};let a=[&h,p];return a[i];');
 good('let a=[p,p];return a[i];');
 bad('let h=H {n:2};let a=[(&h,p),(p,p)];return a[i].0;');
 good('let h=H {n:2};let a=[(&h,p),(p,p)];return a[i].1;');
});
test('array writes replace a known element but preserve earlier aliases',()=>{
 bad('let h=H {n:2};var a=[p,p];a[0]=&h;return a[0];');
 good('let h=H {n:2};var a=[&h,p];a[0]=p;return a[0];');
 bad('let h=H {n:2};var a=[&h,p];let r=a[0];a[0]=p;return r;');
 good('let h=H {n:2};var a=[p,p];let r=a[0];a[0]=&h;return r;');
});
test('dynamic writes may taint any element but cannot clear a known bad origin',()=>{
 bad('let h=H {n:2};var a=[p,p];a[i]=&h;return a[0];');
 bad('let h=H {n:2};var a=[&h,p];a[i]=p;return a[0];');
 good('var a=[p,p];a[i]=p;return a[0];');
});
test('array origins survive tuples, branch joins, blocks and whole-array replacement',()=>{
 bad('let h=H {n:2};let t=([&h,p],3);let (a,n)=t;return a[0];');
 good('let h=H {n:2};var a=[&h,p];a=[p,p];return a[0];');
 bad('let h=H {n:2};var a=[p,p];if flag {a[0]=&h;}return a[0];');
 bad('let a={let h=H {n:2};[&h,p]};return a[0];');
});
