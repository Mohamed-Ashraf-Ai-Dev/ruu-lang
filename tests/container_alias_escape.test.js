// A BORROW LAUNDERED THROUGH AN ALIAS INTO A CONTAINER THAT OUTLIVES THE BLOCK IS E0707.
//
// 72540e89 gave the container store its place in the per-block dangling rule, and it reads the
// argument as a BORROW: `out.push(&q)` is refused by name. `let b = &q; out.push(b);` is the same
// store with the borrow in a local first, and it was accepted - it printed `read 7` on llvm and on
// the interpreter, which is a read of freed memory that happens to produce the right number. THAT IS
// WHY THIS FILE ASSERTS THE REFUSAL AND NOT THE OUTPUT: the output is identical on the tree that
// refuses it and the tree that does not, so an output comparison cannot see this class at all.
//
// Nothing new is analysed. state.refs is keyed by the BINDING, so an alias resolves to its origin
// place in the same pass the container rule runs in, and a chain resolves too because `let c = b;`
// puts b's origins on c. The two shapes that must stay accepted are the ones the direct form already
// accepts for the same reason: a borrow of a FIELD is a copy taken when the reference was made, and
// a borrow read inside the block that made it never outlives its value.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/fixtures/alias_escape');
const dir = mkdtempSync(join(tmpdir(), 'ruu-alias-'));
const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();

// THE FOUR REFUSALS SPLIT TWO AND TWO, and the split was measured by deleting the new arm and running
// every fixture against main: alias_push and alias_chain then build and print `read 7`, so they are
// this rule's and they are the two that fail without it. ctl_direct and ctl_closure are 72540e89's
// shapes and stay refused with the arm deleted; they are here because a later change to the container
// rule must not quietly stop refusing them, and deleting them as "redundant" would delete that guard.
// fixture -> the names the diagnostic must contain: the container and the value, both by name.
const REFUSED = [
  ['alias_push', ['out', 'q']],   // this rule: fails without the arm
  ['alias_chain', ['out', 'q']],  // this rule, two alias steps: fails without the arm
  ['ctl_direct', ['out', 'q']],   // 72540e89's shape, refused with the arm deleted
  ['ctl_closure', ['out', 'q']],  // 72540e89's shape, refused with the arm deleted
];
// THE CONTROLS CANNOT FAIL WITHOUT THE FIX - that is what makes them controls and not three more
// refusals - so each one is here for the wrong arm it catches, and each was checked by building that
// arm: a version of the arm with the field/index skip missing REFUSES ctl_field_borrow; a version that
// refuses at the push site instead of joining the block-end record REFUSES ctl_same_scope and
// ctl_read_in_block. A control with no named failure mode is decoration.
// fixture -> what both backends must print.
const CONTROLS = [
  ['ctl_same_scope', 'read 7'],            // catches refusing at the push site
  ['ctl_read_in_block', 'inside 7'],       // catches refusing at the push site
  ['ctl_field_borrow', 'field 7 w2 99'],   // catches an arm without the field/index skip
];

test('a borrow through an alias into a container outliving the block is refused by name', { skip: !ZIG && 'Zig unavailable' }, () => {
  for (const [name, names] of REFUSED) {
    const out = join(dir, name);
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(FIX, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
    assert.notEqual(b.status, 0, `${name}: the build must be refused, but it succeeded`);
    const all = (b.stdout ?? '') + (b.stderr ?? '');
    assert.match(all, /E0707/, `${name}: expected E0707, got: ${all.trim().split('\n').slice(-2).join(' | ')}`);
    for (const n of names) assert.ok(all.includes(`'${n}'`), `${name}: the diagnostic must name '${n}': ${all.trim().split('\n')[0]}`);
  }
});

test('the legal shapes still compile and print the right answer on both backends', { skip: !ZIG && 'Zig unavailable' }, () => {
  for (const [name, want] of CONTROLS) {
    const file = join(FIX, `${name}.ruu`);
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
