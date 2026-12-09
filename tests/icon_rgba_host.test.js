// app_icon_rgba's byte layout, measured on a plain JVM from the wrapper's own source.
//
// The Android surface can plot a pixel and cannot decode a PNG, so the shape this call writes is the
// whole feature: RGBA8, row-major, top-down, no padding, exactly w*h*4 bytes. None of that shows in a
// diff of the source, and a swapped channel or a bottom-up row reaches the phone as a wrong or
// upside-down icon, so it is asserted here against a picture whose four quadrants are four different
// colours.
//
// The platform is stood in for (tests/icon_stubs: Bitmap, Canvas, Drawable, PackageManager). What this
// does not prove is that a real Drawable rasterises the way the stub does; that is the device run's.
// It proves the buffer AppIcons writes from whatever the platform drew.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const javaDir = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0');
const stubs = join(root, 'tests/icon_stubs');

function walkJava(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walkJava(join(dir, e.name)) : [join(dir, e.name)]))
    .filter((f) => f.endsWith('.java'))
    .sort();
}

const sources = [
  join(javaDir, 'AppIcon.java'),
  join(javaDir, 'AppIcons.java'),
  join(root, 'tests/bridge/IconRgbaHarness.java'),
  ...walkJava(stubs),
];

const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).status === 0;

function compiler() {
  if (has('javac')) return { cmd: 'javac', args: [] };
  const ecj = process.env.RUU_ECJ || '';
  if (ecj && existsSync(ecj) && has('java')) return { cmd: 'java', args: ['-jar', ecj] };
  return null;
}

test('app_icon_rgba writes RGBA8 rows top-down with no padding', { timeout: 180000 }, (t) => {
  const cc = compiler();
  if (!cc) return t.skip('no javac and no RUU_ECJ jar here: set one to run the icon RGBA harness');
  const out = mkdtempSync(join(tmpdir(), 'ruu-iconrgba-'));
  try {
    const build = spawnSync(cc.cmd, [
      ...cc.args, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-nowarn', '-d', out, ...sources,
    ], { encoding: 'utf8' });
    assert.equal(build.status, 0, `compiling the icon RGBA harness failed:\n${build.stdout}${build.stderr}`);
    const run = spawnSync('java', ['-Xmx192m', '-cp', out, 'dev.ruu.app0.IconRgbaHarness'], { encoding: 'utf8' });
    const log = String(run.stdout) + String(run.stderr);
    const last = log.trim().split('\n').pop();
    assert.equal(run.status, 0, `the icon RGBA harness failed (status ${run.status}):\n${log.slice(-2500)}`);
    assert.match(last, /^pass=\d+ fail=0$/, `the harness must end with pass=N fail=0, got "${last}"`);
    assert.match(log, /PASS {2}the file is exactly w\*h\*4 bytes {2}-> {2}65536/);
    assert.match(log, /PASS {2}top-left pixel is RGBA red {2}-> {2}ff0000ff/);
    assert.match(log, /PASS {2}bottom-right pixel is RGBA white {2}-> {2}ffffffff/);
    assert.match(log, /PASS {2}an unknown package is no_package {2}-> {2}no_package/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
