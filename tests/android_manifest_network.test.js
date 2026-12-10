// The network capability a program's own sources ask for, and what the manifest declares for it.
//
// Two silent failures are what this pins down. A program that reaches the network without INTERNET
// gets a SecurityException on the phone, at the first call, with nothing at build time to show for
// it. A program that holds a socket in the background without the foreground service starts nothing
// and is killed with the screen off, also in silence. Both are decided by a source scan, so the scan
// is what is tested here, not the permission table (that is android_manifest_permissions.test.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeManifest } from '../compiler/backend/apk/axml.js';
import {
  channelUses, manifestPermissions, networkUses, wrapperNeeds, SERVICE_WORK,
} from '../compiler/backend/apk/build_android.js';
import { walk } from './helpers/axml-read.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-net-scan-'));

// The functions that put a socket in the program: the direct primitive, and the two older http
// entry points that predate it. One name is enough for INTERNET.
const NET_FNS = [
  'android::https', 'android::https_with_timeout',
  'android::ws_open', 'android::ws_open_headers', 'android::ws_send', 'android::ws_send_bytes',
  'android::ws_recv', 'android::ws_close',
  'android::http_get', 'android::http_post', 'net::http_get',
];

let n = 0;
function modulesFor(source) {
  const file = join(dir, `m${n++}.ruu`);
  writeFileSync(file, source);
  return new Map([['app', { file }]]);
}

const SPEC = {
  pkg: 'dev.ruu.net', versionCode: 1, versionName: '1.0', label: 'Net',
  permissions: [], activity: 'dev.ruu.app0.MainActivity',
};

test('INTERNET follows the functions the program itself names', () => {
  // A program that draws and prints asks for nothing: the whole point of deriving it.
  assert.equal(networkUses(modulesFor('import androidapi;\nfn main() { print("hi"); }\n')), false);

  for (const fn of NET_FNS) {
    const src = `import android;\nfn main() { let x = ${fn}; }\n`;
    assert.equal(networkUses(modulesFor(src)), true, `${fn} needs INTERNET`);
  }

  // A mention in a comment is not a call. The scan blanks comments and strings first, so an example
  // in a doc comment does not make a program ask for the network.
  const commented = 'import android;\n// let r = android::https("GET", url, "", "")?;\nfn main() { }\n';
  assert.equal(networkUses(modulesFor(commented)), false, 'a comment is not a call');

  // stdruu defines every one of these names, so scanning it would report every program as online.
  // The module that implements the primitive is skipped, and only the program's own files count.
  assert.equal(networkUses(new Map([['android', { file: join(root, 'compiler/stdruu/android.ruu') }]])), false);
});

test('the manifest carries INTERNET once, when the scan says so', () => {
  const quiet = manifestPermissions([], [], false);
  assert.deepEqual(quiet, [], 'nothing added for a program that does not call the network');

  const online = manifestPermissions([], [], true);
  assert.deepEqual(online, ['android.permission.INTERNET']);

  // A project that asked for it itself keeps one copy, not two.
  const asked = manifestPermissions(['android.permission.INTERNET'], [], true);
  assert.deepEqual(asked, ['android.permission.INTERNET']);

  const buf = writeManifest({ ...SPEC, permissions: online });
  const ups = walk(buf).filter((e) => e.name === 'uses-permission');
  assert.equal(ups.length, 1);
  assert.equal(ups[0].attrs.name.raw, 'android.permission.INTERNET');
  assert.equal(ups[0].attrs.name.type, 0x03, 'a string attribute, not a reference');
});

test('a program that holds a socket in the background gets the foreground service', () => {
  const held = channelUses(modulesFor('import android;\nfn main() { let ok = android::net_hold("chat", "connected"); }\n'));
  assert.ok(held.has('net_hold'), 'android::net_hold is seen by the scan');
  const need = wrapperNeeds(held);
  assert.deepEqual([...need.permissions].sort(), [
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
    // The hold is the only path that asks WorkService to take a partial wake lock, and acquire()
    // without this permission throws SecurityException: a device run showed the service starting
    // and the lock throwing, which is a hold that does not survive the screen.
    'android.permission.WAKE_LOCK',
  ]);
  assert.deepEqual(need.services, [SERVICE_WORK], 'the wrapper foreground service is declared');

  // Releasing the hold is not holding it: a program that only drops a hold it never took asks for
  // nothing, and starting the service on release alone would be a permission it cannot use.
  const released = channelUses(modulesFor('import android;\nfn main() { let ok = android::net_release(); }\n'));
  assert.equal(released.has('net_hold'), false);
  assert.deepEqual(wrapperNeeds(released).services, []);

  // The channel path is unchanged: a program that calls channel::fsvc_start still gets the same set.
  const channel = channelUses(modulesFor('import channel;\nfn main() { let ok = channel::fsvc_start("t", "b"); }\n'));
  assert.ok(channel.has('fsvc_start'));
  assert.deepEqual(wrapperNeeds(channel).services, [SERVICE_WORK]);
});
