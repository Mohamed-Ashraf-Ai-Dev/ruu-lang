// THE OWNERSHIP SPELLINGS AN EXTERN CANNOT MEAN, EACH REFUSED BY ITS OWN NAME.
//
// Three of these were already refused before this file, and only the MESSAGE was wrong - so every
// case here asserts the diagnostic TEXT, not just a non-zero exit. A test that only checks exit 1
// passes today and would keep passing through every wrong reason, which is exactly how a refusal
// that names the wrong fact survives.
//
// The four shapes, as measured on this tree before the fix:
//   bare `-> string`            already refused, message correct        (pinned so it stays that way)
//   `-> borrowed int32`         ACCEPTED, no diagnostic at all          (the one real gap)
//   `-> cstr`                   refused, but told to "say which side owns it", which cstr already did
//   `bytes(len)` in illegal shapes  refused, message pinned per shape. The one shape that moved is
//                                   a count at another integer width (`int32`, `uint32`, ...): it is
//                                   legal now, because a C count is `int*` as often as `uLongf*`
//   `s: borrowed string` param  a PARSE error, E0400 - the grammar has no surface syntax for it,
//                               which is a different defect with a different blast radius, so it is
//                               pinned here as what it is rather than fixed inside this unit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const cli = new URL('../bin/ruu.js', import.meta.url).pathname;

function check(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-ffi-ref-'));
  try {
    const file = join(dir, 'm.ruu');
    writeFileSync(file, src);
    const r = spawnSync(process.execPath, [cli, 'check', file], { encoding: 'utf8' });
    return { status: r.status, out: r.stdout + r.stderr };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('a bare `-> string` on an extern "C" is refused, and the refusal says which side owns it', () => {
  const r = check('extern "C" fn mylib_len(s: string) -> string;\nfn main() { print("x"); }\n');
  assert.notEqual(r.status, 0, 'a bare string return must be refused');
  assert.match(r.out, /E0901/);
  assert.match(r.out, /returns a string, so the declaration must say which side owns it/);
  assert.match(r.out, /-> owned string/);
  assert.match(r.out, /-> borrowed string/);
});

test('owned/borrowed on a return that is not a string is refused by its own name', () => {
  const r = check('extern "C" fn mylib_counter() -> borrowed int32;\nfn main() { print("x"); }\n');
  assert.notEqual(r.status, 0, 'borrowed on an int32 return must be refused');
  assert.match(r.out, /E0901/);
  assert.match(r.out, /says 'borrowed' on a return that is not a string/);
  assert.match(r.out, /owned and borrowed apply to a string return only/);
});

test('a cstr return is refused as cstr, not told to say who owns it', () => {
  const r = check('extern "C" fn mylib_get() -> cstr;\nfn main() { print("x"); }\n');
  assert.notEqual(r.status, 0, 'cstr as a return must be refused');
  assert.match(r.out, /E0901/);
  assert.match(r.out, /returns cstr, which is the spelling a borrowed string takes/);
  // The instruction has to be the one that fixes it. "Say which side owns it" is what a bare
  // `-> string` needs; a declaration that wrote cstr already tried to.
  assert.doesNotMatch(r.out, /must say which side owns it/);
  assert.match(r.out, /write '-> borrowed string'/);
});

test('bytes(len) whose named count is not a parameter of the same declaration is refused', () => {
  const r = check('extern "C" fn mylib_fill(buf: bytes(n)) -> int64;\nfn main() { print("x"); }\n');
  assert.notEqual(r.status, 0, 'bytes(n) with no n parameter must be refused');
  assert.match(r.out, /E0901/);
  assert.match(r.out, /is bytes\(n\), so the count lives in the parameter named 'n'/);
  assert.match(r.out, /no such parameter/);
});

test('bytes(len) whose named count is not an integer is refused, and says what it found', () => {
  // THIS PIN MOVED ON PURPOSE, and here is what moved: an `int32` count used to be refused here as
  // "not an int64 parameter". A C library's count is `int*` as often as it is `uLongf*`, so every
  // integer width is now a legal count and the old pin had to go. What the row was FOR - a count that
  // is not an integer at all is refused, and the message names the parameter and the reason - is what
  // the two cases below assert, so the pin still bites.
  const r = check('extern "C" fn mylib_fill(buf: bytes(n), n: string) -> int64;\nfn main() { print("x"); }\n');
  assert.notEqual(r.status, 0, 'bytes(n) with a string n must be refused');
  assert.match(r.out, /E0901/);
  assert.match(r.out, /is not an integer parameter of this declaration/);
  assert.match(r.out, /carries no length of its own/);
  // The control: the width that used to be refused is accepted, so the case above cannot be passing
  // because bytes(n) refuses everything.
  const ok = check('extern "C" fn mylib_fill(buf: bytes(n), n: int32) -> int64;\nfn main() { print("x"); }\n');
  assert.equal(ok.status, 0, `an int32 count must be accepted: ${ok.out}`);
});

test('a bytes return that names no parameter is refused, and a legal one is accepted', () => {
  const bad = check('extern "C" fn mylib_buf() -> owned bytes(n);\nfn main() { print("x"); }\n');
  assert.notEqual(bad.status, 0, 'bytes(n) naming nothing must be refused');
  assert.match(bad.out, /names 'n', which is not a parameter of this declaration/);
  // The count is written BY the library, so the parameter is `&mut int64`; a plain `int64` is the
  // read-only shape and is refused for a return. The legal shape is asserted so that the refusal
  // above cannot be "fixed" by accepting everything.
  const good = check('extern "C" fn mylib_buf(n: &mut int64) -> owned bytes(n);\nfn main() { print("x"); }\n');
  assert.equal(good.status, 0, `the legal shape must still be accepted: ${good.out}`);
});

test('a borrowed string PARAMETER is a grammar hole, not a refusal, and this case says so', () => {
  const r = check('extern "C" fn mylib_take(s: borrowed string) -> int64;\nfn main() { print("x"); }\n');
  // Not E0901: the parser never builds the node. Filed as its own row - the ownership model has a
  // keyword with no surface syntax in parameter position - and this case pins the current behaviour
  // so that the row cannot be closed without this assertion changing.
  assert.notEqual(r.status, 0);
  assert.match(r.out, /E0400/);
  assert.match(r.out, /expected '\)', found 'string'/);
});
