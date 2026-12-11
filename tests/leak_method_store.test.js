// A method call may free a string argument it built ONLY when the method borrows it. This is the
// fixture that says so with the two shapes side by side, because the argument free armed in
// argFreesAfterCall fires on a proof (stringBorrowArgForDecl) and a proof that is wrong in the
// generous direction is a use-after-free, not a leak.
//
// The two methods live on one struct and are called with a temporary built in the argument position:
//   keep(&mut self, s: string)    stores s into self.kept, and the caller prints self.kept afterwards
//   len_of(&self, s: string)      reads s and nothing it builds outlives the call
// The first must NOT be followed by a free of its argument (the stored bytes would be released while
// the caller still reads them); the second MUST be. Both are asserted in the emitted IR, and the
// program's own output is asserted digit for digit, so a free that corrupted the stored bytes would
// fail here even if the IR looked right.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const EXPECTED = 'value-0\n4\nvalue-1\n4\nvalue-2\n4\nvalue-3\n4\nvalue-4\n4';

function build() {
  const out = join(mkdtempSync(join(tmpdir(), 'ruu-methstore-')), 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'examples/leak/methstore.ruu'), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3' } });
  assert.equal(r.status, 0, `run: ${r.stderr}`);
  return { ir: readFileSync(join(out, 'program.ll'), 'utf8'), out: r.stdout };
}

// The instruction emitted right after a call is the one the caller chose to put there; that is the
// whole question for both methods, so the assertion is on that instruction and not on a total.
function nextInstructionAfter(ir, callPattern, what) {
  const m = ir.match(callPattern);
  assert.ok(m, `the module emits ${what}`);
  const rest = ir.slice(m.index + m[0].length).replace(/^\s*/, '');
  return rest.slice(0, rest.indexOf('\n'));
}

test('a method that stores its string argument is not followed by a free of it, and one that reads is', { timeout: 900000 }, () => {
  const { ir, out } = build();

  assert.equal(out.trim(), EXPECTED, 'the stored bytes are still correct after every call');

  const afterKeep = nextInstructionAfter(ir, /call void @[^ \n]*keep\(ptr [^)]*\)/, 'the keep method call');
  assert.ok(!afterKeep.includes('ruu_rt_free'), `a stored string argument must not be freed after the call, but the next instruction is: ${afterKeep}`);

  const afterLen = nextInstructionAfter(ir, /call i64 @[^ \n]*len_of\(ptr [^)]*\)/, 'the len_of method call');
  assert.ok(afterLen.includes('ruu_rt_free'), `a borrowed string argument is freed after the call, but the next instruction is: ${afterLen}`);
});
