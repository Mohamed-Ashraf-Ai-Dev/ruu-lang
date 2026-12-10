// The third kind of termination: a build refusal that carries its error code.
//
// docs/REFERENCE.md section 4 states that the structured task extension is refused on llvm and
// wasm with a located E-BACKEND and runs on the interpreter and js. That makes it the one construct
// in the corpus where "this backend declines to build the program" is the CORRECT outcome, and
// without a kind for it the runner records the refusal in a column and no assertion looks at it.
//
// The tests below are the gate in both directions. The four backend assertions are the honest
// reading of the fixture. The compareFile assertions are the mechanism: a fixture that declares the
// refusal and gets it has no findings; one that names the wrong code, one that expects a backend to
// refuse and finds it built, and one that does not declare the refusal at all, each produce the
// finding they should - the last one pinned so the gap the kind closes stays visible.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compareFile } from '../tools/indep/run.mjs';
import { genProgram } from '../tools/indep/gen.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = join(root, 'tests/refusal/structured_task.ruu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-refusal-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const EXPECTED = { lines: ['1'], exit: 0, trap: null, termination: { kind: 'refused', code: 'E-BACKEND', backends: ['llvm', 'wasm'] } };

// The refusal is located at the `concurrent::sleep_int64` call inside the task body, and the line is
// read out of the fixture: a comment added above it moved the position once already, and a hardcoded
// line then reported "not located at the call" when the refusal was located correctly. The column is
// pinned as measured on both refusing backends.
const CALL = 'concurrent::sleep_int64(0)';
const callLines = readFileSync(source, 'utf8').split('\n');
const callLine = callLines.findIndex((l) => l.includes(CALL)) + 1;
// The column is read out of the fixture too, for the same reason the line is: the text before the
// call can change, and a copied number would then report a position mismatch when the position is
// right. The compiler locates a call at the argument list, not at the start of the callee - measured
// on both refusing backends - so the column is the offset of the `(` that opens the call.
const CALLEE = 'concurrent::sleep_int64';
const callColumn = callLine > 0 ? callLines[callLine - 1].indexOf(CALLEE) + CALLEE.length + 1 : 0;

const build = (backend) => {
  const out = join(dir, `build-${backend}`);
  const b = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'build', source,
    `--backend=${backend}`, `--out=${out}`], { cwd: root, encoding: 'utf8', timeout: 120000 });
  return { ...b, out };
};

for (const backend of ['interpreted', 'js']) {
  test(`the structured task extension runs on ${backend}`, () => {
    const r = backend === 'interpreted'
      ? spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'run', source], { cwd: root, encoding: 'utf8', timeout: 120000 })
      : (() => { const b = build(backend); assert.equal(b.status, 0, `js build: ${b.stderr}`); return spawnSync(process.execPath, [join(b.out, 'program.mjs')], { cwd: b.out, encoding: 'utf8', timeout: 120000 }); })();
    assert.equal(r.stdout, '1\n', `${backend}: the awaited task result must print`);
    assert.equal(r.status, 0, `${backend}: the program ends 0`);
  });
}

for (const backend of ['llvm', 'wasm']) {
  test(`the structured task extension is refused on ${backend} with a located E-BACKEND`, () => {
    // A build here is not a regression: the declared refusal is the current state, and the open goal
    // is to make this extension run on llvm. The message says which of the two it is, so the next
    // person reads "the declaration is stale" and not "the backend broke".
    const stale = `a build here means the declared refusal is stale - this backend now runs the extension, so remove it from the declaration and update docs/REFERENCE.md section 4 - not that the backend broke`;
    const b = build(backend);
    assert.notEqual(b.status, 0, `${backend}: the build must fail while the declaration holds; ${stale}`);
    assert.match(b.stderr, /error\[E-BACKEND\]/, `${backend}: the refusal must carry the E-BACKEND code, and a build with no refusal means the declaration is stale: ${stale}`);
    assert.ok(callLine > 0, `the fixture no longer contains ${CALL}, so this test cannot find the call the refusal is located at`);
    assert.match(b.stderr, new RegExp(`structured_task\\.ruu:${callLine}:${callColumn}`),
      `${backend}: the refusal must be located at the call on line ${callLine}, column ${callColumn}`);
    assert.equal(existsSync(join(b.out, 'program')), false, `${backend}: a refused build must not leave a program`);
    assert.equal(existsSync(join(b.out, 'program.mjs')), false, `${backend}: a refused build must not leave a harness`);
  });
}

test('compareFile: the declared refusal produces no findings', () => {
  const res = compareFile(source, { root: dir, backends: ['llvm', 'wasm'], timeout: 60000, slow: 120000 }, EXPECTED, []);
  assert.deepEqual(res.findings, [], 'a refusal the fixture declares and gets is not a finding; a model-refusal finding here means a backend built a program the declaration says it refuses, so the declaration is stale rather than the backend broken');
  assert.deepEqual(Object.keys(res.refused).sort(), ['llvm', 'wasm'], 'both backends are recorded as refusing');
});

test('compareFile: a refusal carrying the wrong code is a finding', () => {
  const expected = { ...EXPECTED, termination: { ...EXPECTED.termination, code: 'E-NOT-THE-CODE' } };
  const res = compareFile(source, { root: dir, backends: ['llvm', 'wasm'], timeout: 60000, slow: 120000 }, expected, []);
  assert.equal(res.findings.length, 2, `one finding per backend, got ${JSON.stringify(res.findings)}`);
  for (const f of res.findings) assert.equal(f.cls, 'model-refusal', `wrong class: ${f.cls}`);
});

test('compareFile: a backend declared to refuse that builds anyway is a finding', () => {
  const expected = { ...EXPECTED, termination: { ...EXPECTED.termination, backends: ['js'] } };
  const res = compareFile(source, { root: dir, backends: ['js'], timeout: 60000, slow: 120000 }, expected, []);
  const refusal = res.findings.filter((f) => f.cls === 'model-refusal');
  assert.equal(refusal.length, 1, `js built a program it was declared to refuse: ${JSON.stringify(res.findings)}`);
});

test('compareFile: an undeclared refusal is still only a column, which is the gap this kind closes', () => {
  const expected = { lines: ['1'], exit: 0, trap: null, termination: { kind: 'clean' } };
  const res = compareFile(source, { root: dir, backends: ['llvm', 'wasm'], timeout: 60000, slow: 120000 }, expected, []);
  assert.deepEqual(res.findings, [], 'nothing asserts an undeclared refusal');
  assert.deepEqual(Object.keys(res.refused).sort(), ['llvm', 'wasm'], 'and the refusal is only recorded');
});

// The generator declares the refusal too, so the corpus's four refusing units stop being a column
// nobody asserts. This uses the unit itself rather than a hand-written program: if the unit stops
// refusing on llvm or wasm, the declaration is what has to change, and a narrowed declaration here
// stands in for that.
test('a generated program containing a refusing unit declares the refusal, and a narrowed declaration is a finding', () => {
  const p = genProgram(900, { only: 'traitprim' });
  assert.deepEqual(p.expected.termination, { kind: 'refused', code: 'E-BACKEND', backends: ['llvm', 'wasm'] },
    'the generated program must declare the refusal the unit measured');
  const file = join(dir, 'gen-traitprim.ruu');
  writeFileSync(file, p.source);
  const opts = { root: dir, backends: ['llvm', 'wasm'], timeout: 60000, slow: 120000 };
  assert.deepEqual(compareFile(file, opts, p.expected, []).findings, [],
    'a generated program that declares its refusal and gets it has no findings');
  const narrowed = { ...p.expected, termination: { ...p.expected.termination, backends: ['llvm'] } };
  const findings = compareFile(file, opts, narrowed, []).findings;
  assert.equal(findings.length, 1, `one backend refuses without being declared: ${JSON.stringify(findings)}`);
  assert.equal(findings[0].cls, 'model-refusal');
  assert.equal(findings[0].target, 'wasm');
});
