// A borrow of a block-local pushed into a container that outlives the block is E0707 - with or
// without a closure.
//
// r4 was filed as a closure shape: `let f = || out.push(&q)`. It is not one. The same push written
// inline in the block was accepted too, and printed `read 7` on llvm AND on the interpreter, because
// nothing has overwritten the frame yet. The block-end rule in ownership.js covered `refs` and
// `placeRefs` but not a CONTAINER ELEMENT: a borrow pushed into this frame's own container is
// recorded in frameHolding, which returnSite only consults when the container is returned, and the
// container here is not returned. So the reference outlived the value it borrows and nothing said so.
//
// The rule now records the ORIGINS of each borrow pushed into a frame container and, at the end of a
// block, marks that container dangling when the borrowed place was declared in the block. Both
// escape shapes are refused, naming the container and the value ('out' borrows 'q'). The controls
// below are the shapes that must stay legal, including the one the row names: a closure that
// captures a reference and returns a value.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-r4-'));
const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();

// fixture -> the names the diagnostic must contain. The container and the value, both by name.
const REFUSED = [
  ['closure_push', ['out', 'q']],
  ['inline_push', ['out', 'q']],
];
// fixture -> what both backends must print.
const CONTROLS = [
  ['ctl_capture_ref', 'capture read 7'],
  ['ctl_frame_borrow', 'frame borrow 7'],
  ['ctl_read_in_block', 'inside 7'],
  ['ctl_container_in_block', 'inner 7'],
];

test('a borrow pushed into a container outliving the block is refused by name', { skip: !ZIG && 'Zig unavailable' }, () => {
  for (const [name, names] of REFUSED) {
    const out = join(dir, name);
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build',
      join(root, `tests/fixtures/r4_escape/${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
    assert.notEqual(b.status, 0, `${name}: the build must be refused, but it succeeded`);
    const all = (b.stdout ?? '') + (b.stderr ?? '');
    assert.match(all, /E0707/, `${name}: expected E0707, got: ${all.trim().split('\n').slice(-2).join(' | ')}`);
    for (const n of names) assert.ok(all.includes(`'${n}'`), `${name}: the diagnostic must name '${n}': ${all.trim().split('\n')[0]}`);
  }
});

test('the legal shapes still compile and print the right answer on both backends', { skip: !ZIG && 'Zig unavailable' }, () => {
  for (const [name, want] of CONTROLS) {
    const file = join(root, `tests/fixtures/r4_escape/${name}.ruu`);
    const out = join(dir, name);
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, `${name}: must still compile: ${(b.stdout + b.stderr).trim().split('\n').slice(-2).join(' | ')}`);
    const llvm = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
    assert.equal(llvm.status, 0, `${name}: the program failed`);
    assert.equal(llvm.stdout.trim(), want, `${name}: llvm printed ${llvm.stdout.trim()}, expected ${want}`);
    const interp = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', file], { encoding: 'utf8' });
    assert.equal(interp.stdout.trim(), want, `${name}: the interpreter printed ${interp.stdout.trim()}, expected ${want}`);
  }
});
