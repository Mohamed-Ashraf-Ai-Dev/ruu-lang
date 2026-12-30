// A Vec of structs held in a struct field, pushed an element whose string is a LITERAL.
//
// The element descriptor frees the block at each owning field when the Vec is dropped, so the
// element must own what the descriptor frees. It did not: the push copied the eight-byte slots and
// the string slot as a POINTER, so an element built from a literal pointed into .rodata and the
// drop called free() on it - "free(): invalid pointer", a correct program aborting at teardown.
// gfx's Ui.labels.push(Label { text: "hello" }) is this shape.
//
// The two assertions are the slope and the printed value. A fix that makes the abort go away by
// copying nothing passes neither; a fix that copies the field but orphans the original passes the
// value and fails the slope.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-vecfield-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('an element whose string field is a literal is owned by the Vec that holds it', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this is the only regression guard for the literal element field');
  const d = tempDir();
  const so = join(d, 'mtrack.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stdout + c.stderr);
  const src = join(root, 'tests/leak-struct-fields/vec_field_string_literal.ruu');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=llvm', `--out=${join(d, 'out')}`, '--cap=args'], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const run = (n) => {
    const r = spawnSync(join(d, 'out/program'), [String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3' } });
    assert.equal(r.status, 0, `n=${n} exited ${r.status} - a free of a static literal shows up here: ${r.stdout}${r.stderr}`);
    const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
    assert.ok(m, `n=${n}: no counter line: ${r.stderr}`);
    return { out: r.stdout.trim(), blocks: Number(m[1]), bytes: Number(m[2]) };
  };
  const a = run(2000), z = run(4000);
  assert.equal(a.out, 'ok', `the program's own answer: ${a.out}`);
  assert.equal(((z.blocks - a.blocks) / 2000).toFixed(2), '0.00', `blocks per push: ${(z.blocks - a.blocks) / 2000}`);
  assert.equal(((z.bytes - a.bytes) / 2000).toFixed(2), '0.00', `bytes per push: ${(z.bytes - a.bytes) / 2000}`);
});
