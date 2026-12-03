import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';
for(const type of ['Vec<string>','?Vec<string>'])test(`expected ${type} reaches Vec::new`,()=>{
 assert.deepEqual(checkSource(`fn main(){let v: ${type} = Vec::new();}`).diagnostics.filter(d=>d.severity==='error'),[]);
});
test('Vec inference diagnostic suggests syntax the parser accepts',()=>{
 const ds=checkSource('fn main(){let v=Vec::new();}').diagnostics;
 const d=ds.find(d=>d.code==='E0231');assert.ok(d);assert.match(d.message,/let v: Vec<int64> = Vec::new\(\)/);assert.doesNotMatch(d.message,/::</);
 assert.deepEqual(checkSource('fn main(){let v: Vec<int64> = Vec::new();}').diagnostics.filter(d=>d.severity==='error'),[]);
});
