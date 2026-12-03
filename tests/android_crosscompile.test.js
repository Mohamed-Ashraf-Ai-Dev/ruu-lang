// Cross-compiles real apps for Android (aarch64, zig cc) end to end. Host builds never compile
// the android-only C glue (GL/EGL blocks in llvm.js), so a typo there passes every host test and
// breaks `ruu build android`. This test builds the sample project and a channel/touch app through
// the real android path and fails on any compiler error (implicit declarations included).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const apps = [
  ['sample project (gfx glue: tri/blit/batch/img/blur)', new URL('../examples/android-project/main.ruu', import.meta.url).pathname],
  ['channel + touch app', new URL('./android_touch/gestures.ruu', import.meta.url).pathname],
];
for (const [name, src] of apps) {
  test(`android cross-compile: ${name}`, { skip: !ZIG && 'needs RUU_ZIG' }, () => {
    const out = mkdtempSync(join(tmpdir(), 'ruu-xc-'));
    const r = spawnSync('node', [ruu, 'build', 'android', src, '--package=dev.ruu.xc', '--name=XC', '--type=debug-apk', `--out=${out}`], { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8' });
    const log = r.stdout + r.stderr;
    assert.doesNotMatch(log, /error:/, log.split('\n').filter((l) => /error/.test(l)).slice(0, 5).join('\n'));
    assert.equal(r.status, 0, log.slice(-800));
    assert.ok(existsSync(join(out, 'dev.ruu.xc-debug.apk')), 'apk written');
    // Every import must exist in bionic. Vendored objects are built for musl (zig ships no bionic
    // headers), so a glibc/musl-only name would only fail on the device, the first time it is called.
    const un = spawnSync('unzip', ['-o', '-q', join(out, 'dev.ruu.xc-debug.apk'), 'lib/arm64-v8a/libprogram.so', '-d', out]);
    const re = spawnSync('readelf', ['--dyn-syms', '-W', join(out, 'lib/arm64-v8a/libprogram.so')], { encoding: 'utf8' });
    if (un.status !== 0 || re.status !== 0) return; // unzip/readelf not installed: the compile checks above still ran
    const und = re.stdout.split('\n').map((l) => l.trim().split(/\s+/)).filter((c) => c[6] === 'UND' && c[7]).map((c) => c[7].replace(/@.*/, ''));
    assert.ok(und.length > 20, 'found the import table');
    const dunder = new Set(['__errno', '__android_log_write', '__android_log_print', '__stack_chk_fail', '__stack_chk_guard', '__cxa_atexit', '__cxa_finalize', '__register_atfork']);
    const bad = und.filter((n) => (n.startsWith('__') && !dunder.has(n)) || /^(_IO_|__libc_|__isoc|__xstat|__fxstat|__lxstat)/.test(n) || n === 'errno');
    assert.deepEqual(bad, [], `glibc/musl-only imports (not in bionic): ${bad.join(' ')}`);
  });
}
