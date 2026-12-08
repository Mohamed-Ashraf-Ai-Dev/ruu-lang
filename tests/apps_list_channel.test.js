// apps_list from the program's side: one call, one file, 719 rows, and the two numbers that say
// whether the list is complete.
//
// The program here is the real compiler's output, run against a stand-in wrapper that answers the
// reply line MainActivity writes while files/apps.txt holds the rows AppList.file writes. The rows
// are generated with the same escaping rules (Inbound.esc: %, space, newline, CR, tab, pipe), so a
// label that would break a row is in the fixture.
//
// What this does not prove: that PackageManager returns 719 packages, that the platform honours
// QUERY_ALL_PACKAGES, or how long the wrapper takes on a phone. The parse cost measured below is the
// program's side of the exchange on this host.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
import { writeManifest } from '../compiler/backend/apk/axml.js';
import { writeManifestPb } from '../compiler/backend/apk/proto.js';
import { channelUses, wrapperNeeds } from '../compiler/backend/apk/build_android.js';
import { walk } from './helpers/axml-read.mjs';

const zig = llvmInternals.findZig();
const opts = { skip: !zig && 'Zig unavailable' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-appslist-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// Inbound.esc, in JS: the same six escapes, in the same order.
const esc = (s) => s.replace(/%/g, '%25').replace(/ /g, '%20').replace(/\n/g, '%0A')
  .replace(/\r/g, '%0D').replace(/\t/g, '%09').replace(/\|/g, '%7C');

function rowOf(i, label) {
  const sys = i % 10 === 0 ? '1' : '0';
  return [esc(`com.example.app${i}`), esc(label), esc(`/data/app/com.example.app${i}/base.apk`),
    String(1000 + i), esc(`1.0.${i}`), String(i), '35', String(1700000000000 + i), sys].join('|');
}

function appsFile(rows, total) {
  return `${rows.length} ${total}\n${rows.join('\n')}${rows.length ? '\n' : ''}`;
}

const PROGRAM = `import channel;

fn main() {
  match channel::apps_list() {
    Ok(a) => {
      print("rows " + to_string(a.rows) + " total " + to_string(a.total) + " start " + to_string(a.start) + " next " + to_string(a.next) + " items " + to_string((a.items.len()) as int64));
      if a.items.len() > 0 {
        let f = a.items[0];
        print("first " + f.pkg + " " + f.label + " " + f.source_dir + " " + to_string(f.bytes) + " " + f.version_name + " " + to_string(f.version_code) + " " + to_string(f.target_sdk) + " " + to_string(f.first_install_ms) + " " + to_string(f.system));
        let l = a.items[a.items.len() - 1];
        print("last " + l.pkg + " " + to_string(l.system));
      }
      var sys: int64 = 0;
      var bytes: int64 = 0;
      var i: uint64 = 0;
      while i < a.items.len() {
        if a.items[i].system { sys += 1; }
        bytes += a.items[i].bytes;
        i += 1;
      }
      print("system " + to_string(sys) + " bytes " + to_string(bytes));
    }
    Err(e) => { print("err " + e.code + " " + e.message); }
  }
}
`;

function buildAndRun(name, reply, appsText, from = '0', program = PROGRAM) {
  const d = join(dir, name);
  spawnSync('mkdir', ['-p', d]);
  writeFileSync(join(d, 'p.ruu'), program);
  if (appsText !== null) writeFileSync(join(d, 'apps.txt'), appsText);
  const mapFile = join(d, 'replies.json');
  writeFileSync(mapFile, JSON.stringify({ [`apps_list ${from}`]: reply }));
  const b = spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), 'build', 'p.ruu',
    '--backend=llvm', '--cap=env', '--fs-open', '--out=out'], { encoding: 'utf8', cwd: d, env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  assert.equal(b.status, 0, b.stderr + b.stdout);
  const p = spawn(process.execPath, [join(process.cwd(), 'tests/fixtures/chan_reply_map.mjs'), d, mapFile, '30000'], { stdio: 'ignore' });
  try {
    const t0 = process.hrtime.bigint();
    const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', cwd: d, env: { ...process.env, GFX_DIR: d } });
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    assert.equal(r.status, 0, r.stderr);
    return { lines: r.stdout.trim().split('\n'), ms };
  } finally { p.kill(); }
}

test('apps_list: 719 packages in one call, and the program reads every field back', opts, () => {
  const rows = [];
  for (let i = 0; i < 719; i++) rows.push(rowOf(i, i === 0 ? 'A|B App' : `App ${i}`));
  const text = appsFile(rows, 719);
  const { lines, ms } = buildAndRun('full', 'ok n=719 total=719 start=0 next=719', text);
  // 719 * 1000 + (0 + 1 + ... + 718) and one system app in every ten.
  assert.deepEqual(lines, [
    'rows 719 total 719 start 0 next 719 items 719',
    'first com.example.app0 A|B App /data/app/com.example.app0/base.apk 1000 1.0.0 0 35 1700000000000 true',
    'last com.example.app718 false',
    'system 72 bytes 977121',
  ]);
  // The parse is the program's own work on this host; the number is reported, not claimed for a phone.
  console.log(`# apps_list: 719 rows (${(text.length / 1024).toFixed(1)} KB) parsed by the program in ${ms.toFixed(0)} ms on the host`);
  assert.ok(ms < 10000, `parsing 719 rows took ${ms.toFixed(0)} ms, which is past the point a call like this is usable`);
});

test('apps_list: a cut list says so with rows < total, and a bad reply is a protocol error', opts, () => {
  const rows = [];
  for (let i = 0; i < 700; i++) rows.push(rowOf(i, `App ${i}`));
  // A cut page that says where the next one starts: the program can finish the list instead of only
  // being told it is incomplete.
  const cut = buildAndRun('cut', 'ok n=700 total=800 start=0 next=700', appsFile(rows, 800));
  assert.equal(cut.lines[0], 'rows 700 total 800 start 0 next 700 items 700', 'a partial list must not read as a complete one');
  // The continuation the reply makes possible: the program asks for the page after 700 and gets the
  // last 100 rows with next == total, so it knows it is done.
  const PAGED = PROGRAM.replace('channel::apps_list()', 'channel::apps_list_from(700)');
  const last = buildAndRun('last', 'ok n=100 total=800 start=700 next=800', appsFile(rows.slice(0, 100), 800), '700', PAGED);
  assert.equal(last.lines[0], 'rows 100 total 800 start 700 next 800 items 100', 'the last page must say there is no more');
  assert.equal(last.lines[3], 'system 10 bytes 104950', 'the last page read the wrong rows');
  assert.equal(cut.lines[2], 'last com.example.app699 false');
  assert.equal(cut.lines[3], 'system 70 bytes 944650');

  // A reply that is not the "n=<rows> total=<total>" line is a protocol failure, never an empty list
  // that reads like a device with no apps on it.
  const bad = buildAndRun('bad', 'ok bogus', appsFile([], 0), '0');
  assert.deepEqual(bad.lines, ['err channel::protocol unexpected apps_list reply: bogus']);
});

test('app_apk: the program gets a path and a byte count, and the error words come back', opts, () => {
  const APK_PROGRAM = `import channel;

fn main() {
  match channel::app_apk("com.example.app", "") {
    Ok(t) => { print("apk " + t); }
    Err(e) => { print("err " + e.code + " " + e.message); }
  }
  match channel::app_apk("com.example.missing", "out/x.apk") {
    Ok(t) => { print("apk " + t); }
    Err(e) => { print("err " + e.code + " " + e.message); }
  }
  match channel::app_apk("com.example.huge", "out/huge.apk") {
    Ok(t) => { print("apk " + t); }
    Err(e) => { print("err " + e.code + " " + e.message); }
  }
}
`;
  const d = join(dir, 'apk');
  spawnSync('mkdir', ['-p', d]);
  writeFileSync(join(d, 'p.ruu'), APK_PROGRAM);
  const mapFile = join(d, 'replies.json');
  writeFileSync(mapFile, JSON.stringify({
    'app_apk com.example.app|': 'ok apks/com.example.app.apk 7654321',
    'app_apk com.example.missing|out/x.apk': 'error no_package',
    'app_apk com.example.huge|out/huge.apk': 'error too_big 536870912',
  }));
  const b = spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), 'build', 'p.ruu',
    '--backend=llvm', '--cap=env', '--fs-open', '--out=out'], { encoding: 'utf8', cwd: d, env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  assert.equal(b.status, 0, b.stderr + b.stdout);
  const p = spawn(process.execPath, [join(process.cwd(), 'tests/fixtures/chan_reply_map.mjs'), d, mapFile, '30000'], { stdio: 'ignore' });
  try {
    const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', cwd: d, env: { ...process.env, GFX_DIR: d } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.stdout.trim().split('\n'), [
      'apk apks/com.example.app.apk 7654321',
      'err channel::app_apk no_package',
      'err channel::app_apk too_big 536870912',
    ]);
  } finally { p.kill(); }
});

test('apps_list asks for QUERY_ALL_PACKAGES and nothing else', () => {
  const needs = wrapperNeeds(new Set(['apps_list']));
  assert.deepEqual(needs.permissions, ['android.permission.QUERY_ALL_PACKAGES']);
  // app_apk reads the same package list, so it needs the same declaration.
  assert.deepEqual(wrapperNeeds(new Set(['app_apk'])).permissions, ['android.permission.QUERY_ALL_PACKAGES']);
  assert.deepEqual(needs.receivers, []);
  assert.deepEqual(needs.services, []);

  const app = join(dir, 'uses-apps.ruu');
  writeFileSync(app, 'import channel;\nfn main() { channel::apps_list(); }\n');
  assert.deepEqual([...channelUses(new Map([['app', { file: app }]]))], ['apps_list']);

  const spec = {
    pkg: 'dev.ruu.spec', versionCode: 7, versionName: '1.0', label: 'Spec',
    iconResId: 0, themeResId: 0x0103012a,
    permissions: needs.permissions,
    activity: 'dev.ruu.app0.MainActivity',
    channels: ['apps_list'],
  };
  const perms = walk(writeManifest(spec)).filter((e) => e.name === 'uses-permission').map((e) => e.attrs.name.raw);
  assert.deepEqual(perms, ['android.permission.QUERY_ALL_PACKAGES']);
  const pb = writeManifestPb({ ...spec, minSdk: 24, targetSdk: 35 });
  assert.ok(pb.includes(Buffer.from('android.permission.QUERY_ALL_PACKAGES', 'utf8')), 'the AAB must carry the same permission');
});
