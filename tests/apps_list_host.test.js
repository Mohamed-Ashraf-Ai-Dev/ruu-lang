// apps_list's file format, driven on a plain JVM from the same source the wrapper is built from: the
// row layout, the escaping a label needs, the header that carries "rows" and "total", and the two
// caps that keep a 719-package answer from becoming an unbounded one.
//
// Why the caps are tested: the failure they guard against is a program that believes it has the
// whole device list when it has the first 4096 rows, or a file bridge handed a megabyte. The header's
// two numbers are the only signal a program gets, so they are asserted here rather than assumed.
//
// What is not proved here: that PackageManager returns the packages, or that a real label loads. That
// needs a device. Needs a Java compiler: javac on PATH, or RUU_ECJ=/path/ecj.jar. Skips otherwise.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const app0 = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0');
const list = join(app0, 'AppList.java');
const apk = join(app0, 'AppApk.java');
const esc = join(app0, 'Inbound.java');
const activity = join(app0, 'MainActivity.java');
const harness = join(root, 'tests/java/AppListHarness.java');

const have = (cmd, args) => {
  try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; }
};
const javac = have('javac', ['-version']);
const ecjJar = [process.env.RUU_ECJ, '/tmp/apk/sdk/ecj.jar'].filter(Boolean).find((p) => existsSync(p));
const skip = javac || ecjJar ? false : 'needs a Java compiler (javac, or RUU_ECJ=/path/ecj.jar)';

test('apps_list: row format, escaping, the rows/total header and both caps', { skip }, () => {
  const act = readFileSync(activity, 'utf8');
  // One PackageManager call for the list, and the file format from the tested class: a second copy
  // of the row layout inside the activity is how the two drift apart.
  assert.match(act, /getInstalledPackages\(0\)/, 'the list must come from one getInstalledPackages call');
  assert.match(act, /AppList\.file\(/, 'the file must be built by AppList');
  assert.match(act, /AppList\.reply\(/, 'the reply must be built by AppList');
  assert.match(act, /AppApk\.reply\(/, 'the APK reply must be built by AppApk');
  assert.ok(!/getInstalledPackages\([^)]*\)[\s\S]{0,400}getInstalledPackages\(/.test(act),
    'a second getInstalledPackages call would double the cost of the one call this exists to make');
  assert.ok(!/android\./.test(readFileSync(list, 'utf8')), 'AppList must stay free of android imports so it runs on a JVM');

  const out = mkdtempSync(join(tmpdir(), 'ruu-applist-'));
  const icon = join(app0, 'AppIcon.java');
  const src = [esc, icon, list, apk, harness];
  const c = javac
    ? spawnSync('javac', ['-encoding', 'UTF-8', '-d', out, ...src], { encoding: 'utf8' })
    : spawnSync('java', ['-jar', ecjJar, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-d', out, ...src], { encoding: 'utf8' });
  assert.equal(c.status, 0, 'compile failed: ' + c.stdout + c.stderr);

  const r = spawnSync('java', ['-cp', out, 'dev.ruu.app0.AppListHarness'], { encoding: 'utf8' });
  assert.equal(r.status, 0, 'harness failed:\n' + r.stdout + r.stderr);
  assert.ok(!/^FAIL/m.test(r.stdout), r.stdout);
  assert.ok(/^done$/m.test(r.stdout), r.stdout);
  for (const what of [
    'header', 'row-fields', 'row-order', 'count', 'total', 'rows', 'reply', 'reply-page', 'empty', 'empty-counts',
    'escape-no-extra-lines', 'escape-pipe', 'escape-pipe-text', 'escape-newline-text',
    'escape-percent-text', 'escape-agrees-with-unesc',
    'cap-rows', 'cap-rows-rows', 'cap-rows-total', 'cap-bytes', 'cap-bytes-partial', 'cap-bytes-total',
    'ragged-skipped', 'apk-default-dest', 'apk-reply', 'apk-cap', 'apk-dest-refused',
  ]) {
    assert.match(r.stdout, new RegExp('^ok ' + what + '$', 'm'), 'missing check: ' + what + '\n' + r.stdout);
  }
});
