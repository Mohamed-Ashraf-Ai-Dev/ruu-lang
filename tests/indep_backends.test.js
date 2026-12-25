// THE HARNESS'S OWN INPUT, because a usage error wearing a finding's clothes is the defect this whole
// directory exists to catch in other people's work.
//
// Measured on 783e2f6f: `node tools/indep/run.mjs --seed 7000 --count 6 --backends interpreted` printed
// "findings 6" and exited 1. Every one of the six was "build-failed [interpreted] ... : " with an EMPTY
// detail, because `ruu build --backend=interpreted` exits 0, writes an IR listing, and prints no
// "run it with:" line - so there was nothing to run, and the harness said the build failed. Nothing was
// wrong with the language; the run was about a backend the tool cannot compare.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from '../tools/indep/run.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(root, 'tools/indep/run.mjs');
// WRITTEN OUT RATHER THAN IMPORTED, so this file can fail on the tree before the refusal existed: an
// import of a symbol that is not there fails the whole file at load, which is a red that says nothing
// about the behaviour. With the list written here, the failure on the old tree is the assertion.
const RUNNABLE = ['js', 'llvm', 'wasm'];

test('a backend the harness cannot build is refused by name, not reported as findings', () => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-indep-backends-'));
  const r = spawnSync(process.execPath, [CLI, '--backends', 'interpreted', '--count', '1', '--out', out], { encoding: 'utf8' });
  assert.equal(r.status, 2, `expected the usage refusal (2), got ${r.status}: ${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /unknown backend 'interpreted'/, 'the refusal must name the value it refused');
  for (const b of RUNNABLE) assert.ok(r.stderr.includes(b), `the refusal must name the backends it does accept; '${b}' is missing`);
  assert.match(r.stderr, /interpreter is the reference/, 'the refusal must say what the interpreter is, since that is the name a reader reaches for');
  // AND IT MUST NOT HAVE MEASURED ANYTHING: a refusal that still writes findings is the old shape.
  assert.equal(existsSync(out) ? readdirSync(out).length : 0, 0, `a refused run wrote findings into ${out}`);
});

test('a build that succeeds with nothing to run says so instead of reporting an empty failure', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-indep-build-'));
  const prog = join(dir, 'prog.ruu');
  writeFileSync(prog, 'fn main() -> Result<()> {\n  print("hi");\n  return core::ok(());\n}\n');
  // The interpreter is refused as a --backends value, but build() is exported and a caller can still
  // ask for it; the message is the difference between "the language failed" and "there is nothing here".
  const b = build(prog, 'interpreted', dir, 60000);
  assert.equal(b.ok, false, 'a build with no run line has nothing to run, so it is not ok');
  assert.ok(b.why && b.why.length > 0, 'the failure must carry a reason rather than an empty detail');
  assert.match(b.why, /no "run it with:" line/, `the reason must name what was missing, got: ${JSON.stringify(b.why)}`);
});
