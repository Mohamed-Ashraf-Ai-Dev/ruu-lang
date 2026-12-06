// The APK builder copies compiler/backend/apk/wrapper/classes.dex into every APK byte for byte,
// so that dex IS the wrapper. A Java change that is not followed by tools/build-wrapper.sh ships
// nothing: an emulator run showed the report gate and no autorun marker for any mode while the
// Java source did have the autorun branch, because the dex in the tree was older than the source.
// These two tests keep the dex and the Java from drifting apart again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, rmSync, statSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sourceDigest, recordedDigest } from '../tools/wrapper-src-digest.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dexPath = join(root, 'compiler/backend/apk/wrapper/classes.dex');
const javaDir = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0');
const activity = readFileSync(join(javaDir, 'MainActivity.java'), 'utf8');

// Strings in a dex live in its string pool as plain UTF-8, so a scan for printable runs reads them.
const strings = (buf) => {
  const out = new Set();
  let cur = '';
  for (const b of buf) {
    if (b >= 0x20 && b < 0x7f) cur += String.fromCharCode(b);
    else { if (cur.length >= 4) out.add(cur); cur = ''; }
  }
  if (cur.length >= 4) out.add(cur);
  return out;
};

test('the shipped dex carries the strings the wrapper needs to autorun and to lay out the menu', () => {
  const found = strings(readFileSync(dexPath));
  const need = [
    'ruu_mode', 'autorun', 'autorun.txt', 'intent action=',
    '1. Load the library only', '2. Create the surface only', '3. Run the program',
    // The names above are the oldest half of the wrapper, and a list made only of them cannot
    // see a dex built from Java that came later: on 6 Dec the committed dex was built before the
    // sound work merged and was missing that whole queue while every name above was present, so
    // the test passed on a dex that no longer matched its sources. These three are the sound
    // queue's own names, none of which existed before it.
    'startSfxQueue', 'drainSfxQueue', 'ruu-sfxq',
    // The newest half, on the same principle: this one is the service name the language calls for
    // a fingerprint prompt, and a dex without it cannot answer a biometric request at all.
    'biometric',
  ];
  for (const s of need) assert.ok(found.has(s), `the dex must contain "${s}": rebuild with tools/build-wrapper.sh`);
  // The source must still implement them, or the strings above are left over from old code.
  assert.match(activity, /getStringExtra\("ruu_mode"\)/, 'the activity must read ruu_mode');
  assert.match(activity, /autorun\.txt/, 'the activity must read the autorun file');
  assert.match(activity, /setText\("3\. Run the program"\)/, 'the run button must still exist');
});

test('the shipped dex was built from the Java in the tree', () => {
  // This guard used to compare the dex's mtime with the newest .java mtime, and it could not
  // work: a git checkout stamps every file within the same second, so the comparison passed on
  // any fresh checkout whether or not the dex had been rebuilt. It never caught the defect it was
  // written for (a Java change that shipped the old dex). The digest below is a content hash of
  // the sources, recorded next to the dex by tools/build-wrapper.sh: a checkout cannot satisfy a
  // wrong one, and a single changed byte of Java breaks it immediately.
  const recorded = recordedDigest();
  assert.ok(recorded, 'compiler/backend/apk/wrapper/classes.dex.java-sha256 is missing: run bash tools/build-wrapper.sh');
  assert.equal(recorded, sourceDigest(),
    'the dex in the tree was built from different Java than the sources here: run bash tools/build-wrapper.sh');
  // The source must still implement what the strings above prove is in the dex.
  assert.match(activity, /getStringExtra\("ruu_mode"\)/, 'the activity must read ruu_mode');
});

test('a fresh build from the wrapper source produces a dex with the same shape', { timeout: 600000 }, (t) => {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || (existsSync('/tmp/apk/sdk') ? '/tmp/apk/sdk' : '');
  if (!sdk) return t.skip('no Android SDK here: set ANDROID_HOME to check this');
  const dir = mkdtempSync(join(tmpdir(), 'ruu-dex-'));
  try {
    const out = join(dir, 'classes.dex');
    const r = spawnSync('bash', [join(root, 'tools/build-wrapper.sh')], {
      encoding: 'utf8', cwd: root, env: { ...process.env, ANDROID_HOME: sdk, RUU_DEX_OUT: out },
    });
    const log = String(r.stdout) + String(r.stderr);
    if (r.status !== 0) {
      // Say why instead of passing quietly when the toolchain is missing.
      assert.match(log, /no Android SDK|no android\.jar|no d8|no Java compiler/,
        `build-wrapper failed: ${log.slice(-600)}`);
      return t.skip('no Java compiler, android.jar or d8 here');
    }
    const shipped = readFileSync(dexPath);
    const fresh = readFileSync(out);
    // What has to hold is the structure and the strings, not the bytes: d8's output is not
    // byte-stable across toolchain versions (the same Java built by a different JDK/d8 gave
    // 52540 B here and 52088 B on the CI runner, both correct), so a byte comparison is a
    // warning here, never a failure.
    assert.ok(fresh.length > 20000, `a fresh dex should not be tiny (got ${fresh.length} B)`);
    for (const [label, buf] of [['shipped', shipped], ['fresh', fresh]]) {
      assert.equal(buf.slice(0, 4).toString('latin1'), 'dex\n', `${label} dex magic`);
      assert.ok(buf.readUInt32LE(32) > 0, `${label} dex header: no string table size`);
      const found = strings(buf);
      for (const need of ['Ldev/ruu/app0/MainActivity;', 'Ldev/ruu/app0/Program;', 'ruu_mode', 'autorun.txt']) {
        assert.ok(found.has(need), `${label} dex must contain "${need}"`);
      }
    }
    if (!shipped.equals(fresh)) {
      t.diagnostic(`shipped classes.dex is ${shipped.length} B and a fresh build here is ${fresh.length} B; ` +
        'the bytes differ, which d8 does across toolchain versions. The structure and string checks above passed.');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
