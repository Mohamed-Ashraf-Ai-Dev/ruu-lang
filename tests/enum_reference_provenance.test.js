import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSource} from '../compiler/semantic/checker.js';
const ds=(body,ret='&H')=>checkSource(`struct H {n:int32} enum E { A(&H), B(&H), Empty } fn f(p:&H,flag:bool)->${ret} { ${body} }`).diagnostics.filter(d=>d.severity==='error');
function bad(body,ret){const d=ds(body,ret);assert.ok(d.some(x=>x.code==='E0703'),body+': '+JSON.stringify(d));}
function good(body,ret){assert.deepEqual(ds(body,ret),[],body);}

test('enum payload references cannot escape in a returned enum',()=>{
 bad('let h=H {n:2};return E::A(&h);','E');
 bad('let h=H {n:2};let e=E::A(&h);return e;','E');
 good('return E::A(p);','E');good('return E::Empty;','E');
});
test('match bindings retain the selected variant payload provenance',()=>{
 bad('let h=H {n:2};let e=E::A(&h);return match e { A(r)=>r, B(r)=>r, Empty=>p };');
 good('let e=E::A(p);return match e { A(r)=>r, B(r)=>r, Empty=>p };');
 bad('let h=H {n:2};let e=if flag {E::A(&h)} else {E::B(p)};return match e {A(r)=>r,B(r)=>r,Empty=>p};');
});
test('enum variant origins do not contaminate unrelated variants',()=>{
 good('let h=H {n:2};let e=if flag {E::A(&h)} else {E::B(p)};return match e {A(r)=>p,B(r)=>r,Empty=>p};');
 bad('let h=H {n:2};let e=if flag {E::A(p)} else {E::B(&h)};return match e {A(r)=>p,B(r)=>r,Empty=>p};');
});
test('enum replacement and pattern lexical scope preserve snapshots',()=>{
 bad('let h=H {n:2};var e=E::A(&h);let alias=e;e=E::A(p);return alias;','E');
 good('let h=H {n:2};var e=E::A(&h);e=E::A(p);return e;','E');
 good('let r=p;let h=H {n:2};let e=E::A(&h);match e {A(payload)=>{},B(payload)=>{},Empty=>{}}return r;');
});

test('invalid nested patterns remain checker diagnostics, never ownership exceptions',()=>{
 const found=checkSource('enum E { A(int32), B } fn f(e:E) { match e { A((true,x)) => print("x") } }').diagnostics;
 assert.ok(found.some(d=>d.code==='E0212'));
});
test('provenance bindings do not change the established pattern move policy',()=>{
 const found=checkSource('fn main() { match json::parse("[]") { Ok(v) => { print(to_string(json::kind(v))); print(to_string(json::kind(v))); }, Err(e) => print(e.code) } }').diagnostics;
 assert.deepEqual(found.filter(d=>d.severity==='error'),[]);
});

test('match-arm bindings cannot shadow an outer binding',()=>{
 const found=ds('let r=p;let e=E::A(p);match e {A(r)=>{},B(payload)=>{},Empty=>{}}return r;');
 assert.ok(found.some(d=>d.code==='E0102'&&d.line>0&&d.col>0));
});
