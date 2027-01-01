// THE SAVE DIALOG'S TREE, KEPT. tools/device-tests-bridge.sh's save_document stage dumps the dialog
// with uiautomator, reads it once to look for a Save node, and threw the file away - so when the
// stage skipped on "carries no node labelled Save", the dump that said what the dialog DOES carry
// went with it and the question could only be asked again, on another day, from nothing.
//
// keep_ui_dump keeps it beside the picture and prints every label into the job log. This runs the
// SHIPPED helper - extracted from the script at test time - against a fake adb, because a diagnostic
// that has never been seen to produce its artefact is the same class of thing as an assertion that
// has never been seen to fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bridge = join(root, 'tools', 'device-tests-bridge.sh');
const dir = mkdtempSync(join(tmpdir(), 'ruu-ui-dump-'));
const bin = join(dir, 'bin');
mkdirSync(bin, { recursive: true });

function extract(name) {
  const src = readFileSync(bridge, 'utf8');
  const m = new RegExp(`^${name}\\(\\) \\{[\\s\\S]*?\\n\\}`, 'm').exec(src);
  assert.ok(m, `${name}() is not in tools/device-tests-bridge.sh: the diagnostic has been removed or renamed, and this test cannot pass by finding nothing`);
  return m[0];
}
const FUNC = join(dir, 'fn.sh');
writeFileSync(FUNC, ['say() { printf \'%s\\n\' "$*"; }', extract('keep_ui_dump')].join('\n') + '\n');

const DIALOG = '<?xml version="1.0" encoding="UTF-8"?><hierarchy rotation="0">'
  + '<node text="ruu-device-test.txt" resource-id="com.google.android.documentsui:id/file_name" bounds="[40,300][900,380]" />'
  + '<node text="" content-desc="More options" resource-id="com.google.android.documentsui:id/more" bounds="[900,80][1000,180]" />'
  + '<node text="SAVE" resource-id="android:id/button1" bounds="[700,1500][1000,1600]" />'
  + '</hierarchy>';

function runKeepDump({ dump }) {
  const logFile = join(dir, `ui-${Math.random().toString(36).slice(2)}.xml`);
  writeFileSync(logFile, dump);
  const adb = join(bin, 'adb');
  // `adb shell cat /sdcard/ui.xml` prints the file; `adb shell uiautomator dump` prints nothing.
  writeFileSync(adb, `#!/bin/sh\ncase "$*" in *cat*) cat ${JSON.stringify(logFile)} ;; *) exit 0 ;; esac\n`);
  chmodSync(adb, 0o755);
  const out = mkdtempSync(join(dir, 'out-'));
  const script = join(dir, 'run.sh');
  writeFileSync(script, ['set -u', `OUT=${JSON.stringify(out)}`, `ADB=${JSON.stringify(adb)}`, `source ${JSON.stringify(FUNC)}`, 'keep_ui_dump save-dialog'].join('\n') + '\n');
  const r = spawnSync('bash', [script], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}`, outDir: out };
}

test('the dialog tree is kept beside the picture and its labels are printed', () => {
  const r = runKeepDump({ dump: DIALOG });
  assert.equal(r.status, 0, `keep_ui_dump failed: ${r.out}`);
  const xml = join(r.outDir, 'save-dialog.xml');
  assert.ok(existsSync(xml), `no save-dialog.xml in ${r.outDir}: ${r.out}`);
  assert.match(readFileSync(xml, 'utf8'), /android:id\/button1/, 'the kept tree has to be the dialog, not an empty document');
  const labels = join(r.outDir, 'save-dialog-labels.txt');
  assert.ok(existsSync(labels), `no save-dialog-labels.txt in ${r.outDir}`);
  const text = readFileSync(labels, 'utf8');
  assert.match(text, /text="SAVE"/);
  assert.match(text, /content-desc="More options"/);
  assert.match(text, /resource-id="com\.google\.android\.documentsui:id\/file_name"/);
  // AND INTO THE JOB LOG, so a reader of the run does not have to download anything.
  assert.match(r.out, /text="SAVE"/, `the labels did not reach the log: ${r.out}`);
  assert.match(r.out, /ui dump save-dialog: \d+ bytes at .*save-dialog\.xml/, `the log has to name the artefact: ${r.out}`);
});

test('an empty dump is said out loud and never fails the stage', () => {
  const r = runKeepDump({ dump: '' });
  assert.equal(r.status, 0, `a diagnostic must not fail a stage: ${r.out}`);
  assert.match(r.out, /uiautomator wrote nothing, so there is no tree to keep/, `the log has to say the dump was empty: ${r.out}`);
});

test('the dump is taken on every path of save_document, before anything is tapped', () => {
  const src = readFileSync(bridge, 'utf8');
  const call = src.indexOf('keep_ui_dump save-dialog');
  const tap = src.indexOf('tap_text "ruu-device-test.txt"');
  const shotLine = src.indexOf('shot save-dialog');
  assert.ok(call > 0, 'save_document no longer keeps the dialog tree');
  assert.ok(shotLine > 0 && shotLine < call, 'the tree has to be taken after the picture, so the two name the same moment');
  assert.ok(tap > call, 'the tree has to be taken before the tap, so a pass and a skip are answered by the same artefact');
});
