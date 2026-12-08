// app_icon's rules, driven on a plain JVM from the same source the wrapper is built from: which
// package names are legal, where a dest may land, when a cached PNG is still good, the PNG header
// read that makes a cache hit answer with a real size, the reply line, and which cache entries a
// bounded cache drops.
//
// Why this shape: the failure these guard against is a cache that hands back a stale icon after an
// app update, a dest that writes outside the app's own directory, and a reply the program
// mis-parses - all of which look like "the icon feature is broken" on a phone, hours later.
//
// What is not proved here: that a real Drawable rasterises to the app's icon. That needs a device
// (AppIcons.java is the part that does, and tests/app_icon_channel.test.js covers the program's
// side of the same reply). Needs a Java compiler: javac on PATH, or RUU_ECJ=/path/ecj.jar.
// Skips when neither is available.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const app0 = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0');
const rule = join(app0, 'AppIcon.java');
const raster = join(app0, 'AppIcons.java');
const activity = join(app0, 'MainActivity.java');
const harness = join(root, 'tests/java/IconHarness.java');

const have = (cmd, args) => {
  try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; }
};
const javac = have('javac', ['-version']);
const ecjJar = [process.env.RUU_ECJ, '/tmp/apk/sdk/ecj.jar'].filter(Boolean).find((p) => existsSync(p));
const skip = javac || ecjJar ? false : 'needs a Java compiler (javac, or RUU_ECJ=/path/ecj.jar)';

test('app_icon: package names, dest paths, cache freshness, PNG size, reply line and eviction', { skip }, () => {
  // The rules have to live in the class the wrapper calls, not be restated in the activity: a second
  // copy of "which dest is legal" is exactly how the two drift apart.
  const act = readFileSync(activity, 'utf8');
  assert.match(act, /AppIcon\.packageOk\(/, 'the activity must validate the package through AppIcon');
  assert.match(act, /AppIcon\.destPath\(/, 'the activity must resolve dest through AppIcon');
  assert.match(act, /AppIcon\.cachePath\(/, 'the activity must build the cache path through AppIcon');
  assert.match(act, /AppIcon\.cacheFresh\(/, 'the activity must decide a cache hit through AppIcon');
  assert.match(act, /AppIcon\.pngSize\(/, 'the activity must read the size back from the PNG through AppIcon');
  assert.match(act, /AppIcon\.reply\(/, 'the activity must build the reply through AppIcon');
  assert.match(act, /pruneIcons\(/, 'the activity must prune the cache after a write, or it grows without end');
  assert.ok(!/cacheFresh\([^)]*\)\s*\|\|/.test(act), 'a second freshness rule in the activity would drift from AppIcon');
  // The rasteriser is the only place that names a Bitmap, so a device without an icon fails there
  // and not in the middle of the reply.
  const ras = readFileSync(raster, 'utf8');
  assert.match(ras, /Bitmap\.createBitmap\(/, 'AppIcons must draw into a bitmap');
  assert.match(ras, /CompressFormat\.PNG/, 'AppIcons must write PNG');
  assert.ok(!/AdaptiveIconDrawable/.test(ras.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n')),
    'AppIcons must not name an API-26-only class in code (a comment saying why is fine): a device below 26 would fail to load the file, and drawing the drawable PackageManager returns already composites an adaptive icon');
  assert.ok(!/android\./.test(readFileSync(rule, 'utf8')), 'AppIcon must stay free of android imports so it runs on a JVM');

  const out = mkdtempSync(join(tmpdir(), 'ruu-icon-'));
  const src = [rule, harness];
  const c = javac
    ? spawnSync('javac', ['-encoding', 'UTF-8', '-d', out, ...src], { encoding: 'utf8' })
    : spawnSync('java', ['-jar', ecjJar, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-d', out, ...src], { encoding: 'utf8' });
  assert.equal(c.status, 0, 'compile failed: ' + c.stdout + c.stderr);

  const r = spawnSync('java', ['-cp', out, 'dev.ruu.app0.IconHarness'], { encoding: 'utf8' });
  assert.equal(r.status, 0, 'harness failed:\n' + r.stdout + r.stderr);
  assert.ok(!/^FAIL/m.test(r.stdout), r.stdout);
  assert.ok(/^done$/m.test(r.stdout), r.stdout);
  for (const what of [
    'package-ok com.example',
    'package-ok a.b',
    'package-refused []',
    'package-refused [com.]',
    'package-refused [com..a]',
    'package-refused [com.exa mple]',
    'package-refused [com.example/..]',
    'package-refused [1com.example]',
    'package-refused [com.example|x]',
    'dest-files-prefix',
    'dest-space',
    'dest-refused [/etc/x]',
    'dest-refused [a/../b]',
    'dest-refused [a//b]',
    'cache-path',
    'fresh-empty-file',
    'fresh-older-than-app',
    'fresh-same-instant',
    'png-128',
    'png-zero-width',
    'png-bad-signature',
    'reply-line',
    'reply-spaced-path',
    'evict-none',
    'evict-count-one',
    'evict-bytes-one',
    'evict-keeps-just-written',
    'evict-tie-by-name',
  ]) {
    assert.match(r.stdout, new RegExp('^ok ' + what.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'm'), 'missing check: ' + what + '\n' + r.stdout);
  }
});
