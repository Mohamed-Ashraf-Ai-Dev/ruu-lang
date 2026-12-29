// THE RULE THIS FILE ENFORCES, and the reason it exists at all:
//
//   PROGRAM  a line in the program asked for the thing, so the message points at it. That is
//            UnsupportedByBackend with a node, and the reader gets line:col.
//   MACHINE  the thing is a flag, an environment or a toolchain. There is no line to point at, and
//            printing one would be inventing a position. That is BackendEnvironmentRefusal, which
//            carries no position BY CONSTRUCTION.
//
// Before this existed the two printed the same way - "llvm cannot compile this node: zig cc
// toolchain not found" beside "llvm cannot compile this node: no struct named X" - and they call for
// opposite actions: fix your environment, or fix your code.
//
// The counts are read from the source rather than written down here, so a refusal added later has to
// declare which class it is in or this file reds. A count typed into a test is a fact about the day
// it was typed; a count derived from the tree is a property.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BackendEnvironmentRefusal } from '../compiler/backend/errors.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const BACKENDS = ['llvm', 'wasm'];

function census() {
  const program = [], machine = [];
  for (const backend of BACKENDS) {
    const file = `${root}compiler/backend/${backend}.js`;
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      // A program refusal with no node: the defect this file exists to make impossible.
      if (new RegExp(`new UnsupportedByBackend\\('${backend}',\\s*null`).test(line)) {
        program.push({ backend, line: i + 1, text: line.trim().slice(0, 90) });
      }
      if (new RegExp(`new BackendEnvironmentRefusal\\('${backend}'`).test(line)) {
        machine.push({ backend, line: i + 1, text: line.trim().slice(0, 90) });
      }
    });
  }
  return { program, machine };
}

// The state the row is finished in: every program-class refusal has a node, so the only refusal that
// passes a null is one that has declared itself a machine refusal. While this is red the list below
// names every site that still prints no position, which is the work remaining rather than a number.
test('no program refusal is constructed without a node', () => {
  const { program } = census();
  assert.deepEqual(
    program.map((s) => `${s.backend}.js:${s.line}  ${s.text}`), [],
    `${program.length} backend refusal(s) still pass a null node and print no position:`,
  );
});

// The other half of the rule: a machine refusal exists, it says so, and it cannot carry a position
// even if a caller hands it a node-shaped thing.
test('a machine refusal carries no position by construction', () => {
  const { machine } = census();
  assert.ok(machine.length > 0, 'no machine refusal exists at all: the class is not being used');
  const e = new BackendEnvironmentRefusal('llvm', 'zig cc toolchain not found on this machine');
  assert.equal(e.line, null, 'a machine refusal carries a line: the class is not distinguishable from a program refusal');
  assert.equal(e.col, null, 'a machine refusal carries a column');
  assert.match(e.message, /cannot build here/, 'the sentence does not say the build environment is the problem');
  assert.ok(e instanceof Error);
});

// The machine half is pinned because it must not shrink: every one of those refusals is about a flag,
// an environment or a toolchain, and one of them disappearing means a case that used to be reported
// now crashes or passes silently. The PROGRAM count is deliberately not pinned - it is the number of
// sites still to convert, and it goes to zero as the row finishes, so test 1 above is its gate rather
// than a number here. 27 backend refusals were classified on 22 Dec: 12 program and 15 machine.
test('the machine half does not shrink', () => {
  const { machine } = census();
  assert.equal(machine.length, 15, `15 machine refusals were classified on 22 Dec; found ${machine.length}`);
});
