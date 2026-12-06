import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

// The hardware surface, from the language side: for every capability Ruu can reach, this runs a
// real program against a stand-in wrapper that answers the exact strings MainActivity's handlers
// write, and checks two things a device run cannot check cheaply.
//
//  1. The request the wrapper receives. A wrong service name or a wrong payload shape is answered
//     "error unknown_service" by the stand-in, so it fails here instead of on a phone.
//  2. The program's reading of the reply. A reply the program mis-parses is a failure that looks
//     like a hardware fault on a device ("the sensor did not work"), and costs an hour there.
//
// What this does not prove: that the phone has the hardware, that the platform grants the call, or
// that a reading is accurate. Those are the device script's job (tools/device-tests-bridge.sh),
// and docs/ANDROID_PLATFORM.md says for each capability which of the two proved it.

const zig = llvmInternals.findZig();
const opts = { skip: !zig && 'Zig unavailable' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-surface-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const PROGRAM = `import channel;

fn main() {
  match channel::sensor_watch("mag", 10) { Ok(n) => { print("watch " + n); } Err(e) => { print("watch err " + e.code + " " + e.message); } }
  match channel::sensor_read("mag") { Ok(v) => { print("read " + v); } Err(e) => { print("read err " + e.code + " " + e.message); } }
  match channel::sensor_stop("mag") { Ok(v) => { print("stop " + v); } Err(e) => { print("stop err " + e.code + " " + e.message); } }
  match channel::camera_open(640, 480) { Ok(v) => { print("camopen " + v); } Err(e) => { print("camopen err " + e.code + " " + e.message); } }
  match channel::camera_seq() { Ok(v) => { print("camseq " + v); } Err(e) => { print("camseq err " + e.code + " " + e.message); } }
  match channel::camera_close() { Ok(v) => { print("camclose " + v); } Err(e) => { print("camclose err " + e.code + " " + e.message); } }
  match channel::gps() { Ok(v) => { print("gps " + v); } Err(e) => { print("gps err " + e.code + " " + e.message); } }
  match channel::record_start("files/rec.m4a", 3000) { Ok(b) => { print("recstart ok"); } Err(e) => { print("recstart err " + e.code + " " + e.message); } }
  match channel::record_stop() { Ok(n) => { print("recstop " + to_string(n)); } Err(e) => { print("recstop err " + e.code + " " + e.message); } }
  match channel::vibrate(200) { Ok(n) => { print("vibrate " + to_string(n)); } Err(e) => { print("vibrate err " + e.code + " " + e.message); } }
  match channel::vibrate_stop() { Ok(b) => { print("vibstop ok"); } Err(e) => { print("vibstop err " + e.code + " " + e.message); } }
  match channel::battery() { Ok(b) => { print("battery " + to_string(b.level) + " " + b.plugged); } Err(e) => { print("battery err " + e.code + " " + e.message); } }
  match channel::net() { Ok(n) => { print("net " + n.kind); } Err(e) => { print("net err " + e.code + " " + e.message); } }
  match channel::clipboard_set("hello surface") { Ok(v) => { print("clipset " + v); } Err(e) => { print("clipset err " + e.code + " " + e.message); } }
  match channel::clipboard_get() { Ok(v) => { print("clipget " + v); } Err(e) => { print("clipget err " + e.code + " " + e.message); } }
  match channel::notify("surface", "posted by the host test") { Ok(v) => { print("notify " + v); } Err(e) => { print("notify err " + e.code + " " + e.message); } }
  match channel::pick("image/*") { Ok(v) => { print("pick " + v); } Err(e) => { print("pick err " + e.code + " " + e.message); } }
  match channel::torch(true) { Ok(b) => { print("torch on"); } Err(e) => { print("torch err " + e.code + " " + e.message); } }
  match channel::immersive(true) { Ok(b) => { print("immersive on"); } Err(e) => { print("immersive err " + e.code + " " + e.message); } }
  match channel::media("playpause") { Ok(v) => { print("media " + v); } Err(e) => { print("media err " + e.code + " " + e.message); } }
  match channel::job_service() { Ok(v) => { print("jobsvc " + v); } Err(e) => { print("jobsvc err " + e.code + " " + e.message); } }
  match channel::biometric_state() { Ok(v) => { print("bio state " + v); } Err(e) => { print("bio err " + e.code + " " + e.message); } }
  match channel::biometric_request(7, "Unlock", "the test") { Ok(v) => { print("bio request " + v); } Err(e) => { print("bio err " + e.code + " " + e.message); } }
}
`;

// The replies MainActivity writes, copied from its handlers. Each key is the request without its
// id, so a service name or payload that drifts away from the wrapper's dispatch is not answered
// and the program sees channel::<service> unknown_service.
const REPLIES = {
  'sensor_watch mag|10': 'ok AK09918 Magnetometer',
  'sensor read mag': 'ok 21 -6 -38',
  'sensor_stop mag': 'ok stopped mag 4',
  'camera open 640 480': 'ok 640 480 90',
  'camera seq': 'ok 3 9 120',
  'camera close': 'ok closed',
  'gps': 'ok 30500000 31200000 12 900',
  'rec start|files/rec.m4a|3000': 'ok recording files/rec.m4a',
  'rec stop': 'ok stopped 4096',
  'vibrate 200': 'ok vibrated 200',
  'vibrate stop': 'ok stopped',
  'battery': 'ok level=87 charging=1 plugged=usb',
  'net': 'ok connected=1 kind=wifi metered=0',
  'clipset hello surface': 'ok set',
  'clipget': 'ok hello surface',
  'notify surface|posted by the host test': 'ok 4711',
  'pick image/*': 'ok launched',
  'torch on': 'ok on',
  'immersive on': 'ok on',
  'media playpause': 'ok dispatched playpause',
  'jobsvc': 'ok permission=android.permission.BIND_JOB_SERVICE exported=1 process=dev.ruu.bridgedevice',
  'biometric state': 'ok unavailable',
  'biometric request|7|Unlock|the test': 'ok unavailable',
};

function runWithReplies(name, replies, program = PROGRAM) {
  const d = join(dir, name);
  spawnSync('mkdir', ['-p', d]);
  writeFileSync(join(d, 'p.ruu'), program);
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

test('every hardware capability is reachable from Ruu and reads the wrapper\'s reply', opts, () => {
  const lines = runWithReplies('good', REPLIES);
  assert.deepEqual(lines, [
    'watch AK09918 Magnetometer',
    'read 21 -6 -38',
    'stop stopped mag 4',
    'camopen 640 480 90',
    'camseq 3 9 120',
    'camclose closed',
    'gps 30500000 31200000 12 900',
    'recstart ok',
    'recstop 4096',
    'vibrate 200',
    'vibstop ok',
    'battery 87 usb',
    'net wifi',
    'clipset set',
    'clipget hello surface',
    'notify 4711',
    'pick launched',
    'torch on',
    'immersive on',
    'media dispatched playpause',
    'jobsvc permission=android.permission.BIND_JOB_SERVICE exported=1 process=dev.ruu.bridgedevice',
    'bio state unavailable',
    'bio request unavailable',
  ]);
});

// The magnetometer is the kind this lane added, and the one a wrong name would silently break: a
// program asking for "magnetometer" or "magnetic" must be refused by the wrapper, not answered.
test('a sensor kind the wrapper does not have is an error naming the request', opts, () => {
  const program = `import channel;

fn main() {
  match channel::sensor_watch("magnetometer", 10) {
    Ok(n) => { print("watch " + n); }
    Err(e) => { print("err " + e.code + " " + e.message); }
  }
}
`;
  const lines = runWithReplies('badkind', REPLIES, program);
  assert.deepEqual(lines, ['err channel::sensor_watch unknown_service']);
});

// A capability that is refused on the device (a permission not granted, no vibrator, no fix yet)
// has to arrive as an error the program can branch on, not as a zero reading.
test('a refusal from the wrapper is an error, never a value', opts, () => {
  const refused = {
    ...REPLIES,
    'sensor read mag': 'error no_sample_yet mag',
    'rec start|files/rec.m4a|3000': 'error perm_denied',
    'vibrate 200': 'error no_vibrator',
    'gps': 'error unavailable',
    'clipget': 'error empty',
  };
  const lines = runWithReplies('refused', refused);
  assert.equal(lines[1], 'read err channel::sensor no_sample_yet mag');
  assert.equal(lines[7], 'recstart err channel::rec perm_denied');
  assert.equal(lines[9], 'vibrate err channel::vibrate no_vibrator');
  assert.equal(lines[6], 'gps err channel::gps unavailable');
  assert.equal(lines[14], 'clipget err channel::clipget empty');
});

// The other direction, from the language: every service channel.ruu calls has to be in SERVICES, or
// a program reaches something the build does not admit to having - which is exactly how rec and
// share_file were invisible. A channel function naming a service the wrapper never lists is either
// a typo (it would answer unknown_service on a device) or a service that is not advertised.
test('every service the language calls is advertised by the wrapper', () => {
  const channel = readFileSync(join(process.cwd(), 'compiler/stdruu/channel.ruu'), 'utf8');
  const java = readFileSync(join(process.cwd(), 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java'), 'utf8');
  const m = java.match(/static final String SERVICES =([\s\S]*?);/);
  assert.ok(m, 'SERVICES was not found in MainActivity.java');
  const listed = new Set((m[1].match(/"[^"]*"/g) || []).join(' ').replace(/"/g, '').split(/\s+/).filter(Boolean));

  const called = new Set([...channel.matchAll(/call\("([^"]+)"/g)].map((x) => x[1]));
  assert.ok(called.size >= 20, `only ${called.size} services were found: the scan has stopped matching channel.ruu`);
  const missing = [...called].filter((svc) => !listed.has(svc)).sort();
  assert.deepEqual(missing, [], `called by the language but not advertised in SERVICES: ${missing.join(', ')}`);
});

// SERVICES is what `version` reports, so it is how a device run learns which wrapper it is talking
// to. A service with a handler that is not in the list is invisible there: the script cannot ask
// whether this build has the mic, and a build that lost it answers every question plausibly. This
// caught rec and share_file missing from the list while both had handlers.
test('every service with a handler is advertised in SERVICES', () => {
  const java = readFileSync(join(process.cwd(), 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java'), 'utf8');
  const m = java.match(/static final String SERVICES =([\s\S]*?);/);
  assert.ok(m, 'SERVICES was not found in MainActivity.java');
  const listed = new Set((m[1].match(/"[^"]*"/g) || []).join(' ').replace(/"/g, '').split(/\s+/).filter(Boolean));
  const handled = new Set([...java.matchAll(/svc\.equals\("([^"]+)"\)/g)].map((x) => x[1]));
  assert.ok(handled.size >= 30, `only ${handled.size} handlers were found: the scan has stopped matching the source`);
  const missing = [...handled].filter((s) => !listed.has(s)).sort();
  assert.deepEqual(missing, [], `handled but not advertised in SERVICES: ${missing.join(', ')}`);

  // And the eleven this lane owns are named, so a rename shows up as a failure here.
  for (const svc of ['sensor_watch', 'sensor', 'sensor_stop', 'camera', 'gps', 'rec', 'vibrate',
    'battery', 'net', 'clipset', 'clipget', 'notify', 'pick', 'torch', 'immersive', 'media', 'jobsvc', 'biometric']) {
    assert.ok(listed.has(svc), `${svc} is used by the language but is not in SERVICES, so a program cannot reach it`);
  }
});
