// The system font probe (tests/fontprobe/probe.ruu) on the host, against fixture directories.
// The probe is what tools/emu.sh runs on the emulator to learn whether an app uid can stat and
// read /system/fonts; here FONTPROBE_DIR points it at a temp directory so the program's own
// logic is proven before it is trusted with a device answer: PASS needs a readable CJK
// collection ('ttcf') and a readable plain font, and every other state must say FAIL and exit 1.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const app = join(root, 'tests', 'fontprobe', 'probe.ruu');
const work = mkdtempSync(join(tmpdir(), 'ruu-fontprobe-'));
test.after(() => rmSync(work, { recursive: true, force: true }));

let built = null;
function build() {
  if (built) return built;
  const out = join(work, 'build');
  const b = spawnSync('node', [join(root, 'bin', 'ruu.js'), 'build', app, '--backend=llvm', '--cap=env', '--fs-open', `--out=${out}`], { encoding: 'utf8', env: process.env, cwd: root, timeout: 180000 });
  assert.equal(b.status, 0, b.stderr + b.stdout);
  built = join(out, 'program');
  return built;
}

function run(files) {
  const dir = mkdtempSync(join(work, 'fonts-'));
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(dir, name), bytes);
  const r = spawnSync(build(), [], { encoding: 'utf8', env: { ...process.env, FONTPROBE_DIR: dir }, timeout: 60000 });
  return { dir, r, out: r.stdout };
}

const ttc = Buffer.concat([Buffer.from('ttcf'), Buffer.alloc(60)]);
const ttf = Buffer.concat([Buffer.from([0, 1, 0, 0]), Buffer.alloc(60)]);

test('PASS: a readable CJK collection and a readable plain font', () => {
  const { r, out } = run({ 'NotoSansCJK-Regular.ttc': ttc, 'Roboto-Regular.ttf': ttf });
  assert.equal(r.status, 0, out + r.stderr);
  assert.match(out, /fontprobe dir count=2 cjk=NotoSansCJK-Regular\.ttc, first_ttf=Roboto-Regular\.ttf/);
  assert.match(out, /fontprobe read .*NotoSansCJK-Regular\.ttc head=74746366 len=64/);
  assert.match(out, /fontprobe PASS ttc=74746366 ttf=00010000/);
});

test('FAIL: no CJK collection in the directory', () => {
  const { r, out } = run({ 'Roboto-Regular.ttf': ttf });
  assert.notEqual(r.status, 0, out);
  assert.match(out, /fontprobe file .*NotoSansCJK-Regular\.ttc exists=false is_file=false/);
  assert.match(out, /fontprobe FAIL ttc unreadable/);
  assert.doesNotMatch(out, /fontprobe PASS/);
});

test('FAIL: a CJK collection that exists but cannot be read', (t) => {
  if (process.getuid && process.getuid() === 0) { t.skip('root reads everything'); return; }
  const { dir, r: _r } = run({ 'NotoSansCJK-Regular.ttc': ttc, 'Roboto-Regular.ttf': ttf });
  chmodSync(join(dir, 'NotoSansCJK-Regular.ttc'), 0o000);
  const r = spawnSync(build(), [], { encoding: 'utf8', env: { ...process.env, FONTPROBE_DIR: dir }, timeout: 60000 });
  assert.notEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /fontprobe read-error .*NotoSansCJK-Regular\.ttc/);
  assert.match(r.stdout, /fontprobe FAIL ttc unreadable/);
});

test('FAIL: the directory itself is missing', () => {
  const r = spawnSync(build(), [], { encoding: 'utf8', env: { ...process.env, FONTPROBE_DIR: join(work, 'nope') }, timeout: 60000 });
  assert.notEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /fontprobe FAIL list /);
});
