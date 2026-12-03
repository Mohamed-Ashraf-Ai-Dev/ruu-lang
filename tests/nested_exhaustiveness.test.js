import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';
const errors=s=>checkSource(s).diagnostics.filter(d=>d.severity==='error');
const wrapped=arms=>'enum E{A(string),B}fn f(o:?E){match o {'+arms+'}}';
test('optional enum payload variants together cover some',()=>{
 assert.deepEqual(errors(wrapped('some(E::A(s))=>print(s),some(E::B)=>{},none=>{}')),[]);
 assert.ok(errors(wrapped('some(E::A(s))=>print(s),none=>{}')).some(d=>d.code==='E0213'));
});
test('tuple boolean combinations remain correlated under optional and enum payloads',()=>{
 const pre='enum E{A((bool,bool))}fn f(o:?E){match o {';
 const arms=['some(E::A((true,true)))','some(E::A((true,false)))','some(E::A((false,true)))','some(E::A((false,false)))'];
 assert.deepEqual(errors(pre+arms.map(p=>p+'=>{}').join(',')+',none=>{}}}'),[]);
 assert.ok(errors(pre+arms.slice(1).map(p=>p+'=>{}').join(',')+',none=>{}}}').some(d=>d.code==='E0213'));
});
test('refutable payloads and guards do not count as complete variant coverage',()=>{
 assert.ok(errors('enum E{A(int64)}fn f(o:E){match o{E::A(1)=>{}}}').some(d=>d.code==='E0213'));
 assert.ok(errors(wrapped('some(E::A(s)) if false=>{},some(E::B)=>{},none=>{}')).some(d=>d.code==='E0213'));
});

test('some true, some false and none cover optional bool',()=>{
 assert.deepEqual(errors('fn f(o:?bool){match o{some(true)=>{},some(false)=>{},none=>{}}}'),[]);
});
