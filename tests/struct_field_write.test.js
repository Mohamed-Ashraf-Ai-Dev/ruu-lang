// A struct local whose block is fresh owns that block, and the field-free list says which of its
// fields it also owns. Both decisions are made by onlyFieldReadsOrDroppedArg / ownedStructFieldFrees.
//
// A write to a SCALAR field of the local keeps no pointer and cannot orphan a payload, so it must not
// veto the free. A write to a field whose type owns memory replaces the value the block owns, so it
// must veto. The gate could not tell them apart, and one scalar field write turned the whole struct's
// drop off - 56 bytes a frame on the canvas probe, and with the payload unclassified as well the
// whole buffer went with it.
//
// The IR assertions are the substance. The RUU_DBG_FIELD lines are here because a free that stops
// happening and a veto that starts firing somewhere else both look like a number going down: the
// test prints which path the field took and asserts it, so a fix cannot pass by disabling a
// different rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-fwrite-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const build = (src, name) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${out}`], {
    encoding: 'utf8',
    env: { ...process.env, RUU_DBG_FIELD: '1' },
  });
  assert.equal(b.status, 0, b.stderr);
  return { ll: readFileSync(join(out, 'program.ll'), 'utf8'), dbg: b.stderr };
};

const loopBody = (ll) => {
  const start = ll.indexOf('\nwhile.body');
  assert.ok(start >= 0, 'the fixture has a while body');
  const end = ll.indexOf('\nwhile.end', start);
  return ll.slice(start, end);
};

// What the compiler decided for the local, printed by the RUU_DBG_FIELD diagnostic.
const decision = (dbg, name) => {
  const line = dbg.split('\n').find((l) => l.includes('[structfree]') && l.includes(' ' + name + ' '));
  assert.ok(line, `the diagnostic reports a decision for ${name}:\n${dbg}`);
  return line;
};

const FIXTURE = (body) => `struct Box {
  n: int32,
  items: Vec<uint32>,
  m: int32,
}

fn make_box(k: int32) -> Box {
  return Box { n: k, items: Vec::new(), m: 0 };
}

fn main() {
  var sum: int64 = 0;
  var frames: int64 = 0;
  while frames < 4 {
    var b = make_box(4);
${body}    sum += b.n as int64;
    frames += 1;
  }
  print("sum " + to_string(sum));
}`;

test('a scalar field write does not stop the struct block or its Vec field being freed', () => {
  const { ll, dbg } = build(FIXTURE('    b.n = 0;\n'), 'scalar_write');
  const body = loopBody(ll);
  const line = decision(dbg, 'b');
  assert.match(line, /free=true/, `the struct keeps its drop despite the scalar field write: ${line}`);
  assert.match(body, /call void @ruu_rt_vec_free\(/, 'the Vec field is freed in the same block');
  assert.match(body, /call void @ruu_rt_free\(/, 'the struct block is freed');
});

test('without the field write the same free happens, so the first case is a difference and not a rewrite', () => {
  const { ll, dbg } = build(FIXTURE(''), 'no_write');
  const body = loopBody(ll);
  assert.match(decision(dbg, 'b'), /free=true/);
  assert.match(body, /call void @ruu_rt_vec_free\(/);
});

test('a write to the Vec field itself still vetoes: that write replaces what the block owns', () => {
  const { ll, dbg } = build(FIXTURE('    b.items = Vec::new();\n'), 'vec_write');
  const body = loopBody(ll);
  const line = decision(dbg, 'b');
  assert.match(line, /free=false/, `the owned-field write keeps the veto: ${line}`);
  assert.doesNotMatch(body, /call void @ruu_rt_vec_free\(/);
});
