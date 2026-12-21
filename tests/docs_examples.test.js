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

// Every fence says what it is, because a fence with no language cannot be told apart from a
// fragment, a signature sketch or a file tree, and a doc that shows code which does not compile is
// worse than no doc: someone will copy it. The labels that mean something here:
//
//   ruu            a program the compiler must accept; with fn main it is also run, and a text
//                  fence directly after it is the output the page claims
//   ruu check      a complete program that compiles but is not run here (it needs a device, or it
//                  never returns)
//   ruu-fail       a program the page shows BECAUSE the language refuses it, at compile time or at
//                  run time: it must fail, and the text fence under it is the diagnostic it prints
//   ruu fragment   an excerpt shown for shape, not a program on its own
//
// Anything else (text, sh, json, console, ebnf) is prose or output and is not compiled.
const FENCE = /^```([^\n`]*)\n([\s\S]*?)^```[ \t]*$/gm;

function fences(md) {
  const out = [];
  let m;
  while ((m = FENCE.exec(md))) out.push({ lang: m[1].trim(), src: m[2] });
  return out;
}

const cases = [];
const unlabelled = [];
for (const doc of docs) {
  const all = fences(readFileSync(join(process.cwd(), doc), 'utf8'));
  all.forEach((f, i) => {
    if (!f.lang) { unlabelled.push(`${doc} fence ${i + 1}`); return; }
    const m = /^ruu(?: (check|fragment)|-fail)?$/.exec(f.lang);
    if (!m || m[1] === 'fragment') return;
    const next = all[i + 1];
    const under = next?.lang === 'text' ? next.src : null;
    if (m[1] === 'check') cases.push({ doc, i, src: f.src, mode: 'check', claim: null });
    else if (f.lang === 'ruu-fail') cases.push({ doc, i, src: f.src, mode: 'refuse', claim: under?.trim() ?? null });
    else cases.push({ doc, i, src: f.src, mode: 'run', claim: under });
  });
}

test('every fence in every page says what it is', () => {
  assert.deepEqual(unlabelled, [], `fences with no language, which the test cannot check: ${unlabelled.join(', ')}`);
});

// A program that has loaded a face and still draws with the bitmap is the defect that made the first
// real app look like a terminal: the face is there, the text goes past it, and nothing says so. The
// bitmap is legal for a program with no face loaded - that is what every program did before the
// real-face path existed - so this fires only when both appear in the same fence. Fences marked
// ruu-fail are left out: those are printed because the language refuses them.
const FACE_LOAD = /\bfont::(?:from_bytes|from_bytes_pair|from_asset|from_asset_pair|load)\s*\(|\bgfxtext::load\s*\(/;
const BITMAP_DRAW = /\bgfx::draw_text(?:_bitmap)?\s*\(/;

// Comments and string literals are blanked first. A page may name the bitmap call in a comment
// telling the reader not to use it - the guide does - and that sentence is not a call.
function stripCommentsAndStrings(src) {
  return src
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ');
}

test('a program that loads a face does not fall back to the bitmap font', () => {
  const bad = [];
  for (const c of cases) {
    if (c.mode === 'refuse') continue;
    const code = stripCommentsAndStrings(c.src);
    if (FACE_LOAD.test(code) && BITMAP_DRAW.test(code)) bad.push(`${c.doc} fence ${c.i + 1}`);
  }
  assert.deepEqual(bad, [], `these programs load a face and still draw with the 5x7 bitmap font, so the face never reaches the screen - call font::draw, or lay the runs out with kittext and draw them with kitfont::draw_runs: ${bad.join(', ')}`);
});

test('no fence line sits inside a fence body', () => {
  const nested = [];
  for (const doc of docs) {
    fences(readFileSync(join(process.cwd(), doc), 'utf8')).forEach((f, i) => {
      if (/^```/m.test(f.src)) nested.push(`${doc} fence ${i + 1}`);
    });
  }
  assert.deepEqual(nested, [], `a fence that swallowed the fence under it: ${nested.join(', ')}`);
});

test('no program hides under a label that is not a program', () => {
  const hidden = [];
  for (const doc of docs) {
    const all = fences(readFileSync(join(process.cwd(), doc), 'utf8'));
    all.forEach((f, i) => {
      // A `console` fence is a session transcript and may show a program's text; the labels that
      // claim to be prose or output may not.
      if (!['text', 'json', 'ebnf'].includes(f.lang)) return;
      if (/fn\s+main\s*\(/.test(f.src)) hidden.push(`${doc} fence ${i + 1} (${f.lang})`);
    });
  }
  assert.deepEqual(hidden, [], `a Ruu program labelled as something else: ${hidden.join(', ')}`);
});

test('the documentation has programs in it', () => {
  assert.ok(cases.length > 0, 'no ruu blocks found in any doc');
});

// The diagnostic a page claims for a refused program, and the one it really prints. The pages
// leave the file path off, because it depends on where the file lives, so the path comes off here
// too; everything after it has to match exactly.
const claimedDiag = (s) => String(s ?? '').trim();
const realDiag = (s) => String(s ?? '').replace(/^\S*\.ruu:/, '').trim();

for (const { doc, i, src, mode, claim } of cases) {
  const label = `${doc} block ${i + 1}`;
  const hasMain = /fn\s+main\s*\(/.test(src);
  const title = mode === 'refuse'
    ? `${label} is refused, and prints the diagnostic the page shows`
    : `${label} is a program the compiler accepts`;
  test(title, () => {
    const file = join(dir, `${doc.replace(/[\\/.]/g, '_')}_${i}.ruu`);
    writeFileSync(file, src);
    // A program with a main is run, so a refusal that only happens at run time is caught too.
    const argv = mode === 'check' || !hasMain ? ['check'] : ['run', '--cap=args,env'];
    const r = spawnSync(process.execPath, [join(process.cwd(), 'bin', 'ruu.js'), ...argv, ...MODULE_ROOTS, file], { encoding: 'utf8' });
    if (mode === 'refuse') {
      assert.notEqual(r.status, 0, `${label} is marked ruu-fail but the program succeeds`);
      if (claim !== null) {
        assert.equal(realDiag(r.stderr), claimedDiag(claim), `${label} prints the diagnostic the page shows`);
      } else {
        assert.match(realDiag(r.stderr), /error\[E\d+\]|runtime error \[/, `${label} must say what is wrong: ${r.stderr}`);
      }
      return;
    }
    assert.equal(r.status, 0, `${label} must compile: ${r.stderr}`);
    if (mode === 'run' && hasMain && claim !== null) {
      assert.equal(r.stdout.replace(/\n$/, ''), claim.replace(/\n$/, ''), `${label} prints what the page shows`);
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
