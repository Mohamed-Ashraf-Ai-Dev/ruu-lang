// The APK builder copies compiler/backend/apk/wrapper/classes.dex into every APK byte for byte,
// so that dex IS the wrapper. A Java change that is not followed by tools/build-wrapper.sh ships
// nothing: an emulator run showed the report gate and no autorun marker for any mode while the
// Java source did have the autorun branch, because the dex in the tree was older than the source.
// These two tests keep the dex and the Java from drifting apart again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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
  ];
  for (const s of need) assert.ok(found.has(s), `the dex must contain "${s}": rebuild with tools/build-wrapper.sh`);
  // The source must still implement them, or the strings above are left over from old code.
  assert.match(activity, /getStringExtra\("ruu_mode"\)/, 'the activity must read ruu_mode');
  assert.match(activity, /autorun\.txt/, 'the activity must read the autorun file');
  assert.match(activity, /setText\("3\. Run the program"\)/, 'the run button must still exist');
});

test('the shipped dex is what the Java in the tree builds', { timeout: 600000 }, (t) => {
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
    assert.ok(fresh.length > 20000, `a fresh dex should not be tiny (got ${fresh.length} B)`);
    assert.equal(shipped.equals(fresh), true,
      `compiler/backend/apk/wrapper/classes.dex (${shipped.length} B) does not match a fresh build ` +
      `(${fresh.length} B): the wrapper source and the shipped dex disagree. Run bash tools/build-wrapper.sh.`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
