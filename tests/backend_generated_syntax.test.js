// TWO CHECKS OVER GENERATED SOURCE THAT NOTHING RAN, and both of them caught a real defect on the day
// they were found:
//
//   1. `node --check` on the backend files. RUU_RT_C is a String.raw TEMPLATE LITERAL: one backtick or
//      one ${ inside it - including inside a C comment - closes or interpolates the template and the
//      whole file stops parsing. The symptom is that NOTHING runs, including the interpreter, with a
//      SyntaxError pointing at a line that reads like an ordinary comment. A patch that touches the C
//      inside that template can apply perfectly and leave a file that will not load, so `patch
//      --dry-run` is not the test; parsing the file is.
//   2. The C the compiler ships has to be C. gcc/clang -fsyntax-only on the emitted runtime catches
//      defects no JS-side test can see - a variable that collides with one already in the block, a
//      missing semicolon in a branch no test takes - and it needs no zig, so it runs anywhere a C
//      compiler does. This is the check that caught `char* r` colliding with an existing `int r` in
//      five filesystem natives.
//
// Neither check is slow, and both are skipped by every other test in the suite because the other tests
// ask what the compiler DOES, not whether the file it lives in still parses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = process.cwd();
const dir = mkdtempSync(join(tmpdir(), 'ruu-gen-syntax-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// The files whose C lives inside a template literal. wasm.js has no RUU_RT_C of its own but it builds
// the same runtime and is edited by the same hand, so it is checked for the same reason.
const BACKENDS = ['compiler/backend/llvm.js', 'compiler/backend/wasm.js'];

test('every backend file parses', () => {
  for (const f of BACKENDS) {
    const r = spawnSync(process.execPath, ['--check', join(root, f)], { encoding: 'utf8' });
    // The failure mode this exists for: a backtick or a ${ added inside the C text closes the template
    // and the file stops parsing, with the error pointing at a line that looks like a comment.
    assert.equal(r.status, 0, `${f} does not parse - a backtick or a \${ inside the C template would do this:\n${r.stderr}`);
  }
});

test('the shipped C runtime is C', (t) => {
  const cc = spawnSync('sh', ['-c', 'command -v cc || command -v gcc || command -v clang'], { encoding: 'utf8' }).stdout.trim();
  if (!cc) { t.skip('no C compiler: the syntax check needs cc, gcc or clang'); return; }
  const src = join(dir, 'ruu_rt.c');
  writeFileSync(src, llvmInternals.RUU_RT_C);
  // The two feature-test defines are what the build passes; without them a libc hides CLOCK_REALTIME
  // and clock_gettime and the check fails on the header rather than on the runtime.
  const r = spawnSync(cc, ['-fsyntax-only', '-std=c11', '-w', '-D_POSIX_C_SOURCE=200809L', '-D_DEFAULT_SOURCE', src], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the emitted runtime does not compile:\n${(r.stderr || '').split('\n').slice(0, 12).join('\n')}`);
});
