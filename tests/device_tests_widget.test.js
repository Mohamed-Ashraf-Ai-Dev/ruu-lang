// tools/device-tests-widget.sh against a stand-in adb. What is under test is the SCRIPT: that it
// passes a device where the system registered the provider and the text reached the file the provider
// reads, and that it FAILS when the system does not know the package - the case where the widget was
// built and never registered, which no host row can see.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PREFIX = '12-17 16:02:11.123  1234  1234 I ruu     : ';
const lines = (arr) => arr.map((l) => PREFIX + l).join('\n');

const GOOD = lines(['set=0', 'state=0', 'stored=ruu-probe-widget']);
const BADTEXT = lines(['set=0', 'state=0', 'stored=something-else']);

const STUB = `#!/bin/sh
mode="\${FAKE_MODE:-good}"
case "$*" in
  "shell pm path "*) echo "package:/data/app/~~x==/dev.ruu.widgetprobe-y==/base.apk" ;;
  "shell getprop "*) echo 34 ;;
  "logcat -c") : ;;
  "logcat -d -s ruu:I")
    case "$mode" in
      badtext) printf '%s\\n' '${BADTEXT.replace(/\n/g, "' '")}' ;;
      *) printf '%s\\n' '${GOOD.replace(/\n/g, "' '")}' ;;
    esac ;;
  "shell dumpsys appwidget")
    case "$mode" in
      no-registry) echo "No appwidgets" ;;
      empty) : ;;
      *) printf '%s\\n' 'Providers:' '  AppWidgetProviderInfo {provider=ComponentInfo{dev.ruu.widgetprobe/dev.ruu.app0.RuuWidgetProvider}}' ;;
    esac ;;
  *) : ;;
esac
exit 0
`;

function run(mode, extraEnv = {}) {
  const d = mkdtempSync(join(tmpdir(), `ruu-wg-${mode}-`));
  const bin = join(d, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'adb'), STUB);
  chmodSync(join(bin, 'adb'), 0o755);
  const r = spawnSync('bash', [join(root, 'tools/device-tests-widget.sh')], {
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_MODE: mode,
      RUU_DEVICE_PACKAGE: 'dev.ruu.widgetprobe',
      RUU_DEVICE_OUT: join(d, 'evidence'),
      RUU_WAIT_S: '2',
      ...extraEnv,
    },
    encoding: 'utf8',
  });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

test('a device where the provider is registered and the text reached its file passes, four assertions', () => {
  const r = run('good');
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /PASS: files\/widget_text\.txt holds the text the program set/);
  assert.match(r.stdout, /PASS: the system's widget registry names a provider for dev\.ruu\.widgetprobe/);
  assert.match(r.stdout, /== 4 assertions, 0 failed, 0 skipped, 0 unproven/);
});

test('a package the system does not list is a FAIL - the widget was built and never registered', () => {
  const r = run('no-registry');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: dumpsys appwidget does not name dev\.ruu\.widgetprobe/);
});

test('a file that does not hold the text the program set is a FAIL', () => {
  const r = run('badtext');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: files\/widget_text\.txt holds 'something-else'/);
});

test('an image whose dumpsys cannot answer is UNPROVEN, not green', () => {
  const r = run('empty');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /UNPROVEN dumpsys appwidget answered nothing/);
});

test('a run pointed at another example skips instead of asserting about a program it did not drive', () => {
  const r = run('good', { RUU_DEVICE_PACKAGE: 'dev.ruu.bridgedevice' });
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /SKIP:? dev.ruu.bridgedevice is not dev.ruu.widgetprobe/);
});
