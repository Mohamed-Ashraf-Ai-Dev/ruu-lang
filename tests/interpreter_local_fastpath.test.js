import test from 'node:test';
import assert from 'node:assert/strict';
import {makeInterp, runSource} from '../compiler/interpreter/interpreter.js';

test('local reads and assignments preserve shadowing and value copies', () => {
  const out = [];
  runSource(`fn main(){
    var x=1;
    {var x=2;x+=3;print(to_string(x));}
    print(to_string(x));
    var a=[1,2];var b=[3,4];b=a;a[0]=9;print(to_string(b));
  }`, {out:s=>out.push(s)});
  assert.deepEqual(out, ['5','1','[1, 2]']);
});

test('local assignment evaluates its RHS before resolving the binding', () => {
  const i = makeInterp('fn main(){}');
  const b = {v:1n};
  i.find = () => b;
  i.eval = () => {b.v=4n;return 3n;};
  const e = {target:{type:'Path',segments:['x']},op:'+='};
  i.binop = (op,l,r) => {assert.equal(op,'+');return l+r;};
  assert.equal(i.assign(e), undefined);
  assert.equal(b.v,7n);
});

test('journaled locals retain undo and shielded locals retain secret wiping', () => {
  const i = makeInterp('fn main(){}');
  const b = {v:1n};
  i.find = () => b;
  i.eval = () => 2n;
  const e = {target:{type:'Path',segments:['x']},op:'='};
  i.journal=[];
  i.assign(e);
  assert.equal(b.v,2n);assert.equal(i.journal.length,1);
  i.journal[0]();assert.equal(b.v,1n);
  i.journal=null;
  const secret={$secret:true};b.v=secret;b.shield=true;
  let wiped=null;i.wipeSecret=v=>{wiped=v;};
  i.assign(e);assert.equal(wiped,secret);assert.equal(b.v,2n);
});
