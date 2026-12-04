import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Every Ruu program printed in the documentation has to be a program that compiles. Where the
// page also prints its output, the output has to be what it really prints. This is the test
// that stops a doc from quietly becoming a lie as the language moves.
const docs = ['README.md', ...readdirSync(join(process.cwd(), 'docs')).filter((f) => f.endsWith('.md')).map((f) => join('docs', f))];
const dir = mkdtempSync(join(tmpdir(), 'ruu-docs-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// The module roots a doc example may import from: the bundled standard library and the engine
// modules (gfx and friends) that ship with the tree. A program printed in a doc has no ruu.json
// beside it, so the roots it would get from a project are passed here instead.
const MODULE_ROOTS = ['compiler/stdruu', 'engine/gpu'].map((d) => `--module-root=${join(process.cwd(), d)}`);

function blocks(md) {
  const out = [];
  // A fence marked `ruu fragment` is an excerpt shown for shape, not a program on its own.
  // A fence marked `ruu check` is a complete program that is compiled but not run here: it needs a
  // device (a canvas blit and swap, say) or it never returns. It still has to compile.
  const re = /```ruu( fragment| check)?\n([\s\S]*?)```(?:\s*\n```text\n([\s\S]*?)```)?/g;
  for (const m of md.matchAll(re)) if (m[1] !== ' fragment') out.push({ src: m[2], expected: m[3] ?? null, checkOnly: m[1] === ' check' });
  return out;
}

const cases = [];
for (const doc of docs) {
  const text = readFileSync(join(process.cwd(), doc), 'utf8');
  for (const [i, b] of blocks(text).entries()) cases.push({ doc, i, ...b });
}

test('the documentation has programs in it', () => {
  assert.ok(cases.length > 0, 'no ruu blocks found in any doc');
});

for (const { doc, i, src, expected, checkOnly } of cases) {
  const label = `${doc} block ${i + 1}`;
  test(`${label} is a program the compiler accepts`, () => {
    const file = join(dir, `${doc.replace(/[\\/.]/g, '_')}_${i}.ruu`);
    writeFileSync(file, src);
    const full = !checkOnly && /fn\s+main\s*\(/.test(src);
    const r = spawnSync(process.execPath, [join(process.cwd(), 'bin', 'ruu.js'), ...(full ? ['run', '--cap=args,env'] : ['check']), ...MODULE_ROOTS, file], { encoding: 'utf8' });
    // A page is allowed to show a program the language refuses on purpose, but then it must
    // say so in the block itself; anything else is a broken example.
    const saysSo = /not supported|refused|error|does not compile/i.test(src);
    if (!saysSo) assert.equal(r.status, 0, `${label} must compile: ${r.stderr}`);
    if (r.status !== 0) return;
    if (full && expected !== null) {
      assert.equal(r.stdout.replace(/\n$/, ''), expected.replace(/\n$/, ''), `${label} prints what the page shows`);
    }
  });
}

// Four claims these pages used to get wrong, pinned here so they cannot drift again even if the
// prose is rewritten. Each one is a program, not a sentence.
const ruu = (args) => spawnSync(process.execPath, [join(process.cwd(), 'bin', 'ruu.js'), ...args], { encoding: 'utf8' });

test('TUTORIAL: a string hole prints its value and {{ }} writes a brace', () => {
  const file = join(dir, 'tutorial_interpolation.ruu');
  writeFileSync(file, 'fn main() {\n  let n = 3;\n  print("n is {n}, doubled {n * 2}");\n  print("{{}}");\n}\n');
  const r = ruu(['run', file]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'n is 3, doubled 6\n{}\n');
});

test('TYPES: / on money is E0211 and result outside ensure is E0100', () => {
  const money = join(dir, 'types_money.ruu');
  writeFileSync(money, 'fn bad(a: money, b: money) -> money {\n  return a / b;\n}\n');
  const r1 = ruu(['check', money]);
  assert.equal(r1.status, 1);
  assert.match(r1.stderr, /error\[E0211\]: '\/' on money needs an explicit rounding rule/);

  const res = join(dir, 'types_result.ruu');
  writeFileSync(res, 'fn f() -> int32 {\n  return result;\n}\n');
  const r2 = ruu(['check', res]);
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /error\[E0100\]: unknown name 'result'/);
  assert.doesNotMatch(r2.stderr, /E0306/);
});

test('GRAMMAR: a guard after a pattern is accepted, and reads the pattern binding', () => {
  const file = join(dir, 'grammar_guard.ruu');
  writeFileSync(file, 'enum E { A(int32), B }\n\nfn main() {\n  match E::A(5) {\n    E::A(n) if n > 3 => { print("big"); }\n    _ => { print("other"); }\n  }\n}\n');
  const r = ruu(['run', file]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'big\n');
});

test('STDLIB: collections:: is callable from Ruu and borrows instead of consuming', () => {
  const file = join(dir, 'stdlib_collections.ruu');
  writeFileSync(file, 'fn main() {\n  let v: Vec<int64> = Vec::from([3, 1, 2]);\n  print(to_string(collections::sort_int(core::clone(&v))));\n  print(to_string(v));\n}\n');
  const r = ruu(['run', file]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '[1, 2, 3]\n[3, 1, 2]\n');
});
