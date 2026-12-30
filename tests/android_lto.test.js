// --lto must work for an Android build, not be refused.
//
// LTO on Android is what makes the native libraries smaller, and the .so is all of the app's code.
// The backend used to throw "not supported for the aarch64-linux-android target yet"; this test holds
// the two halves of closing it: the flag reaches the android emit, and the library it produces is
// smaller while still carrying the JNI entry point the wrapper calls.
//
// TWO ABIS, TWO ANSWERS, AND THE DIFFERENCE IS THE POINT. Every APK this build writes carries
// arm64-v8a. x86_64 is an addition, and build_android.js deliberately tolerates a toolchain that
// cannot make it - a missing vendored archive, or a cross link that fails - by logging
// "apk: no x86_64 native library (<reason>); the APK carries arm64-v8a only" and shipping the
// arm64-only APK, because that is the APK every build before this ABI shipped (run 47607312554 lost
// thirteen example builds to "undefined symbol: __tls_get_addr" on that target). So arm64-v8a is
// asserted here, and x86_64 is asserted only where the build actually produced it. An absent x86_64
// is UNPROVEN with the build's own reason printed - never a silent pass, and never a red for a
// tolerance the code documents in that comment.
//
// AND THE REASON IS PRINTED, which is the half this file first got wrong: the build DID say why, in
// "apk: no x86_64 native library (<reason>)", and the first version of this test captured that
// output into a variable and threw it away, so the assertion "lib/x86_64/libprogram.so must be in
// the APK" arrived with no explanation anywhere in the log. A test that shells out prints what it
// captured when it fails.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readZip } from '../compiler/backend/apk/project.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-lto-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const run = (...args) => spawnSync(process.execPath, ['bin/ruu.js', ...args], { cwd: root, encoding: 'utf8' });
const appFile = join(dir, 'hello.ruu');
writeFileSync(appFile, 'fn main() { print("lto"); }\n');

const zig = process.env.RUU_ZIG ?? (() => {
  const r = spawnSync('sh', ['-c', 'command -v zig'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
})();

// There is deliberately no "--lto is no longer refused" case here, and this is why: it cannot fail.
// Run against main, where build_android.js hard-codes lto: false and --lto therefore never reaches
// the emit, that case PASSES - the refusal is never reached, so a build that ignores the flag looks
// exactly like a build that honours it. A case that passes on the unfixed tree is a green proving
// nothing, which is the failure mode this repository keeps producing, so the refusal is covered by
// the size assertion below instead: once the flag reaches the emit, re-adding android to crossEmit's
// refusal list makes the build throw and that test fails on the error rather than on the size.

test('an Android build with --lto writes smaller libraries that keep the JNI entry point', { skip: zig ? false : 'set RUU_ZIG to a zig binary' }, (t) => {
  const build = (out, lto) => {
    const r = spawnSync(process.execPath, ['bin/ruu.js', 'build', 'android', appFile, '--package=dev.ruu.lto', '--type=debug-apk', ...(lto ? ['--lto'] : []), `--out=${join(dir, out)}`],
      { cwd: root, encoding: 'utf8', env: { ...process.env, RUU_ZIG: zig } });
    const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    assert.equal(r.status, 0, `${out}: the build failed: ${text}`);
    const apk = join(dir, out, 'dev.ruu.lto-debug.apk');
    assert.ok(existsSync(apk), `${out} must write the APK: ${text}`);
    return { apk, text };
  };
  // null, not an assertion: whether an ABI is in the APK is the question this test is here to ask,
  // and for x86_64 the answer depends on a toolchain the build tolerates.
  const soOf = (apk, abi) => readZip(readFileSync(apk)).get(`lib/${abi}/libprogram.so`) ?? null;
  const plain = build('plain', false);
  const lto = build('lto', true);

  // arm64-v8a is the library every APK carries, so its absence is a product failure, not a
  // toolchain note.
  for (const [name, b] of [['plain', plain], ['lto', lto]]) {
    assert.ok(soOf(b.apk, 'arm64-v8a'), `${name}: lib/arm64-v8a/libprogram.so must be in the APK: ${b.text}`);
  }
  const a = soOf(plain.apk, 'arm64-v8a').length;
  const z = soOf(lto.apk, 'arm64-v8a').length;
  assert.ok(z < a * 0.9, `--lto must make lib/arm64-v8a/libprogram.so smaller: ${a} -> ${z}`);

  // x86_64: measured where the build produced it, and named as unproven where it did not, with the
  // build's own reason - the line the first version of this file swallowed.
  const x = soOf(plain.apk, 'x86_64');
  const xl = soOf(lto.apk, 'x86_64');
  if (x && xl) {
    assert.ok(xl.length < x.length * 0.9, `--lto must make lib/x86_64/libprogram.so smaller: ${x.length} -> ${xl.length}`);
  } else {
    const why = [...plain.text.matchAll(/apk: no x86_64 native library \(([^)]*)\)/g)].map((m) => m[1]);
    t.diagnostic(`x86_64 UNPROVEN, not measured: ${x || xl ? 'the APK carries x86_64 in only one of the two builds' : 'the APK carries no x86_64 library'}. The build said: ${why[0] ?? 'nothing about x86_64'}`);
  }

  // The wrapper calls this symbol; a smaller library that lost it would be a broken APK.
  for (const [name, b] of [['plain', plain], ['lto', lto]]) {
    const so = soOf(b.apk, 'arm64-v8a').toString('latin1');
    assert.ok(so.includes('Java_dev_ruu_app0_Program_run'), `${name}: the JNI entry point must still be exported`);
    assert.ok(so.includes('JNI_OnLoad'), `${name}: JNI_OnLoad must still be exported`);
  }
});
