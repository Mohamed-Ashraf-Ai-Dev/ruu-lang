// The leak gate measures leaks, and a WRONG FREE makes it go green while the program reads released
// memory. That is worse than the leak: a caller that frees a block a callee still points at turns
// every program into a use-after-free, and the gate hands it a pass. So the ownership fixture asserts
// its OUTPUT byte for byte, not only its block count, and this file is that assertion.
//
// THE NEGATIVE CONTROL, RUN BY HAND AND RECORDED HERE BECAUSE A TEST THAT CANNOT FAIL PROVES NOTHING:
// in a scratch copy of the tree, compiler/backend/llvm.js's Return case was patched to free a returned
// string on the NAME alone - the wrong free the held return-path fix (#60) would emit:
//     if (rv && (rv.ruuTy === 'string' || (rv.ty && rv.ty.name === 'string'))
//       && s.value.type === 'Path' && s.value.segments && s.value.segments.length === 1) {
//       this.ins(`  call void @ruu_rt_free(ptr ${rv.text})`);
//     }
// Built from that tree, examples/leak/quad.ruu prints "acc 6890 bad 2000" for BOTH named-check and
// alias-check, and the exact counter reads LIVE total=8, i.e. the LEAK IS GONE and a gate that only
// counted blocks would pass it. From the real tree the same rows print "acc 10890 bad 0" and the
// counter reads LIVE total=2008. So the assertion below is the one that catches the failure, and the
// control is the proof it can: bad 2000 is every iteration reading a released block.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// The pinned bytes. These are a record of behaviour: when the ownership work changes what the rows
// print, the pin moves in the commit that proves the new behaviour, and the commit says which value
// moved and on which row.
const EXPECT = {
  'named-check': 'acc 10890 bad 0 | done named-check 2000',
  'alias-check': 'acc 10890 bad 0 | done alias-check 2000',
};

test('the ownership fixture prints the pinned bytes, so a wrong free cannot pass as clean', { skip: !process.env.RUU_ZIG && !(() => { try { spawnSync(process.env.RUU_ZIG || 'zig', ['version']); return true; } catch { return false; } })(), timeout: 300000 }, (t) => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-ownout-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const out = join(d, 'quad');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'examples/leak/quad.ruu'), '--backend=llvm', `--out=${out}`, '--cap=args'], { encoding: 'utf8' });
  assert.equal(b.status, 0, (b.stdout || '') + (b.stderr || ''));
  for (const [mode, want] of Object.entries(EXPECT)) {
    const r = spawnSync(join(out, 'program'), [mode, '2000'], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${mode} exited ${r.status}: ${(r.stderr || '').slice(-300)}`);
    const lines = (r.stdout || '').split('\n').filter((l) => l.trim() !== '');
    const got = lines.slice(-2).join(' | ');
    assert.equal(got, want, `${mode} printed "${got}", pinned "${want}" - the stored bytes are not the bytes that were built`);
  }
});
