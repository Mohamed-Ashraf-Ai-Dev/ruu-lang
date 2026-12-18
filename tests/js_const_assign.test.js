import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { writeFileSync } from 'node:fs';
import { scan } from '../tools/js_const_assign.mjs';
import { demoteAssignedConsts } from '../compiler/backend/js.js';

// The js backend's worst defect of this release was not a throw: the emitter created a `const`
// and a later line assigned it, so a program that typechecked and built died at run with the
// host's own "Assignment to constant variable." and no file, line or Ruu framing. That is one
// instance of a class - an emitted operation the host rejects - so the check for it looks at the
// generated JavaScript rather than at one fixture, over a corpus rather than one program.
//
// WHAT THIS FILE ASSERTS: ZERO findings, live or latent. The first run of the check found 32 -
// all of them the same shape, a match binding declared `const` and a later borrow emitting a
// setter closure that assigns it - and 32 of 32 in one emitter path is not thirty-two problems,
// it is one line in the wrong tense. The emitter now demotes such a declaration to `let`
// (demoteAssignedConsts in compiler/backend/js.js), so the target for this corpus is zero and the
// assertion is the fix rather than a watched number. The LATENT class stays in the tool for a
// corpus this repository does not control.
//
// Measured before the emitter change on this tree: 20 of the first 40 .ruu files build for js,
// 6,192 const bindings between them, 32 assigned later, 0 live. After it: 6,160 const bindings,
// 0 assigned, which is the 32 demoted and nothing else moved.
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

test('the corpus check finds no const assignment in the generated JavaScript', { timeout: 300000 }, () => {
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
  assert.deepEqual(
    rec.findings.map((f) => `${f.latent ? 'latent' : 'LIVE'} ${f.file} ${f.name} line ${f.assignLine}`),
    [],
    'a generated program declares a const and assigns it later: that is the capture defect one instance over',
  );
  console.log(
    `${rec.built}/${rec.files} built, ${rec.const_bindings} const bindings, ` +
      `${rec.findings.length} assigned later (target: zero)`,
  );
});

// THE PASS READS FINISHED TEXT, SO IT MUST NOT READ A PROGRAM'S STRINGS AS CODE. A Ruu program can
// print a string that contains a declaration - `print("const $v_2_e_119 = 5")` - and the emitter's
// generated names are deterministic, so the two can meet. This is the unit proof that the masking
// works, and the test below is the same claim end to end through a real build and run.
test('the demotion never rewrites a string that looks like a declaration', () => {
  const code = [
    'const $v_2_e_119 = R.clone($m.vals[0]);',
    'R.print("const $v_2_e_119 = 5");',
    'R.print(\'const $v_2_e_119 = 6\');',
    '$v_2_e_119 = R.addB($v_2_e_119, 1n);',
  ].join('\n');
  const out = demoteAssignedConsts(code).split('\n');
  assert.equal(out[0], 'let $v_2_e_119 = R.clone($m.vals[0]);', 'the declaration is demoted');
  assert.equal(out[1], 'R.print("const $v_2_e_119 = 5");', 'the double-quoted string is untouched');
  assert.equal(out[2], "R.print('const $v_2_e_119 = 6');", 'the single-quoted string is untouched');
  // THE CASE THE MASKING ACTUALLY PREVENTS, and it is not the one that looks obvious: the
  // declaration pattern is anchored at the start of a line and generated lines begin with a call,
  // so a printed string can never be mistaken for a declaration. What an unmasked scan does see is
  // an ASSIGNMENT inside a string - `$v_a = 5` in program output - and that would demote a const
  // that nothing assigns. Harmless to the program, and still wrong: the pass would be editing
  // based on text the program prints. Asserted directly, because no output test can see it.
  const inString = demoteAssignedConsts([
    'const $v_a = R.clone($x);',
    'R.print("$v_a = 5");',
  ].join('\n')).split('\n');
  assert.equal(inString[0], 'const $v_a = R.clone($x);', 'a name that only appears inside a string is not an assignment');
  assert.equal(inString[1], 'R.print("$v_a = 5");');

  // A comment is not code either.
  const commented = demoteAssignedConsts(['// const $v = 1;', 'const $v = 2;', '$v = 3;'].join('\n')).split('\n');
  assert.equal(commented[0], '// const $v = 1;');
  assert.equal(commented[1], 'let $v = 2;');
});

test('a program that prints a string containing a declaration still prints it', { timeout: 120000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-const-print-'));
  const file = join(dir, 'print_decl.ruu');
  writeFileSync(file, `fn main() {
  print("const $v_2_e_119 = 5");
  match string::parse_int("7") {
    Ok(v) => { print(to_string(v)); }
    Err(e) => { print("err"); }
  }
}
`);
  try {
    const interp = spawnSync(process.execPath, [join(ROOT, 'bin', 'ruu.js'), 'run', file], { encoding: 'utf8' });
    assert.equal(interp.status, 0, interp.stderr);
    const out = join(dir, 'js');
    const b = spawnSync(process.execPath, [join(ROOT, 'bin', 'ruu.js'), 'build', '--backend=js', `--out=${out}`, file], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stderr);
    const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
    assert.equal(js.status, 0, js.stderr);
    assert.equal(js.stdout, interp.stdout, 'the js backend printed something different from the interpreter');
    assert.match(js.stdout, /^const \$v_2_e_119 = 5$/m, 'the string the program prints is unchanged');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
