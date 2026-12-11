// The site instrument (RUU_SITE_INSTR) is read in two places: the host build path and the cross
// target path (crossEmit). Both of tonight's defects lived in that gap and no host test could see
// either:
//
//  1. SITES_RT_C and instrumentSites were declared inside the host build function. The host path saw
//     them, crossEmit did not, and `ruu build android` died with "instrumentSites is not defined" -
//     a ReferenceError on a flag the host path had just honoured.
//  2. The site runtime included <stdio.h> and used snprintf. The Android runtime is freestanding, so
//     the translation unit could not compile for the phone at all. That is why the site table had
//     never once been produced by a device build.
//
// Both are asserted here through the cross target path itself, which needs only zig: no SDK, no APK,
// no emulator. The control build (flag unset) is the other half - it shows the strings appear
// because of the flag and not because the runtime carries them anyway.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const here = dirname(fileURLToPath(import.meta.url));
const ruu = resolve(here, '../bin/ruu.js');
const app = resolve(here, '../examples/csv_report.ruu');

function crossBuild(siteInstr, keep = false) {
  const out = mkdtempSync(join(tmpdir(), 'ruu-sites-so-'));
  const env = { ...process.env, RUU_ZIG: ZIG };
  if (siteInstr) env.RUU_SITE_INSTR = '1'; else delete env.RUU_SITE_INSTR;
  if (keep) env.RUU_KEEP_BUILD_DIR = '1'; else delete env.RUU_KEEP_BUILD_DIR;
  const r = spawnSync('node', [ruu, 'build', app, '--backend=llvm', '--target=aarch64-linux-android',
    '--module-root=engine/gpu', '--fs-root=.', '--cap=env', `--out=${out}`], { env, encoding: 'utf8', cwd: resolve(here, '..') });
  const err = r.stderr ?? '';
  const built = /kept the build directory at (\S+)/.exec(err)?.[1] ?? null;
  return { status: r.status, log: (r.stdout ?? '') + err, so: join(out, 'libprogram.so'), ll: join(out, 'program.ll'), built, out };
}

test('RUU_SITE_INSTR compiles the site instrument into an Android library', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const on = crossBuild(true);
  assert.equal(on.status, 0, on.log.split('\n').filter((l) => /error|not defined/.test(l)).slice(0, 6).join('\n') || on.log.slice(-600));
  assert.ok(existsSync(on.so), 'the cross target produced a .so');
  const so = readFileSync(on.so);
  // The linker merges the format literals with their neighbours, so the marker is matched without its
  // trailing space; the symbols below are the sharper assertion.
  assert.ok(so.includes('SITELIVE'), 'the table format is in the library');
  assert.ok(so.includes('SITEINSTR'), 'the startup line is in the library');
  // The instrument's entry points are internal to the library (the .so exports only what the wrapper
  // calls, and the image is stripped), so the sharper assertion is the IR the build ships: every
  // allocation site calls note, and every free drops first. The strings above are only proof that
  // ruu_sites.o was linked - an instrument with no call sites would print an empty table.
  const ir = readFileSync(on.ll, 'utf8');
  assert.ok(ir.includes('@ruu_site_counts'), 'the counter array is in the IR that was compiled');
  assert.match(ir, /call void @ruu_site_note\(/, 'the IR notes the block each site returns');
  assert.match(ir, /call void @ruu_site_drop\(/, 'the IR drops a block before freeing it');
  assert.match(ir, /@ruu_dump_sites/, 'the IR carries the exit dump');
  const re = spawnSync('readelf', ['--dyn-syms', '-W', on.so], { encoding: 'utf8' });
  if (re.status === 0) {
    const syms = re.stdout.split('\n').map((l) => l.trim().split(/\s+/));
    const defined = new Set(syms.filter((c) => c[6] && c[6] !== 'UND').map((c) => c[7].replace(/@.*/, '')));
    assert.ok(defined.has('Java_dev_ruu_Program_run'), 'the JNI entry the wrapper calls is a defined symbol');
    // The one import this instrument adds is __android_log_write, and bionic provides it. It is not
    // asserted as UND here because a linker may fold it differently per target; what matters is that
    // the translation unit compiles with no header at all, which the build above already proves - it
    // failed on <stdio.h> before this change.
  }
});

test('without the flag the Android library carries no site instrument', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const off = crossBuild(false);
  assert.equal(off.status, 0, off.log.slice(-600));
  assert.ok(existsSync(off.so), 'the cross target produced a .so');
  const so = readFileSync(off.so);
  assert.ok(!so.includes('SITELIVE'), 'no site table without the flag');
  assert.ok(!so.includes('SITEINSTR'), 'no site startup line without the flag');
  assert.ok(!readFileSync(off.ll, 'utf8').includes('ruu_site_note'), 'no site calls in the IR without the flag');
});

// The artifact has to be the IR the compiler actually compiled, not merely a text that looks like it.
// Proved by hash: the build keeps its own directory when asked, and the shipped program.ll must be
// byte-identical to the program.ll in it. The control is the same build without the flag, whose
// compiled text must differ - so the equality is not two copies of an uninstrumented file.
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

test('the shipped program.ll is the IR the build compiled', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const on = crossBuild(true, true);
  const off = crossBuild(false, true);
  try {
    assert.equal(on.status, 0, on.log.slice(-600));
    assert.ok(on.built, 'the build named the directory it compiled in');
    const compiled = readFileSync(join(on.built, 'program.ll'));
    const shipped = readFileSync(on.ll);
    assert.match(compiled.toString(), /call void @ruu_site_note\(/, 'the compiled IR carries the instrument');
    assert.equal(sha(shipped), sha(compiled),
      `the artifact program.ll is byte-identical to the text that was compiled (${sha(shipped)} vs ${sha(compiled)})`);
    assert.equal(off.status, 0, off.log.slice(-600));
    const offShipped = readFileSync(off.ll);
    assert.notEqual(sha(offShipped), sha(shipped), 'the flag changes the shipped text, so the equality above is not vacuous');
    assert.ok(off.built, 'the control build named its directory too');
    assert.equal(sha(offShipped), sha(readFileSync(join(off.built, 'program.ll'))),
      'and the control ships its own compiled text');
  } finally {
    for (const d of [on, off]) {
      if (d.built) rmSync(d.built, { recursive: true, force: true });
      rmSync(d.out, { recursive: true, force: true });
    }
  }
});
