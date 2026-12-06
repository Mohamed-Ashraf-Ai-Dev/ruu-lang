import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeManifest } from '../compiler/backend/apk/axml.js';
import { writeManifestPb } from '../compiler/backend/apk/proto.js';
import { channelUses, wrapperNeeds } from '../compiler/backend/apk/build_android.js';
import { walk, resMap } from './helpers/axml-read.mjs';

// Regression tests for the wrapper's manifest components. Three device failures motivate them:
//  - a receiver declared with no class in the dex never fires, and nothing at install time says so;
//  - a receiver declared without android:exported is refused by Android 12+ at install;
//  - a service advertised in the manifest that the dex cannot start fails at the first call.
// These read the binary XML the builder really produces, not a source file, so a change to the
// encoder that drops an element or an attribute fails here instead of on a phone.

const dir = mkdtempSync(join(tmpdir(), 'ruu-alarm-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const spec = {
  pkg: 'dev.ruu.spec', versionCode: 7, versionName: '1.0', label: 'Spec',
  iconResId: 0, themeResId: 0x0103012a,
  permissions: ['android.permission.INTERNET', 'android.permission.RECEIVE_BOOT_COMPLETED'],
  activity: 'dev.ruu.app0.MainActivity',
  receivers: [
    { name: 'dev.ruu.app0.AlarmReceiver', exported: false, actions: ['dev.ruu.app0.ALARM_FIRE'] },
    { name: 'dev.ruu.app0.BootReceiver', exported: true, actions: ['android.intent.action.BOOT_COMPLETED'] },
  ],
  services: [{ name: 'dev.ruu.app0.WorkService', exported: false, foregroundServiceType: 1 }],
};

test('the APK manifest declares the wrapper receivers with exported and their actions', () => {
  const els = walk(writeManifest(spec));
  const names = els.map((e) => e.name);
  assert.ok(names.includes('manifest'));
  const receivers = els.filter((e) => e.name === 'receiver');
  assert.equal(receivers.length, 2, 'both wrapper receivers must be declared');
  const alarm = receivers.find((r) => r.attrs.name.raw === 'dev.ruu.app0.AlarmReceiver');
  const boot = receivers.find((r) => r.attrs.name.raw === 'dev.ruu.app0.BootReceiver');
  assert.ok(alarm, 'AlarmReceiver must be declared by class name');
  assert.ok(boot, 'BootReceiver must be declared by class name');
  // android:exported is a bool: 0 for false, -1 (0xffffffff) for true. A receiver without the
  // attribute at all is refused by Android 12+ at install, so assert the type too.
  assert.equal(alarm.attrs.exported.type, 0x12, 'AlarmReceiver exported must be an int bool');
  assert.equal(alarm.attrs.exported.data, 0, 'AlarmReceiver must not be exported');
  assert.equal(boot.attrs.exported.data, 0xffffffff, 'BootReceiver must be exported to receive BOOT_COMPLETED');
  const actions = els.filter((e) => e.name === 'action').map((e) => e.attrs.name.raw);
  assert.ok(actions.includes('dev.ruu.app0.ALARM_FIRE'));
  assert.ok(actions.includes('android.intent.action.BOOT_COMPLETED'));
  // The alarm receiver's action must sit inside its own receiver, not the boot one.
  const bootIdx = els.indexOf(boot), alarmIdx = els.indexOf(alarm);
  const bootFilter = els.slice(bootIdx, bootIdx + 4).filter((e) => e.name === 'action')[0];
  const alarmFilter = els.slice(alarmIdx, alarmIdx + 4).filter((e) => e.name === 'action')[0];
  assert.equal(bootFilter.attrs.name.raw, 'android.intent.action.BOOT_COMPLETED');
  assert.equal(alarmFilter.attrs.name.raw, 'dev.ruu.app0.ALARM_FIRE');
});

test('the APK manifest declares services with their foreground type, and every permission asked for', () => {
  const els = walk(writeManifest(spec));
  const svc = els.find((e) => e.name === 'service');
  assert.ok(svc, 'a declared service must reach the manifest');
  assert.equal(svc.attrs.name.raw, 'dev.ruu.app0.WorkService');
  assert.equal(svc.attrs.foregroundServiceType.data, 1);
  const perms = els.filter((e) => e.name === 'uses-permission').map((e) => e.attrs.name.raw);
  assert.deepEqual(perms, spec.permissions);
});

test('a service carries the permission the platform checks before it binds it', () => {
  // JobScheduler refuses to schedule a job whose service does not require BIND_JOB_SERVICE, and it
  // reads that from android:permission in the parsed manifest. The encoder never wrote the
  // attribute, so a service whose spec carried the permission shipped without it and the job was
  // refused at schedule time with the process dying on the spot.
  const withPerm = {
    ...spec,
    services: [{ name: 'dev.ruu.app0.RuuJobService', exported: false, permission: 'android.permission.BIND_JOB_SERVICE' }],
  };
  const els = walk(writeManifest(withPerm));
  const svc = els.find((e) => e.name === 'service');
  assert.ok(svc, 'the service must reach the manifest');
  assert.equal(svc.attrs.permission && svc.attrs.permission.raw, 'android.permission.BIND_JOB_SERVICE',
    'the service must declare the permission its spec asked for');
  // The AAB has to carry it too: a bundle that drops it ships a service nobody can schedule.
  const pb = writeManifestPb({ ...withPerm, minSdk: 24, targetSdk: 35 });
  assert.ok(pb.includes(Buffer.from('android.permission.BIND_JOB_SERVICE', 'utf8')),
    'the AAB manifest must carry the service permission');
});

test('the AAB manifest declares the same receivers and services', () => {
  const pb = writeManifestPb({ ...spec, minSdk: 24, targetSdk: 35 });
  for (const s of ['dev.ruu.app0.AlarmReceiver', 'dev.ruu.app0.BootReceiver', 'dev.ruu.app0.WorkService',
    'dev.ruu.app0.ALARM_FIRE', 'android.intent.action.BOOT_COMPLETED', 'foregroundServiceType']) {
    assert.ok(pb.includes(Buffer.from(s, 'utf8')), `the AAB manifest must contain ${s}`);
  }
});

test('the wrapper dex really contains the classes the manifest declares', () => {
  const dex = fileURLToPath(new URL('../compiler/backend/apk/wrapper/classes.dex', import.meta.url));
  assert.ok(existsSync(dex), 'the wrapper dex must exist: the APK builder copies it byte for byte');
  const buf = readFileSync(dex);
  for (const s of ['Ldev/ruu/app0/AlarmReceiver;', 'Ldev/ruu/app0/BootReceiver;', 'Ldev/ruu/app0/AlarmStore;',
    'Ldev/ruu/app0/Alarms;', 'Ldev/ruu/app0/Notifier;', 'alarms.txt', 'ruu_alarm']) {
    assert.ok(buf.includes(Buffer.from(s, 'utf8')), `the dex must contain ${s}: a manifest class missing from the dex never fires`);
  }
});

test('permissions follow usage: a program that never calls the channel gets none of them', () => {
  const none = wrapperNeeds(channelUses(new Map()));
  assert.deepEqual(none.permissions, [], 'no channel calls must mean no platform permissions');
  assert.deepEqual(none.receivers, [], 'no channel calls must mean no wrapper receivers');
  assert.deepEqual(none.services, []);
});

test('an alarm program gets exactly the alarm permissions and both receivers', () => {
  const needs = wrapperNeeds(new Set(['alarm_set']));
  assert.deepEqual(needs.permissions, [
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.RECEIVE_BOOT_COMPLETED',
    'android.permission.SCHEDULE_EXACT_ALARM',
    'android.permission.USE_FULL_SCREEN_INTENT',
  ]);
  assert.deepEqual(needs.receivers.map((r) => r.name).sort(),
    ['dev.ruu.app0.AlarmReceiver', 'dev.ruu.app0.BootReceiver']);
  // A calculator's manifest must not carry an alarm permission, and an alarm app's must.
  assert.ok(!wrapperNeeds(new Set(['vibrate'])).permissions.includes('android.permission.SCHEDULE_EXACT_ALARM'));
  assert.deepEqual(wrapperNeeds(new Set(['wake_acquire'])).permissions, ['android.permission.WAKE_LOCK']);
  assert.deepEqual(wrapperNeeds(new Set(['vibrate_pattern'])).permissions, ['android.permission.VIBRATE']);
  assert.deepEqual(wrapperNeeds(new Set(['notify'])).permissions, ['android.permission.POST_NOTIFICATIONS']);
});

test('the usage scan reads the program, not the module that implements the channel', () => {
  // channel.ruu defines every one of these names, so if the scan counted it, every app would need
  // every permission. It must count only the program's own sources.
  const channelModule = fileURLToPath(new URL('../compiler/stdruu/channel.ruu', import.meta.url));
  assert.deepEqual([...channelUses(new Map([['channel', { file: channelModule }]]))], [],
    'the stdruu channel module must not count as a use');
  const app = join(dir, 'uses-alarm.ruu');
  writeFileSync(app, 'import channel;\nfn main() { channel::alarm_set(1, "a", "t", "b"); }\n');
  assert.deepEqual([...channelUses(new Map([['app', { file: app }]]))], ['alarm_set']);
  const commented = join(dir, 'comments-only.ruu');
  writeFileSync(commented, '// channel::alarm_set(1, "a", "t", "b")\nfn main() { print("channel::alarm_set"); }\n');
  assert.deepEqual([...channelUses(new Map([['app', { file: commented }]]))], [],
    'a name inside a comment or a string is not a call');
});

test('the build passes the derived needs to both manifest encoders', () => {
  const src = readFileSync(fileURLToPath(new URL('../compiler/backend/apk/build_android.js', import.meta.url)), 'utf8');
  // The channels the program can reach are read once and used twice: for the components the manifest
  // needs, and for the implicit intents <queries> has to cover.
  assert.match(src, /const used = channelUses\(programModules\);/);
  assert.match(src, /const needs = wrapperNeeds\(used\);/);
  assert.match(src, /channels: \[\.\.\.used\]/);
  // The components the scan derives reach the spec through mergeComponents, which is what keeps a
  // project's own receivers from shadowing the wrapper's (a hand-written JobService without
  // BIND_JOB_SERVICE used to ship unable to schedule). Asserting the old one-line form would have
  // been asserting a line that no longer exists - and it was failing for exactly that reason.
  // The widget's receiver joins the wrapper's own list before mergeComponents, because its meta-data
  // resource id is assigned while the resource table is written; it still reaches the spec through
  // mergeComponents, so a project cannot shadow it either.
  assert.match(src, /receivers: mergeComponents\(\[\.\.\.\(needs\.receivers \|\| \[\]\), \.\.\.\(widgetOn \? \[widgetReceiver\(widgetIds\.info\)\] : \[\]\)\], projectReceivers, 'receiver'\)/);
  assert.match(src, /services: mergeComponents\(needs\.services, projectServices, 'service'\)/);
  // The two facts that are not components: the share filter and the launch mode that keeps a share
  // or a shortcut on the running activity.
  assert.match(src, /receiveShare: needs\.shareIn/);
  assert.match(src, /singleTop: needs\.singleTop/);
});

// ---- the platform capabilities added on 6 December -------------------------------------------
//
// Eight of the ten classes the audit named are built here: an inbound share, continuous location,
// video playback, text to speech, contacts, SMS, biometric-gated keys and dynamic app shortcuts.
// Push notifications (FCM) and home-screen widgets are not, and docs/ANDROID_PLATFORM.md says why
// with the evidence. These tests are the manifest and dex half of the proof; the Java decisions are
// exercised on a JVM by tests/capabilities_host.test.js and the platform calls need a device.

test('a program that reads a share declares the ACTION_SEND filter, with a mimeType the platform can read', () => {
  const buf = writeManifest({ ...spec, receiveShare: true, launchMode: 1 });
  const els = walk(buf);
  const actions = els.filter((e) => e.name === 'action').map((e) => e.attrs.name.raw);
  assert.ok(actions.includes('android.intent.action.SEND'), 'the activity must declare ACTION_SEND');
  const cats = els.filter((e) => e.name === 'category').map((e) => e.attrs.name.raw);
  assert.ok(cats.includes('android.intent.category.DEFAULT'), 'without DEFAULT the system will not start it');
  const data = els.find((e) => e.name === 'data' && e.attrs.mimeType);
  assert.ok(data, 'the share filter must carry a <data android:mimeType> element');
  assert.equal(data.attrs.mimeType.raw, 'text/plain');
  // PackageParser identifies an attribute by its resource id, and this one was written with a name
  // and no id: the <queries> entries for share, camcap and pick were dead in the APK while the AAB
  // carried the id. The value being right is not the test; the id being there is.
  const ids = resMap(buf);
  assert.equal(ids[data.attrs.mimeType.nameIdx], 0x01010026,
    'android:mimeType must carry its resource id, or the filter matches nothing');
  // singleTop: a share that arrives while the app is open must reach onNewIntent, not start a
  // second copy of the program with its own state.
  const act = els.find((e) => e.name === 'activity');
  assert.equal(act.attrs.launchMode && act.attrs.launchMode.data, 1, 'the activity must be singleTop');
  // The AAB has to carry the same filter: one project, two outputs.
  const pb = writeManifestPb({ ...spec, receiveShare: true, launchMode: 1, minSdk: 24, targetSdk: 35 });
  for (const s2 of ['android.intent.action.SEND', 'android.intent.category.DEFAULT', 'text/plain']) {
    assert.ok(pb.includes(Buffer.from(s2, 'utf8')), `the AAB manifest must carry ${s2}`);
  }
});

test('an app that never reads a share does not advertise that it takes one', () => {
  const els = walk(writeManifest(spec));
  const actions = els.filter((e) => e.name === 'action').map((e) => e.attrs.name.raw);
  assert.ok(!actions.includes('android.intent.action.SEND'),
    'a share filter on an app that never reads one puts it in every share sheet for nothing');
  const act = els.find((e) => e.name === 'activity');
  assert.equal(act.attrs.launchMode, undefined, 'and it keeps the platform default launch mode');
});

test('each capability declares exactly what it needs, and nothing more', () => {
  // The point of the table: a calculator must not ask for the contact list, and an app that only
  // draws must not ask for SMS. Each row is the whole manifest consequence of one Ruu function.
  assert.deepEqual(wrapperNeeds(new Set(['loc_watch'])), {
    permissions: ['android.permission.ACCESS_COARSE_LOCATION', 'android.permission.ACCESS_FINE_LOCATION'],
    receivers: [], services: [], shareIn: false, singleTop: false,
  });
  assert.deepEqual(wrapperNeeds(new Set(['contacts_find'])).permissions, ['android.permission.READ_CONTACTS']);
  assert.deepEqual(wrapperNeeds(new Set(['sms_send'])).permissions, ['android.permission.SEND_SMS']);
  assert.deepEqual(wrapperNeeds(new Set(['sms_inbox'])).permissions, ['android.permission.READ_SMS']);
  // A share needs no permission at all: the filter is the declaration, plus singleTop so the share
  // reaches the running program.
  const share = wrapperNeeds(new Set(['share_seq']));
  assert.deepEqual(share.permissions, [], 'reading a share needs no permission');
  assert.equal(share.shareIn, true);
  assert.equal(share.singleTop, true);
  // A dynamic shortcut needs no permission either, and the same launch mode.
  const shortcut = wrapperNeeds(new Set(['shortcut_set']));
  assert.deepEqual(shortcut.permissions, []);
  assert.equal(shortcut.shareIn, false, 'a shortcut app does not advertise a share filter');
  assert.equal(shortcut.singleTop, true);
  // The capabilities with no manifest consequence at all still resolve, and add nothing.
  for (const fn of ['video_play', 'speak', 'biokey_seal', 'loc_read', 'share_text']) {
    assert.deepEqual(wrapperNeeds(new Set([fn])), {
      permissions: [], receivers: [], services: [], shareIn: false, singleTop: false,
    }, `${fn} must not change the manifest`);
  }
});

test('the scan finds the capability calls in a program, and only in a program', () => {
  const app = join(dir, 'uses-caps.ruu');
  writeFileSync(app, 'import channel;\nfn main() { channel::loc_watch(1000, 0); channel::share_seq(); }\n');
  assert.deepEqual([...channelUses(new Map([['app', { file: app }]]))].sort(), ['loc_watch', 'share_seq']);
  const commented = join(dir, 'caps-comments.ruu');
  writeFileSync(commented, '// channel::sms_send("1", "x")\nfn main() { print("channel::contacts_find"); }\n');
  assert.deepEqual([...channelUses(new Map([['app', { file: commented }]]))], [],
    'a name inside a comment or a string is not a call');
});

test('the wrapper dex carries the classes and service names the capabilities need', () => {
  const buf = readFileSync(fileURLToPath(new URL('../compiler/backend/apk/wrapper/classes.dex', import.meta.url)));
  for (const s of ['Ldev/ruu/app0/Inbound;', 'Ldev/ruu/app0/LocFix;', 'Ldev/ruu/app0/VideoSource;',
    'Ldev/ruu/app0/Speech;', 'Ldev/ruu/app0/ContactList;', 'Ldev/ruu/app0/SmsText;',
    'Ldev/ruu/app0/BioKeyFile;', 'Ldev/ruu/app0/ShortcutSpec;']) {
    assert.ok(buf.includes(Buffer.from(s, 'utf8')), `the dex must contain ${s}: rebuild with tools/build-wrapper.sh`);
  }
  // The files and services the calls actually reach. A dex without these answers bad_op for every
  // one of the eight, which is the failure that looks like a program bug from the outside.
  const strings = new Set();
  let cur = '';
  for (const b of buf) {
    if (b >= 0x20 && b < 0x7f) cur += String.fromCharCode(b);
    else { if (cur.length >= 4) strings.add(cur); cur = ''; }
  }
  for (const s of ['share_in.txt', 'loc.txt', 'contacts.txt', 'sms_inbox.txt', 'shortcut.txt', 'biokey', 'ruu-tts', 'ruu-contacts', 'ruu-sms']) {
    assert.ok(strings.has(s), `the dex must contain "${s}"`);
  }
});
