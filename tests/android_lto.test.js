// --lto must work for an Android build, not be refused.
//
// LTO on Android is what makes the native libraries smaller, and the .so is all of the app's code.
// The backend used to throw "not supported for the aarch64-linux-android target yet"; this test holds
// the two halves of closing it: the flag reaches the android emit, and the library it produces is
// smaller while still carrying the JNI entry point the wrapper calls.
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

test('an Android build with --lto writes smaller libraries that keep the JNI entry point', { skip: zig ? false : 'set RUU_ZIG to a zig binary' }, () => {
  const build = (out, lto) => {
    const r = spawnSync(process.execPath, ['bin/ruu.js', 'build', 'android', appFile, '--package=dev.ruu.lto', '--type=debug-apk', ...(lto ? ['--lto'] : []), `--out=${join(dir, out)}`],
      { cwd: root, encoding: 'utf8', env: { ...process.env, RUU_ZIG: zig } });
    assert.equal(r.status, 0, r.stderr);
    const apk = join(dir, out, 'dev.ruu.lto-debug.apk');
    assert.ok(existsSync(apk), `${out} must write the APK`);
    return apk;
  };
  const soOf = (apk, abi) => {
    const files = readZip(readFileSync(apk));
    const f = files.get(`lib/${abi}/libprogram.so`);
    assert.ok(f, `lib/${abi}/libprogram.so must be in the APK`);
    return f;
  };
  const plain = build('plain', false);
  const lto = build('lto', true);
  for (const abi of ['arm64-v8a', 'x86_64']) {
    const a = soOf(plain, abi).length;
    const b = soOf(lto, abi).length;
    assert.ok(b < a * 0.9, `--lto must make lib/${abi}/libprogram.so smaller: ${a} -> ${b}`);
  }
  // The wrapper calls this symbol; a smaller library that lost it would be a broken APK.
  for (const apk of [plain, lto]) {
    const so = soOf(apk, 'arm64-v8a').toString('latin1');
    assert.ok(so.includes('Java_dev_ruu_app0_Program_run'), 'the JNI entry point must still be exported');
    assert.ok(so.includes('JNI_OnLoad'), 'JNI_OnLoad must still be exported');
  }
});
