// A JOIN HANDLE IS MUST-USE: DROPPING ONE ABANDONS A THREAD NOBODY CAN WAIT FOR.
//
// The decision was taken on 2 Jan 2027 and this is its enforcement. A `let` bound to a join handle that
// is never passed to concurrent::join_int64 is refused at check time, because the alternative is a
// program that starts work, never waits for it, and cannot see whether it failed - the same silent
// failure E0235 refuses for a Result, and the reason it is an error rather than a warning.
//
// The refusal is asserted as the diagnostic it is: the code, the binding's name, the line, and the fix
// the message names. A test that only asserted a non-zero exit would pass on any unrelated error, and
// this one has to tell "the compiler refused this for the right reason" from "the compiler broke".
//
// The positive arm is the shape every spawning program in this tree already has: spawn, then join. It
// must stay green, or the refusal is firing on correct code - which is why the three programs that
// spawn (examples/concurrency_counter.ruu, examples/concurrency_pipeline.ruu, and
// tests/fixtures/threads_overlap.ruu, which joins both handles inside one expression) are checked here
// too rather than trusted to some other suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const check = (file) => spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'check', file], { encoding: 'utf8' });

test('a handle that is never joined is refused, by code and by name and by line', () => {
  const r = check(join(root, 'tests/fixtures/must_use_handle/unjoined.ruu'));
  assert.notEqual(r.status, 0, `the unjoined handle must be refused; check exited 0 with: ${r.stdout}${r.stderr}`);
  const err = r.stderr;
  assert.match(err, /error\[E0800\]/, `the refusal must carry the concurrency code: ${err.slice(0, 400)}`);
  assert.match(err, /'h' is a join handle and is never joined/, `the refusal must name the binding: ${err.slice(0, 400)}`);
  assert.match(err, /concurrent::join_int64\(h\)/, `the refusal must name the fix: ${err.slice(0, 400)}`);
  assert.match(err, /unjoined\.ruu:3:3/, `the refusal must point at the binding's line and column: ${err.slice(0, 400)}`);
});

test('every spawning program in this tree still checks, because each one joins its handles', () => {
  const files = [
    'examples/concurrency_counter.ruu',
    'examples/concurrency_pipeline.ruu',
    'tests/fixtures/threads_overlap.ruu',
  ];
  for (const f of files) {
    const r = check(join(root, f));
    assert.equal(r.status, 0, `${f} must still check - if this fires, the must-use rule is refusing correct code: ${r.stderr.slice(0, 500)}`);
  }
});
