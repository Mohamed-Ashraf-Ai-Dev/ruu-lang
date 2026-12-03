import test from 'node:test';
import assert from 'node:assert/strict';
import {makeInterp} from '../compiler/interpreter/interpreter.js';
const src=`fn fib(n:int64)->int64{if n<2{return n;}return fib(n-1)+fib(n-2);}
fn side(n:int64)->int64{print(to_string(n));return n;}
fn f(n:int64)->int64{if n>0{return side(n)+side(n+1);}return 0;}
fn wide(n:int8)->int8{return n+1;}
fn main(){}`;
test('scalar plans cache code, not results, and preserve call effects',()=>{
 const output=[];const i=makeInterp(src,s=>output.push(s));
 assert.equal(i.callByName('fib',[20n]),6765n);
 assert.equal(i.callByName('f',[2n]),5n);assert.equal(i.callByName('f',[3n]),7n);
 assert.deepEqual(output,['2','3','3','4']);assert.equal(i.callDepth,0);
});
test('scalar plans keep checked integer traps and restore call state',()=>{
 const i=makeInterp(src);assert.throws(()=>i.callByName('wide',[127n]),/integer overflow/);
 assert.equal(i.callDepth,0);assert.equal(i.callByName('wide',[1n]),2n);
});
test('budgeted functions use the step-counting evaluator',()=>{
 const i=makeInterp(src);i.testBudget={steps:20,deadline:Date.now()+10000};
 assert.throws(()=>i.callByName('fib',[35n]),/test execution limit exceeded/);assert.equal(i.callDepth,0);
});
test('non-returning if branch tail does not become an early function return',()=>{
 const i=makeInterp('fn f(n:int64)->int64{if n>0{1;}return 2;}fn main(){}');
 assert.equal(i.callByName('f',[1n]),2n);
});
test('budgeted calls use scalar plans too, and the budget still binds',()=>{
 // Regression for the coverage gap: plans used to be disabled under testBudget, so the
 // `??` planner crash only showed under `ruu run`, never under `ruu test`.
 // Note: `0 - 1` instead of `-1` because the planner has no Unary case (safe fallback).
 const src2='fn half(x:int32)->?int32{if x>0{return x;}return none;}\nfn pick(x:int32)->int32{return half(x) ?? (0 - 1);}\nfn main(){}';
 const i=makeInterp(src2);i.testBudget={steps:100000,deadline:Date.now()+10000};
 let used=0;const orig=i.scalarPlan.bind(i);
 i.scalarPlan=(sig)=>{const p=orig(sig);return p&&((args)=>{used++;return p(args);});};
 assert.equal(i.callByName('pick',[3n]),3n);
 assert.equal(i.callByName('pick',[0n]),0n-1n);
 assert.ok(used>0,'the budgeted call ran through a scalar plan');
 assert.ok(i.testBudget.steps<100000,'planned calls charge the step budget');
 const j=makeInterp(src);j.testBudget={steps:20,deadline:Date.now()+10000};
 assert.throws(()=>j.callByName('fib',[35n]),/test execution limit exceeded/);assert.equal(j.callDepth,0);
});
