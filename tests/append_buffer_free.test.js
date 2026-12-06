// The append buffer free. `s = s + x` on a string local builds one buffer in a state cell that
// ruu_rt_append_local grows with realloc, and ownership of that buffer moves to the local: every read
// of the local emits ruu_rt_share_local(cell) first, which sets the cell's data to NULL, so by the end
// of the block the cell owns nothing and the local's SLOT holds the block. The block that appended
// owns it and may free it at its end, but only when no other mention of the local could keep the
// pointer.
//
// Both halves are checked against the IR, not against a run. A free that fires from a path nobody
// intended produces the same falling number as the intended one, and a block freed while somebody
// still points at it usually still prints the right answer, because the allocator hands the same
// bytes back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-appendbuf-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const build = (src, name) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  return out;
};

// The instructions of the first while body, up to its end label.
const loopBody = (ll) => {
  const start = ll.indexOf('\nwhile.body');
  assert.ok(start >= 0, 'the fixture has a while body');
  const end = ll.indexOf('\nwhile.end', start);
  assert.ok(end > start, 'the while body ends');
  return ll.slice(start, end);
};

// The slot the append wrote its result into: `%tN = call ptr @ruu_rt_append_local(...)`, then
// `store ptr %tN, ptr %slot`.
const appendSlot = (body) => {
  const call = /(%t\d+) = call ptr @ruu_rt_append_local\(/.exec(body);
  assert.ok(call, 'the body appends into a local');
  const store = new RegExp(`store ptr ${call[1]}, ptr (%t\\d+)`).exec(body);
  assert.ok(store, 'the append result is stored into the local');
  return store[1];
};

// True when the IR loads that slot and frees the register it loaded. A free of some other register is
// not the free this rule makes, so the load and the free have to name the same register.
const freesSlot = (body, slot) =>
  new RegExp(`(%t\\d+) = load ptr, ptr ${slot}\\n\\s*call void @ruu_rt_free\\(ptr \\1\\)`).test(body);

const APPEND = (extra = '') => `fn main() {
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 4 {
    var s = "ab";
    s = s + "cd";
${extra}    acc = acc + (len(s) as int64);
    i += 1;
  }
  print("acc " + to_string(acc));
}`;

test('the block that appended frees the buffer the appends built', () => {
  const out = build(APPEND(), 'frees');
  const body = loopBody(readFileSync(join(out, 'program.ll'), 'utf8'));
  const slot = appendSlot(body);
  assert.ok(freesSlot(body, slot), `the end of the block frees the local's slot ${slot}`);
  const run = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), 'acc 16');
});

// A callee that stores the pointer it is handed keeps it past the caller's block. The gate has to say
// no, and the way to see it say no is that the free is not emitted at all.
const KEPT_BY_CALLEE = `var KEPT: string = "";

fn keep(s: string) {
  KEPT = s;
}

fn main() {
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 4 {
    var s = "ab";
    s = s + "cd";
    keep(s);
    acc = acc + (len(s) as int64);
    i += 1;
  }
  print("acc " + to_string(acc));
}`;

test('a local handed to a callee that keeps it is not freed', () => {
  const out = build(KEPT_BY_CALLEE, 'kept');
  const body = loopBody(readFileSync(join(out, 'program.ll'), 'utf8'));
  const slot = appendSlot(body);
  assert.ok(!freesSlot(body, slot), `the slot ${slot} must not be freed: a callee kept the pointer`);
  const run = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), 'acc 16');
});
