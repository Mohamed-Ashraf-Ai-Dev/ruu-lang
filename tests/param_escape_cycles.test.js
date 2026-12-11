// A CALL CYCLE OVER A STRING PARAMETER, classified deliberately.
//
// `fn walk(b: &Box, out: &mut string) { walk(&b.children[i], out); }` is ordinary Ruu - a recursive
// walk with an out-parameter - and it used to kill the compiler: classifyParamNode recursed into the
// callee's body through the resolve callback with no visited set and no memo, so f calling f ended in
// "Maximum call stack size exceeded" at compiler/analysis/param_escape.js. tests/kit/widgets_text.ruu
// is the tree walk that hit it on the real fixture.
//
// THE CONTROL IS THAT THIS FILE COULD NOT RUN BEFORE THE FIX. Every test below calls the compiler's own
// entry point on a call cycle, so on the pre-fix tree the first one dies with a RangeError rather than
// asserting anything - a red, not a skip. What the fix must not do is buy termination by giving up: a
// guard that stops on a revisit and returns borrow-read would make a cycle with a real escape classify
// as a borrow, which licenses freeing a block the callee kept. So the third case below is the one that
// would go red if the analysis stopped early, and it is the reason the fix iterates to a fixed point
// instead of returning the first answer the stack reached.
//
// Measured on this tree, host x86_64, node 22: the three files below classify as
//   self    f:borrow-read                       (the parameter is only passed round the cycle)
//   mutual  f:borrow-read  g:borrow-read        (same, through two functions)
//   escape  f:escapes      g:escapes            (g hands it to sink, which returns it)
// and all three compile with --backend=llvm --emit-ir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../compiler/parser/parser.js';
import { classifyFile, classifyParamNode, BORROW_READ, ESCAPE } from '../compiler/analysis/param_escape.js';

// The backend's shape: one resolver per program, keyed by name, so every function in a file is
// classified against the same answers - which is what makes a cycle settle instead of oscillate.
function classifier(src) {
  const ast = parse(src);
  const fns = new Map();
  for (const it of ast.items ?? []) if (it && it.type === 'Fn' && it.name) fns.set(it.name, it);
  const resolve = (call) => {
    const c = call && call.callee;
    if (!c || c.type !== 'Path' || !Array.isArray(c.segments) || c.segments.length !== 1) return null;
    return fns.get(c.segments[0]) ?? null;
  };
  return (name, i = 0) => classifyParamNode(fns.get(name), i, resolve);
}

test('a function that calls itself terminates and stays a borrow', () => {
  const cls = classifier('fn f(s: string) { f(s); }\nfn main() { f("x"); }\n');
  assert.equal(cls('f'), BORROW_READ, 'the parameter is only passed round the cycle');
});

test('two functions calling each other terminate and stay borrows', () => {
  const cls = classifier('fn f(s: string) { g(s); }\nfn g(s: string) { f(s); }\nfn main() { f("x"); }\n');
  assert.equal(cls('f'), BORROW_READ);
  assert.equal(cls('g'), BORROW_READ);
});

test('a cycle with a real escape classifies as escapes, not as a borrow', () => {
  // THE CONTROL. If a fix stops the recursion on a revisit and answers borrow-read, this goes red.
  const cls = classifier('fn sink(s: string) -> string { return s; }\nfn f(s: string) { g(s); }\nfn g(s: string) { f(s); sink(s); }\nfn main() { f("x"); }\n');
  assert.equal(cls('sink'), ESCAPE, 'sink returns the parameter');
  assert.equal(cls('g'), ESCAPE, 'g hands it to sink');
  assert.equal(cls('f'), ESCAPE, 'f hands it to g, and the escape is in the cycle');
});

test('the census path and the compiler path give one answer on every cycle shape', () => {
  // TWO PATHS, ONE ANSWER. classifyFile (the census and the dump) used to run its own guard - a per
  // chain seen set answering borrow-read on a revisit, a depth cap of 6 answering escapes - so a cycle
  // could be classified two ways depending on which path asked. It now asks the same function the
  // backend asks. This is the assertion that keeps them from drifting apart again.
  const cases = [
    ['fn f(s: string) { f(s); }\nfn main() { f("x"); }\n', 'f', BORROW_READ],
    ['fn f(s: string) { g(s); }\nfn g(s: string) { f(s); }\nfn main() { f("x"); }\n', 'f', BORROW_READ],
    ['fn sink(s: string) -> string { return s; }\nfn f(s: string) { g(s); }\nfn g(s: string) { f(s); sink(s); }\nfn main() { f("x"); }\n', 'sink', ESCAPE],
  ];
  for (const [src, callee, want] of cases) {
    const r = classifyFile(parse(src));
    const site = r.calls.find((c) => c.callee === callee);
    assert.ok(site, `the census found a call to ${callee}`);
    assert.equal(site.cls, want, `census call site to ${callee}`);
  }
});
