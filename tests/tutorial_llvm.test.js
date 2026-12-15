// The tutorial promises something specific: every program it prints runs on the interpreter and,
// built with the llvm backend, prints the same bytes and exits with the same status. This is that
// promise as a test. It compiles each program in docs/TUTORIAL.md, runs the two side by side in the
// same directory with the same fixture, and fails on a difference - or on a step that stops
// compiling. Without zig the llvm half cannot run, and the test says so rather than passing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-tutorial-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// The file the tutorial tells the reader to write next to the program.
const SPENDING = '12.50, food\n3.20,coffee\nnonsense\n40.00, books\n7.30,coffee\n';

const FENCE = /^```([^\n`]*)\n([\s\S]*?)^```[ \t]*$/gm;
function programs(md) {
  const all = [];
  let m;
  while ((m = FENCE.exec(md))) all.push({ lang: m[1].trim(), src: m[2] });
  const out = [];
  all.forEach((f, i) => {
    if (!/^ruu( check)?$/.test(f.lang)) return;
    out.push({ src: f.src, claim: all[i + 1]?.lang === 'text' ? all[i + 1].src : null });
  });
  return out;
}

const steps = programs(readFileSync(join(root, 'docs', 'TUTORIAL.md'), 'utf8'));
const zig = process.env.RUU_ZIG;

test('the tutorial prints programs the test can find', () => {
  assert.ok(steps.length >= 5, `found ${steps.length} programs in docs/TUTORIAL.md, expected at least 5`);
});

for (const [i, step] of steps.entries()) {
  test(`tutorial step ${i + 1}: interpreter and llvm print the same thing`, { skip: zig ? false : 'no RUU_ZIG, so the llvm backend cannot build' }, () => {
    const app = join(dir, `step${i + 1}.ruu`);
    writeFileSync(app, step.src);
    writeFileSync(join(dir, 'spending.txt'), SPENDING);

    const interp = spawnSync(process.execPath, [cli, 'run', app, '--cap=args', '--fs-open', '--', 'spending.txt'], { cwd: dir, encoding: 'utf8', timeout: 60000 });
    assert.equal(interp.status, 0, `interpreter: ${interp.stderr}`);

    const out = join(dir, `build${i + 1}`);
    const built = spawnSync(process.execPath, [cli, 'build', app, '--backend=llvm', '--cap=args', '--fs-open', `--out=${out}`], { cwd: root, encoding: 'utf8', timeout: 180000 });
    assert.equal(built.status, 0, `llvm build: ${built.stderr}`);

    const native = spawnSync(join(out, 'program'), ['spending.txt'], { cwd: dir, encoding: 'utf8', timeout: 60000 });
    assert.equal(native.status, interp.status, `exit status differs: interpreter ${interp.status}, llvm ${native.status}\n${native.stderr}`);
    assert.equal(native.stdout, interp.stdout, 'stdout differs between the interpreter and llvm');
    if (step.claim !== null) {
      assert.equal(interp.stdout, step.claim, 'the interpreter does not print what the page claims');
      assert.equal(native.stdout, step.claim, 'the llvm build does not print what the page claims');
    }
  });
}
