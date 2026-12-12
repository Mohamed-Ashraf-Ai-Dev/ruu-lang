// THE SIX CELLS of "a returned struct with an owned field", on one instrument, at one head.
//
//   cell                                  main 5af7b7ff        this commit
//   string field, value from a BINDING     3.00 blocks/iter    unchanged (needs the return-proof stack)
//   string field, value a LITERAL          flat                flat
//   tuple field, value from a BINDING      4.00 blocks/iter    unchanged (needs the stack)
//   tuple field, value a LITERAL           4.00 blocks/iter    0.00   <- this commit
//   Vec field, value from a BINDING        4.00 blocks/iter    unchanged (needs the Vec binding work)
//   Vec field, value a LITERAL             flat                flat
//   array field, value a LITERAL           4.00 blocks/iter    0.00   <- this commit
//   struct field, a nested LITERAL         4.00 blocks/iter    unchanged: the THIRD instance, see below
//
// THE CLASS: an elements-based test confuses the freshness of the CONTAINER with the freshness of
// its CONTENTS. Three cases in freshFieldValue ask it - TupleLit, ArrayLit and StructLit - and two
// are now answered as "the block is fresh, whatever is inside it". StructLit is left alone on
// purpose: its fields are freed by other rules, so it needs its own proof rather than the same line.
//
// The tuple literal cell closes with one line: a tuple literal is a block of its own, allocated
// where the literal is written, so the block is fresh whatever its elements are. The case existed
// and asked whether the ELEMENTS were fresh, so `(a, a * 0.5)` - a parameter, refused by design -
// vetoed the whole struct at the caller. The array cell has the same shape and the same wrong
// question, and it is measured here rather than fixed here so that each cell is attributable.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/leak-tuple');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-cells-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function run(name, iterations, so) {
  const src = readFileSync(join(fixtures, `${name}.ruu`), 'utf8');
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, src.replace('i < 2000', `i < ${iterations}`));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `${name} exited ${r.status}: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
}

const CELLS = {
  string_field_returned_literal: { blocks: 0, bytes: 0 },
  string_field_returned_binding: { blocks: 3, bytes: 37 },
  tuple_field_returned_literal: { blocks: 0, bytes: 0 },   // closed by this commit
  tuple_field_returned_binding: { blocks: 4, bytes: 64 },
  vec_field_returned_literal: { blocks: 0, bytes: 0 },
  vec_field_returned_binding: { blocks: 4, bytes: 120 },
  array_field_returned_literal: { blocks: 0, bytes: 0 },   // closed by this commit
  // THE THIRD INSTANCE, measured and NOT fixed: a nested struct literal field whose own fields are
  // computed. StructLit asks its FIELDS the same contents-based question the array and tuple cases
  // asked their elements, and it is the risky one - a struct literal's fields are freed by other
  // rules, so answering it needs its own proof rather than a one-line change.
  struct_field_returned_literal: { blocks: 4, bytes: 64 },
};

test('the six returned-struct cells cost what this table says, at one head', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only re-derivable record of these cells');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  for (const [name, want] of Object.entries(CELLS)) {
    const a = run(name, 2000, so), b = run(name, 4000, so);
    const blocks = (b.blocks - a.blocks) / 2000, bytes = (b.bytes - a.bytes) / 2000;
    assert.equal(blocks.toFixed(2), want.blocks.toFixed(2), `${name}: blocks per iteration ${blocks} want ${want.blocks}`);
    assert.equal(bytes.toFixed(2), want.bytes.toFixed(2), `${name}: bytes per iteration ${bytes} want ${want.bytes}`);
  }
});
