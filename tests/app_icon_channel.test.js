// app_icon from the program's side, in two halves.
//
//  1. A real Ruu program, built with the real compiler, calls channel::app_icon against a stand-in
//     wrapper that answers the exact strings MainActivity's handler writes. That pins the request
//     the wrapper receives ("app_icon <pkg>|<dest>") and the program's reading of the reply - a path
//     may contain spaces, so the three numbers are read from the right, and a reply that does not
//     parse must fail as channel::protocol rather than as a zero-size icon.
//  2. The manifest: on API 30+ an icon extractor cannot see the packages it draws unless the build
//     declares the launcher intent in <queries>, so a program that calls app_icon must get that
//     element from both writers, and a program that does not must get none.
//
// What this does not prove: that a real icon rasterises on a device (that is AppIcons.java, and it
// needs a phone), or that the platform honours the <queries> declaration on the device's own API
// level. Both are unproven until someone runs the APK.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
import { writeManifest } from '../compiler/backend/apk/axml.js';
import { writeManifestPb } from '../compiler/backend/apk/proto.js';
import { channelUses } from '../compiler/backend/apk/build_android.js';
import { queryIntents, CHANNEL_INTENTS } from '../compiler/backend/apk/manifest-attrs.js';
import { walk } from './helpers/axml-read.mjs';

const zig = llvmInternals.findZig();
const opts = { skip: !zig && 'Zig unavailable' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-appicon-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const PROGRAM = `import channel;

fn show(pkg: string, dest: string) {
  match channel::app_icon(pkg, dest) {
    Ok(i) => { print("icon " + i.path + " " + to_string(i.w) + "x" + to_string(i.h) + " " + to_string(i.bytes)); }
    Err(e) => { print("err " + e.code + " " + e.message); }
  }
}

fn main() {
  show("com.example.one", "icons/one.png");
  show("com.example.two", "");
  show("com.example.space", "my icons/a b.png");
  show("com.example.missing", "icons/missing.png");
  show("bad name", "icons/x.png");
  show("com.example.truncated", "icons/t.png");
}
`;

// The replies MainActivity writes, copied from iconReply: "ok <path> <w> <h> <bytes>" or an error
// word. A service name or payload shape that drifts from the wrapper's dispatch is not answered, and
// the program then sees channel::app_icon unknown_service.
const REPLIES = {
  'app_icon com.example.one|icons/one.png': 'ok icons/one.png 128 128 4321',
  'app_icon com.example.two|': 'ok icons/com.example.two.png 128 128 2048',
  'app_icon com.example.space|my icons/a b.png': 'ok my icons/a b.png 128 128 999',
  'app_icon com.example.missing|icons/missing.png': 'error no_package',
  'app_icon bad name|icons/x.png': 'error bad_payload',
  'app_icon com.example.truncated|icons/t.png': 'ok 128 128',
};

function runWithReplies(name, replies) {
  const d = join(dir, name);
  spawnSync('mkdir', ['-p', d]);
  writeFileSync(join(d, 'p.ruu'), PROGRAM);
  const mapFile = join(d, 'replies.json');
  writeFileSync(mapFile, JSON.stringify(replies));
  const b = spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), 'build', 'p.ruu',
    '--backend=llvm', '--cap=env', '--fs-open', '--out=out'], { encoding: 'utf8', cwd: d, env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  assert.equal(b.status, 0, b.stderr + b.stdout);
  const p = spawn(process.execPath, [join(process.cwd(), 'tests/fixtures/chan_reply_map.mjs'), d, mapFile, '20000'], { stdio: 'ignore' });
  try {
    const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', cwd: d, env: { ...process.env, GFX_DIR: d } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim().split('\n');
  } finally { p.kill(); }
}

test('app_icon: the wrapper gets the request it expects and the program reads path, size and bytes', opts, () => {
  const lines = runWithReplies('good', REPLIES);
  assert.deepEqual(lines, [
    'icon icons/one.png 128x128 4321',
    // An empty dest is the wrapper's own cache path, which is what a list of every app should ask
    // for: no copy, one file per package.
    'icon icons/com.example.two.png 128x128 2048',
    // A path with spaces still answers: the three numbers are last, so the path is read from the
    // left and the numbers from the right.
    'icon my icons/a b.png 128x128 999',
    'err channel::app_icon no_package',
    // The wrapper refuses a package name it cannot use, and the program branches on the word.
    'err channel::app_icon bad_payload',
    // A reply with no path is a protocol failure, never an icon of size 0.
    'err channel::protocol unexpected app_icon reply: 128 128',
  ]);
});

test('app_icon: a refused icon is an error the program can branch on, never a path', opts, () => {
  const refused = {
    ...REPLIES,
    'app_icon com.example.one|icons/one.png': 'error no_icon',
    'app_icon com.example.two|': 'error no_file',
  };
  const lines = runWithReplies('refused', refused);
  assert.equal(lines[0], 'err channel::app_icon no_icon');
  assert.equal(lines[1], 'err channel::app_icon no_file');
});

// The visibility half. Without this element every package is invisible on API 30+ and the icon of
// every app comes back as the platform default, which looks exactly like a rasteriser bug.
test('a program that calls app_icon declares the launcher query in both manifests', () => {
  assert.deepEqual(CHANNEL_INTENTS.app_icon, [
    { action: 'android.intent.action.MAIN', category: 'android.intent.category.LAUNCHER' },
  ]);
  assert.deepEqual(queryIntents(['app_icon']), CHANNEL_INTENTS.app_icon);
  assert.deepEqual(queryIntents(['gps']), [], 'a program that does not read icons must not ask for them');

  const app = join(dir, 'uses-icon.ruu');
  writeFileSync(app, 'import channel;\nfn main() { channel::app_icon("com.example", "icons/a.png"); }\n');
  const used = channelUses(new Map([['app', { file: app }]]));
  assert.deepEqual([...used], ['app_icon'], 'the source scan must see the call');
  assert.deepEqual(queryIntents([...used]), CHANNEL_INTENTS.app_icon);

  const spec = {
    pkg: 'dev.ruu.spec', versionCode: 7, versionName: '1.0', label: 'Spec',
    iconResId: 0, themeResId: 0x0103012a,
    permissions: ['android.permission.INTERNET'],
    activity: 'dev.ruu.app0.MainActivity',
    channels: ['app_icon'],
  };
  const els = walk(writeManifest(spec));
  const q = els.findIndex((e) => e.name === 'queries');
  assert.ok(q >= 0, 'the APK manifest must have a <queries> element');
  const intent = els.findIndex((e, i) => i > q && e.name === 'intent');
  assert.ok(intent > q, '<queries> must contain an <intent>');
  const action = els.slice(intent, intent + 3).find((e) => e.name === 'action');
  const category = els.slice(intent, intent + 4).find((e) => e.name === 'category');
  assert.equal(action && action.attrs.name.raw, 'android.intent.action.MAIN');
  assert.equal(category && category.attrs.name.raw, 'android.intent.category.LAUNCHER',
    'without the category the intent matches every app with a MAIN activity, not the ones with a launcher icon');

  // The AAB writer reads the same table, so the two artifacts cannot disagree about visibility.
  const pb = writeManifestPb({ ...spec, minSdk: 24, targetSdk: 35 });
  for (const s of ['android.intent.action.MAIN', 'android.intent.category.LAUNCHER']) {
    assert.ok(pb.includes(Buffer.from(s, 'utf8')), `the AAB manifest must carry ${s}`);
  }
  // And an app that does not read icons carries neither, so the narrower app stays narrower.
  const plain = walk(writeManifest({ ...spec, channels: ['gps'] }));
  assert.ok(!plain.some((e) => e.name === 'queries'), 'an app that does not read icons must not declare <queries>');
});

// The language side has to reach a service the wrapper advertises, and the reply parser has to be
// the one tested above: asserted on the sources because both are one-line facts.
test('the language function exists and names the wrapper service', () => {
  const channel = readFileSync(join(process.cwd(), 'compiler/stdruu/channel.ruu'), 'utf8');
  assert.match(channel, /pub fn app_icon\(pkg: string, dest: string\) -> Result<Icon>/, 'app_icon must be in the channel module');
  assert.match(channel, /call\("app_icon", pkg \+ "\|" \+ dest, \d+\)/, 'app_icon must call the app_icon service with pkg|dest');
  const java = readFileSync(join(process.cwd(), 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java'), 'utf8');
  assert.match(java, /if \(svc\.equals\("app_icon"\)\)/, 'the wrapper must dispatch app_icon');
  assert.match(java, /AppIcon\.reply\(destRel, wh\[0\], wh\[1\], bytes\)/, 'the reply must be built by AppIcon.reply');
});
