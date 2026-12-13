// A NUL in a string literal is refused once, in the front end, on every backend.
//
// It used to be refused in codegen by llvm and wasm only ("E-BACKEND ... a string literal holds a
// NUL byte"), while the interpreter and js compiled the same source happily. That is the same shape
// as the three-behaviour binary::to_utf8 bug, one stage earlier: a rule enforced on two backends is
// not a rule. The rule now reads as one sentence - a NUL cannot be in a string, whether you wrote it
// or decoded it - and this fixture holds the four backends to it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-nullit-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const program = join(process.cwd(), 'tests', 'fixtures', 'nul_literal.ruu');
const MESSAGE = 'a string literal cannot hold a NUL character (\\u{0}): a Ruu string is NUL-terminated and cannot carry one';

const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env } });

const routes = [
  ['the interpreter', ['bin/ruu.js', 'run', program]],
  ['the js backend', ['bin/ruu.js', 'build', program, `--out=${join(dir, 'js')}`]],
  ['the llvm backend', ['bin/ruu.js', 'build', program, '--backend=llvm', `--out=${join(dir, 'llvm')}`]],
  ['the wasm backend', ['bin/ruu.js', 'build', program, '--backend=wasm', `--out=${join(dir, 'wasm')}`]],
];

for (const [name, args] of routes) {
  test(`${name} refuses a NUL string literal with E0902`, () => {
    const r = run(args);
    assert.notEqual(r.status, 0, `${name} must refuse it, not compile it`);
    const out = r.stderr + r.stdout;
    assert.match(out, /error\[E0902\]/, `${name} must refuse with the shared code, got: ${out.slice(0, 400)}`);
    assert.ok(out.includes(MESSAGE), `${name} must use the one message, got: ${out.slice(0, 400)}`);
    // The caret must sit under the literal itself, not under a backend stage: the fixture's own
    // source line is echoed in the diagnostic, so assert on that rather than on a line number.
    assert.match(out, /error\[E0902\]/, `${name} must refuse with the shared code`);
    assert.ok(out.includes('let s = "a\\u{0}b";'), `${name} must echo the literal it refused, got: ${out.slice(0, 400)}`);
    assert.match(out, /\^/, `${name} must point a caret at it`);
    // A refusal must leave no build artefact behind. The deleted tests/nul_literal_native.test.js
    // asserted this for llvm and wasm, and it is the half of that file's coverage that was never
    // about the message: a backend that refuses after writing program.ll still left a build behind.
    const outArg = args.find((a) => a.startsWith('--out='));
    if (outArg) {
      assert.equal(existsSync(outArg.slice('--out='.length)), false,
        `${name} must write no output when it refuses`);
    }
  });
}

test('the refusal is about the NUL, not about literals: the same program without one runs', () => {
  const ok = join(dir, 'ok.ruu');
  writeFileSync(ok, 'fn main() -> int32 {\n  let s = "a\\u{41}b";\n  print(s);\n  return 0;\n}\n');
  const r = run(['bin/ruu.js', 'run', ok]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'aAb');
});
