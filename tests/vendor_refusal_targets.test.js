// A refusal that names a target as the place to go has to name one that has the archive. The BearSSL
// refusal told the user to build "for a target that has them (host, android)" - android being the one
// target whose archive a checkout does not have and cannot get without running the vendor build for
// that ABI, so the compiler was pointing at itself as the fix for its own error.
//
// This test does not pin today's wording. It reads the list of targets an archive actually exists for
// off the vendor directory, builds the refusal for each target, and fails if the message names any
// target outside that list. Change the message and it holds; add an archive and it holds; ship an
// archive for android and android becomes nameable, which is the only way that sentence can become
// true again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { bearsslArchiveTargets, vendorRefusal, llvmInternals } from '../compiler/backend/llvm.js';

// The archives a user actually has: the ones committed to the repository, which is none - they are
// local build artifacts (git ls-files '*.a' is empty). Read from git rather than from the working
// directory on purpose: a machine that happened to build one for android would otherwise make the
// old sentence pass, and the sentence has to be true for a fresh clone, not for this box.
function committedArchives() {
  const r = spawnSync('git', ['ls-files', 'compiler/backend/vendor/bearssl'], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  return r.stdout.split('\n')
    .map((f) => /(?:^|\/)libbearssl-(.+)\.a$/.exec(f))
    .filter(Boolean)
    .map((m) => m[1])
    .sort();
}

const TARGETS = ['host', 'android', 'android-arm64', 'android-x86_64', 'x86_64-linux', 'x86_64-windows', 'macos'];
const HOW = 'compiler/backend/vendor/bearssl/build.sh';

test('the refusal names no target the BearSSL archive does not exist for', () => {
  const committed = committedArchives();
  const have = new Set(committed ?? bearsslArchiveTargets());
  for (const t of [
    { name: 'android', triple: 'aarch64-linux-android' },
    { name: 'android', triple: 'x86_64-linux-android' },
    { name: 'x86_64-windows', triple: 'x86_64-windows-gnu' },
    { name: 'macos', triple: 'aarch64-macos' },
    { name: 'x86_64-linux', triple: 'x86_64-linux-musl' },
  ]) {
    const msg = vendorRefusal('net:: with TLS (--net-allow)', 'BearSSL', HOW, t);
    // The target being refused is named because that is what the user asked for; strip it first so
    // what is left is every other target the message points at.
    const rest = msg.split(`--target=${t.name}`).join('').split(t.triple).join('');
    const named = TARGETS.filter((n) => new RegExp(`\\b${n}\\b`).test(rest));
    const bad = named.filter((n) => !have.has(n) && n !== t.name);
    assert.deepEqual(bad, [], `the refusal for ${t.name} names ${bad.join(', ')}, and a clone of this repository has no BearSSL archive for it (committed: ${[...have].join(', ') || 'none'}):\n${msg}`);
  }
});

test('with no archive on this machine the refusal names no target at all', () => {
  const empty = mkdtempSync(join(tmpdir(), 'ruu-vendor-empty-'));
  try {
    assert.deepEqual(bearsslArchiveTargets(empty), [], 'an empty directory has no archives');
  } finally { rmSync(empty, { recursive: true, force: true }); }
  // The list the message is held to is read from the real directory, so on a checkout that has no
  // archive the first test is the strong one: every target named has to be in an empty set.
  const have = bearsslArchiveTargets();
  if (have.length === 0) {
    const msg = vendorRefusal('net:: with TLS (--net-allow)', 'BearSSL', HOW, { name: 'android', triple: 'aarch64-linux-android' });
    const rest = msg.split('--target=android').join('').split('aarch64-linux-android').join('');
    const named = TARGETS.filter((n) => new RegExp(`\\b${n}\\b`).test(rest));
    assert.deepEqual(named.filter((n) => n !== 'android'), [], msg);
  }
});

// The check has to throw, not return. It used to compute this sentence and drop it, so a program
// that needed BearSSL without the archive present went on to the linker and died with
// "undefined symbol: br_ssl_client_init_full" - a toolchain error that names neither the archive
// nor the script that builds it. A target no archive can exist for is the deterministic way to
// reach that branch on any machine.
test('a program that needs a vendored archive is refused by name, not by the linker', () => {
  const ll = 'call ptr @ruu_std_net_http_get(ptr %u)';
  const opts = { netAllow: ['example.com'], link: [] };
  assert.throws(
    () => llvmInternals.requireVendor(ll, opts, { name: 'no-such-target', triple: 'no-such-target', kind: 'linux' }),
    (e) => /E-BACKEND|not available for --target=no-such-target/.test(String(e.message)) && /BearSSL/.test(String(e.message)),
  );
  // And a program that needs nothing is not refused.
  assert.doesNotThrow(() => llvmInternals.requireVendor('call i32 @puts(ptr %s)', opts, null));
});
