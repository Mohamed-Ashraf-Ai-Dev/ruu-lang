import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { scan } from '../tools/js_const_assign.mjs';

// The js backend's worst defect of this release was not a throw: the emitter created a `const`
// and a later line assigned it, so a program that typechecked and built died at run with the
// host's own "Assignment to constant variable." and no file, line or Ruu framing. That is one
// instance of a class - an emitted operation the host rejects - so the check for it looks at the
// generated JavaScript rather than at one fixture, over a corpus rather than one program.
//
// WHAT THIS FILE ASSERTS, and what it deliberately does not: a LIVE finding (an assignment in
// straight-line code) fails it, because that runs whenever the program reaches the line. A
// LATENT finding (an assignment inside the setter closure of an R.ref, on a binding the checker
// will not let anything borrow mutably) is counted and printed but not failed on: it cannot fire
// while `&mut` is refused on a binding that is not a `var`, and a check that reds on 32
// unreachable landmines is a check somebody turns off. Measured on this tree: 20 of the first 40
// .ruu files build for js, 6,192 const bindings between them, 32 assigned later, 0 live.
const ROOT = process.cwd();

test('the scanner finds the shape it exists for, and only the shape', () => {
  // The pre-fix artifact, reduced: a const the emitter creates, assigned on a later line.
  const live = scan([
    'function $main() {',
    '  const $v_cap_acc_0 = R.clone($v_1_acc_1);',
    '  const $w1 = R.where("x", 1, 2);',
    '  $v_cap_acc_0 = R.addB($v_cap_acc_0, 1n);',
    '}',
  ].join('\n'));
  assert.equal(live.live.length, 1, 'a straight-line assignment to a const is a live finding');
  assert.equal(live.live[0].name, '$v_cap_acc_0');
  assert.equal(live.live[0].declLine, 2);
  assert.equal(live.live[0].assignLine, 4);

  // The same program with the capture declared `let` is clean: the fix, not the defect.
  const fixed = scan([
    'function $main() {',
    '  let $v_cap_acc_0 = R.clone($v_1_acc_1);',
    '  $v_cap_acc_0 = R.addB($v_cap_acc_0, 1n);',
    '}',
  ].join('\n'));
  assert.equal(fixed.findings.length, 0);

  // A setter closure that assigns a const is the same class but not reachable today: latent.
  const latent = scan([
    '  const $v_2_e_119 = R.clone($match1.vals[0]);',
    '  R.print(R.coreCall("core::error_code", [R.ref(() => $v_2_e_119, ($x) => { $v_2_e_119 = $x; })]));',
  ].join('\n'));
  assert.equal(latent.live.length, 0);
  assert.equal(latent.findings.length, 1);
  assert.equal(latent.findings[0].latent, true);

  // Comparisons and field stores are not assignments to the binding, which is what keeps this
  // from reporting every generated line that mentions a const.
  const notAssignments = scan([
    '  const $w = R.where("f", 1, 2);',
    '  if ($w === $w) { }',
    '  const $s = { a: 1 };',
    '  $s.a = 2;',
  ].join('\n'));
  assert.equal(notAssignments.findings.length, 0);
});

test('the corpus check finds no live const assignment in the generated JavaScript', { timeout: 300000 }, () => {
  const r = spawnSync(process.execPath, [join(ROOT, 'tools', 'js_const_assign.mjs'), '--limit=40', '--json'], {
    encoding: 'utf8',
    cwd: ROOT,
    timeout: 280000,
  });
  assert.ok(r.stdout, `no output from the check: ${r.stderr}`);
  const rec = JSON.parse(r.stdout);
  // A check that scanned nothing would pass this test for the wrong reason.
  assert.ok(rec.files >= 20, `only ${rec.files} files enumerated`);
  assert.ok(rec.built >= 10, `only ${rec.built} programs built for js`);
  assert.ok(rec.const_bindings >= 1000, `only ${rec.const_bindings} const bindings seen`);
  const live = rec.findings.filter((f) => !f.latent);
  assert.deepEqual(
    live.map((f) => `${f.file} ${f.name} line ${f.assignLine}`),
    [],
    'a generated program assigns a const in straight-line code: this is the capture defect one instance over',
  );
  console.log(
    `${rec.built}/${rec.files} built, ${rec.const_bindings} const bindings, ` +
      `${rec.findings.length} assigned later (${rec.findings.length - live.length} latent), ${live.length} live`,
  );
});
