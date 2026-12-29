// fmt::format - a format string in the shape java.lang.String.format and Kotlin's String.format take.
//
// The syntax is printf's (%s, %04d, %.2f, %%), not MessageFormat's ({0}, {1:04d}): a '{' inside a Ruu
// string literal starts an interpolation hole, so "{1:04d}" is a compile error in the caller's own
// source ("unexpected ':' in this interpolation"). A '%' is just a character, so the familiar printf
// verbs are the familiar syntax that can actually be written here.
//
// Every case pins the exact string, on both backends, because the formatter is pure Ruu: one
// implementation, so the same template and the same arguments cannot print differently per backend.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
// Inside the repo: `import fmt;` resolves against compiler/stdruu, which is only on the module path
// for a program that lives in the tree.
const dir = mkdtempSync(join(root, 'tests', '.fmt-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const CASES = [
  ['text, zero-padded int, fixed float, percent escape, int',
   '"%s: %04d at %.2f (100%%) %d"', ['fmt::text("widgets")', 'fmt::int(7)', 'fmt::num(3.14159)', 'fmt::int(42)'],
   'widgets: 0007 at 3.14 (100%) 42'],
  ['left justified', '"%-6s|"', ['fmt::text("ab")'], 'ab    |'],
  ['string precision truncates', '"%.3s"', ['fmt::text("abcdef")'], 'abc'],
  ['float with no precision means six places', '"%f"', ['fmt::num(2.5)'], '2.500000'],
  ['a fraction that pads', '"%.3f"', ['fmt::num(3.05)'], '3.050'],
  ['a carry out of the fraction', '"%.2f"', ['fmt::num(1.999)'], '2.00'],
  ['negative keeps one sign', '"%.1f"', ['fmt::num(0.0 - 2.25)'], '-2.3'],
  ['an int through %f', '"%.1f"', ['fmt::int(3)'], '3.0'],
];

const build = (cases, tag) => cases.map(([, tmpl, args], i) => {
  const pushes = args.map((a) => `  a${i}.push(${a});`).join('\n');
  return `  var a${i}: Vec<fmt::Arg> = Vec::new();\n${pushes}\n  match fmt::format(${tmpl}, a${i}) { Ok(s) => { print("${tag} " + s) } Err(e) => { print("${tag} " + e.code) } }`;
}).join('\n');
const src = `import fmt;
fn main() {
${build(CASES, 'OK')}
}
`;

for (const backend of ['js', 'llvm']) {
  test(`fmt::format pins its exact output on ${backend}`, (t) => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const f = join(dir, 'prog.ruu');
    writeFileSync(f, src);
    const out = join(dir, `fmt-${backend}`);
    const b = spawnSync(process.execPath, [ruu, 'build', f, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(b.status, 0, b.stderr);
    const cmd = backend === 'js' ? [process.execPath, [join(out, 'program.mjs')]] : [join(out, 'program'), []];
    const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 120000, cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    const got = r.stdout.trim().split('\n');
    assert.equal(got.length, CASES.length, r.stdout);
    CASES.forEach(([why, tmpl, args, want], i) => {
      assert.equal(got[i], `OK ${want}`, `${why} (${tmpl}): ${got[i]}`);
    });
  });
}

test('a template the arguments cannot satisfy returns Err, it does not die', (t) => {
  if (!process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
  const cases = [
    ['%d with text', '"%d"', ['fmt::text("x")'], 'fmt::bad_arg'],
    ['fewer arguments than verbs', '"%s %s"', ['fmt::text("a")'], 'fmt::missing_arg'],
    ['unknown conversion', '"%q"', ['fmt::int(1)'], 'fmt::bad_spec'],
    ['a trailing percent', '"%s %"', ['fmt::text("a")'], 'fmt::bad_template'],
    ['precision above nine places', '"%.12f"', ['fmt::num(1.5)'], 'fmt::bad_spec'],
  ];
  const s = `import fmt;
fn main() {
${build(cases, 'ERR')}
}
`;
  const f = join(dir, 'err.ruu');
  writeFileSync(f, s);
  const out = join(dir, 'err');
  const b = spawnSync(process.execPath, [ruu, 'build', f, '--backend=llvm', `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.status, 0, `the program must not die: ${r.stderr}`);
  const got = r.stdout.trim().split('\n');
  cases.forEach(([why, , , code], i) => assert.equal(got[i], `ERR ${code}`, `${why}: ${got[i]}`));
});
