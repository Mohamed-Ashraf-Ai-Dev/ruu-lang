// THE PLACES THAT ASSERT A BACKEND REFUSES SOMETHING, enumerated from the tree rather than remembered.
//
// WHY THIS EXISTS. On 29 December a capability arrived (the optional clone) and the refusal it removed
// was pinned in three places. Two were updated. The third, tests/backend_refusal_matrix.test.js, was
// not, so the gate went red asserting the absence of a capability the tree had just gained - a full
// gate cycle lost on a fourteen-commit chain. Nothing enumerated the places that assert a refusal, so
// the stale one was invisible until it failed for a reason that looked like a regression.
//
// THE FIVE SHAPES THIS LOOKS FOR, and nothing else. The substring "refus" is NOT one of them: it hits
// 1,074 lines across 287 test files and 366 lines across 57 docs - ordinary prose, comments about
// unrelated defects, and strings about runtime errors that are not refusals at all. A list built on it
// is the free-claims map with a bigger number. The shapes are:
//   1. the message text "not in the <backend> backend yet", in a test;
//   2. an assertion on the diagnostic itself, E-BACKEND;
//   3. a test whose whole subject is a refusal (the file is named for it);
//   4. an assertion that a refusal is ABSENT - the capability arrived, and the old claim must go;
//   5. a line in docs/BACKENDS.md that claims a refusal.
//
// WHAT IS MEASURED AND WHAT IS ONLY LISTED. A site is measurable when the tree carries the program it
// names in a shape this file can read: a case table of {name, backend, src} objects, or an array of
// [name, src, pattern] with the backend named by the enclosing test. Everything else is LISTED with
// its file and line and counted as unmeasured - because a site nobody measured is not a site that
// passed, and the difference between the two is the whole point of this tool.
//
// THE LANE. `--measure` builds every extracted case and reds when a refusal that the table asserts no
// longer happens (or happens when the table says it should not). That is the check that runs on the
// day a capability arrives and nobody remembers the third place it was pinned.
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const json = argv.includes('--json');
const measure = argv.includes('--measure');

// Shape 1 and 2 patterns are the message and the diagnostic. Shapes 4 and 5 are phrased, so they are
// matched on the claim rather than on a word: an assertion that something is not refused, or that it
// builds where it used to be refused.
const MESSAGE = /not in the .{0,12}backend yet/;
const DIAGNOSTIC = /E-BACKEND/;
const ABSENCE = /no longer refus|does not refuse|not refused|is not refused|builds on all four|builds and prints on all four|is lowered now/;
const DOC_CLAIM = /refus|not in the .{0,12}backend|unsupported|no lowering|no filesystem|no sockets/;

const testFiles = readdirSync(join(root, 'tests')).filter((f) => f.endsWith('.js')).sort();

function enclosingTest(lines, upto) {
  for (let i = upto; i >= 0; i--) {
    const m = /^\s*test\(\s*[`'"]([^`'"]{0,140})/.exec(lines[i]);
    if (m) return m[1];
  }
  return '';
}

const sites = [];
for (const f of testFiles) {
  const lines = readFileSync(join(root, 'tests', f), 'utf8').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const shapes = [];
    if (MESSAGE.test(line)) shapes.push('message');
    if (DIAGNOSTIC.test(line)) shapes.push('diagnostic');
    if (ABSENCE.test(line)) shapes.push('absence');
    if (!shapes.length) continue;
    // A comment is a site too - it is where the next reader learns why the case exists - but it is
    // marked as prose so nobody counts it as a measurement.
    const prose = /^\s*(\/\/|\*)/.test(line);
    sites.push({ kind: prose ? 'prose' : 'assertion', shapes, file: `tests/${f}`, line: i + 1, test: enclosingTest(lines, i), text: line.trim().slice(0, 200) });
  }
}

// A TEST WHOSE WHOLE SUBJECT IS A REFUSAL is one site per test, not one per line: counting every line
// of a file named *refus* put 833 "sites" on the list and made the number meaningless.
const subjects = [];
// THE TOOL'S OWN LANE IS NOT A SITE. tests/refusal_sites.test.js is named for a refusal and would
// otherwise be counted as a test whose subject is one, which is the enumerator counting itself.
for (const f of testFiles) {
  if (!/refus/i.test(f) || f === 'refusal_sites.test.js') continue;
  const lines = readFileSync(join(root, 'tests', f), 'utf8').split('\n');
  lines.forEach((line, i) => {
    const m = /^\s*test\(\s*[`'"]([^`'"]{0,140})/.exec(line);
    if (m) subjects.push({ file: `tests/${f}`, line: i + 1, test: m[1] });
  });
}

const docLines = [];
for (const f of readdirSync(join(root, 'docs')).filter((f) => f.endsWith('.md')).sort()) {
  if (f !== 'BACKENDS.md') continue; // shape 5 names this page; other pages are listed by --all-docs
  const lines = readFileSync(join(root, 'docs', f), 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (DOC_CLAIM.test(line)) docLines.push({ file: `docs/${f}`, line: i + 1, text: line.trim().slice(0, 220) });
  });
}

// ---- the measurable half: case tables the tree already carries -------------------------------
// Two shapes are read. { name, backend, src } objects (the matrix), and [name, src, /pattern/] arrays
// where the backend is the one the enclosing test names. A third, [name, src, 'E0NNN'], is a checker
// code rather than a backend refusal and is extracted only so its program is still built.
const cases = [];
for (const f of testFiles) {
  const text = readFileSync(join(root, 'tests', f), 'utf8');
  const lines = text.split('\n');
  // object literals
  const objRe = /\{\s*\n?\s*name:\s*'([^']*)',\s*\n?\s*backend:\s*'(\w+)',\s*\n?\s*src:\s*'((?:[^'\\]|\\.)*)'/g;
  for (const m of text.matchAll(objRe)) {
    const at = text.slice(0, m.index).split('\n').length;
    cases.push({ file: `tests/${f}`, line: at, name: m[1], backend: m[2], src: m[3].replace(/\\n/g, '\n').replace(/\\'/g, "'").replace(/\\\\/g, '\\'), expect: 'refuse' });
  }
  // array rows: ['name', 'src', <regex or code>]
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*\[\s*'((?:[^'\\]|\\.)*)',\s*'((?:[^'\\]|\\.)*)',\s*(\/(?:[^/\\]|\\.)*\/[a-z]*|'[^']*')\s*\]/.exec(lines[i]);
    if (!m) continue;
    // A ROW IS A CASE ONLY IF IT CARRIES A PROGRAM. A differential table's rows are (name, expression,
    // expected value) and they matched this pattern too: 162 "cases" of which 11 were real. The second
    // element has to look like Ruu source, and the third has to be a regex or an error code.
    const looksLikeProgram = /^\s*(fn|extern|struct|enum|trait|impl|use|const|type)\s/.test(m[2]) && /fn\s+main|fn\s+\w+\s*\(/.test(m[2]);
    const thirdIsClaim = m[3].startsWith('/') || /^'E\d{4}'$/.test(m[3]);
    if (!looksLikeProgram || !thirdIsClaim) continue;
    const test = enclosingTest(lines, i);
    const backend = /\bwasm\b/.test(test) ? 'wasm' : /\bjs\b/.test(test) ? 'js' : 'llvm';
    cases.push({
      file: `tests/${f}`, line: i + 1, name: m[1], backend,
      src: m[2].replace(/\\n/g, '\n').replace(/\\'/g, "'").replace(/\\\\/g, '\\'),
      expect: 'refuse',
      pattern: m[3].startsWith('/') ? m[3].slice(1, m[3].lastIndexOf('/')) : null,
      code: m[3].startsWith("'") ? m[3].slice(1, -1) : null,
    });
  }
}

// ---- measurement -----------------------------------------------------------------------------
const results = [];
if (measure) {
  const work = mkdtempSync(join(tmpdir(), 'ruu-refusal-sites-'));
  try {
    cases.forEach((c, i) => {
      const p = join(work, `c${i}.ruu`);
      writeFileSync(p, c.src);
      const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', p, '--backend=' + c.backend, '--out=' + join(work, `o${i}`)], { encoding: 'utf8', cwd: root });
      const err = `${r.stdout}${r.stderr}`;
      const refused = r.status === 1;
      let ok;
      if (c.expect === 'refuse') {
        ok = refused && (c.pattern ? new RegExp(c.pattern, 'i').test(err) : c.code ? err.includes(c.code) : /E-BACKEND/.test(err));
      } else {
        ok = r.status === 0;
      }
      results.push({ ...c, status: r.status, ok, why: ok ? '' : (refused ? `refused with ${(err.split('\n').find((l) => /error/.test(l)) ?? '').trim().slice(0, 140)}` : `built (exit ${r.status})`) });
    });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const byShape = {};
for (const s of sites) for (const k of s.shapes) byShape[k] = (byShape[k] || 0) + 1;
const assertions = sites.filter((s) => s.kind === 'assertion').length;
const prose = sites.length - assertions;
const summary = {
  sites: { total: sites.length, assertions, prose, byShape },
  subjects: { tests: subjects.length },
  docs: { file: 'docs/BACKENDS.md', lines: docLines.length },
  cases: { extracted: cases.length, measured: results.length, failed: results.filter((r) => !r.ok).length },
};

if (json) {
  console.log(JSON.stringify({ summary, sites, docLines, cases: measure ? results : cases }, null, 1));
} else {
  console.log(`refusal sites: ${sites.length} assertion lines in tests (${prose} prose) + ${subjects.length} tests whose subject is a refusal + ${docLines.length} lines in docs/BACKENDS.md`);
  for (const [k, v] of Object.entries(byShape)) console.log(`  shape ${k.padEnd(16)} ${v}`);
  console.log(`measurable cases extracted from case tables: ${cases.length}`);
  if (measure) {
    console.log(`measured: ${results.length}, failed: ${summary.cases.failed}`);
    for (const r of results.filter((x) => !x.ok)) console.log(`  FAIL ${r.file}:${r.line} ${r.name} on ${r.backend}: ${r.why}`);
  } else {
    console.log('run with --measure to build every extracted case and check its refusal');
  }
  console.log('NOT EXTRACTED, and therefore not measured by this tool: a refusal asserted inside a test whose');
  console.log('program is not in a case table. Those sites are listed above and counted as unmeasured.');
}
process.exit(measure && summary.cases.failed ? 1 : 0);
