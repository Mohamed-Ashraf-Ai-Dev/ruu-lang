// sysfont: the device's own fallback faces. On a host there is no /system/fonts, so the chain must
// come back empty without failing - that is the case every CI runner sees. The second case uses a
// real CJK collection when one is available, and it is where the reading cost is measured: the
// tables of a Noto CJK face are scattered across the whole file (cmap at 16.5 MB, hmtx at 18.9 MB,
// CFF at 2.9 KB), so a prefix read cannot cover them and a whole-file read costs all 19 MB; the
// metrics-only read (open_metrics) takes the five tables coverage needs and is measured here too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, copyFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
import { facePath, resolveFixture } from './reference-faces.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const zig = process.env.RUU_ZIG || (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
// The reference face is resolved from the manifest and its bytes checked there; no fixture
// carries a machine path.
const realFace = () => { try { return facePath('NotoSansCJK-Regular.ttc'); } catch { return null; } };
const REAL = realFace();

function build(dir) {
  for (const f of ['ttf.ruu', 'paths.ruu', 'gfx.llvm.ruu']) {
    const from = f === 'ttf.ruu' ? join(repo, 'compiler/stdruu', f) : join(repo, 'engine/gpu', f);
    copyFileSync(from, join(dir, f));
  }
  copyFileSync(join(repo, 'compiler/stdruu/sysfont.ruu'), join(dir, 'sysfont.ruu'));
  writeFileSync(join(dir, 'prog.ruu'), resolveFixture(readFileSync(join(repo, 'tests/sysfont/chain.ruu'), 'utf8'), 'tests/sysfont/chain.ruu'));
  writeFileSync(join(dir, 'ruu.json'), JSON.stringify({ name: 'sysfont_fixture', version: '0.1.0', entry: 'prog.ruu' }));
  const o = join(dir, 'libshimenv.a'), c = join(dir, 'shim_env.o');
  const cc = spawnSync(zig, ['cc', '-O2', '-c', join(repo, 'fb', 'shim_env.c'), '-o', c], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stderr);
  const ar = spawnSync('ar', ['rcs', o, c], { encoding: 'utf8' });
  assert.equal(ar.status, 0, ar.stderr);
  const b = spawnSync(process.execPath, [join(repo, 'bin/ruu.js'), 'build', 'prog.ruu', '--backend=llvm', `--link=${o}`, '--fs-open', '-o', join(dir, 'p')], { encoding: 'utf8', cwd: dir, timeout: 180000 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(dir, 'p', 'program'), [], { encoding: 'utf8', cwd: dir, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

const line = (out, k) => {
  const m = out.split('\n').find((x) => x.startsWith(k + '='));
  assert.ok(m, `no ${k} line in:\n${out}`);
  return m.slice(k.length + 1);
};

test('a host with no /system/fonts gets an empty chain and no failure', { skip: !zig ? 'set RUU_ZIG to the zig binary' : false }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-sysfont-'));
  try {
    const out = build(d);
    if (existsSync('/system/fonts')) return; // a machine with Android fonts is not this case
    assert.equal(line(out, 'candidates'), '0', 'the host has no Android font paths');
    assert.equal(line(out, 'chain'), '0', 'an empty chain is a valid answer, not an error');
    assert.equal(line(out, 'metrics_chain'), '0', 'and the metrics-only chain is empty too, without failing');
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('a real CJK collection opens and covers Han but not Arabic', { skip: !zig ? 'set RUU_ZIG to the zig binary' : !existsSync(REAL) ? `no ${REAL} on this machine` : false }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-sysfont-real-'));
  try {
    const out = build(d);
    assert.equal(line(out, 'opened'), 'true');
    assert.ok(Number(line(out, 'han')) > 0, 'the CJK face must map U+4E00');
    assert.equal(line(out, 'arabic'), '0', 'and it must not map Arabic: that is the fallback signal');
    assert.ok(Number(line(out, 'faces')) > 1, 'the fixture is a collection, not a single face');
    // Today a scattered face costs the whole file; the assertion records the cost rather than
    // pretending the prefix read helps, so a later change that makes it cheap shows up here.
    const read = Number(line(out, 'bytes_read'));
    const size = Number(line(out, 'file_bytes'));
    assert.ok(read <= size, 'never read more than the file');
    // The metrics-only read takes the five tables coverage needs and leaves the outlines behind:
    // the same glyph ids out of a small fraction of the file. If a change makes this stop holding,
    // either the table walk broke or the reader started pulling CFF again - both worth failing on.
    assert.equal(line(out, 'metrics_ok'), 'true', 'the five-table read must give usable metrics');
    assert.equal(line(out, 'metrics_han'), line(out, 'han'), 'and the same glyph id as the whole-file read');
    assert.equal(line(out, 'metrics_arabic'), line(out, 'arabic'));
    assert.equal(line(out, 'metrics_drawable'), 'false', 'no outlines were read, so it must not claim to be drawable');
    const mread = Number(line(out, 'metrics_bytes'));
    assert.ok(mread * 10 < size, `metrics read ${mread} of ${size} bytes: expected well under a tenth`);
    // The outlines read is the other half of the pair: the same face with its CFF table, which is
    // what a drawn glyph needs. The metrics face cannot produce a path at all, and that gap is the
    // reason kitfont hydrates a device face before it draws from it.
    assert.equal(line(out, 'outlines_ok'), 'true');
    assert.equal(line(out, 'metrics_pts'), '0', 'a metrics-only face has no outlines to draw');
    assert.ok(Number(line(out, 'outline_pts')) > 0, 'the outlines read must give a real path for U+4E00');
    const oread = Number(line(out, 'outlines_bytes'));
    assert.ok(oread > mread && oread <= size, `outlines read ${oread} of ${size}: more than metrics, never more than the file`);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
