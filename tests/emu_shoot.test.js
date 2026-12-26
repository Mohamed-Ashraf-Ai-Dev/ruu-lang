// tools/emu.sh's shoot() takes the picture every device stage shows for itself. It used to capture
// whatever was on the device; run 51923963070 photographed the launcher after the app had died and
// filed it as the frame of a resize. These tests take the function as the script defines it and
// drive it with a stub adb, so the refusal cannot be edited away without a red.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, mkdirSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = readFileSync(join(root, 'tools/emu.sh'), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'ruu-shoot-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function extract(name) {
  const start = script.indexOf(`\n${name}() {`);
  assert.ok(start >= 0, `${name}() must exist in tools/emu.sh`);
  const end = script.indexOf('\n}\n', start);
  assert.ok(end > start, `${name}() must be a complete function`);
  return script.slice(start + 1, end + 3);
}

// The picture the stub device hands back: a flat two-colour frame, which png_ok accepts.
function appFrame(path) {
  const w = 8, h = 8;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = 200; raw[o + 1] = 210; raw[o + 2] = 220;
    }
  }
  const crcTable = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let crc = 0xffffffff;
    for (const b of buf) crc = crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, body) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
    const t = Buffer.from(type, 'ascii');
    const c = Buffer.alloc(4); c.writeUInt32BE(crc32(Buffer.concat([t, body])));
    return Buffer.concat([len, t, body, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  writeFileSync(path, Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]));
}

// One run of shoot() against a stub adb whose pidof answers what the test says.
function runShoot(pid) {
  const d = mkdtempSync(join(dir, 'r-'));
  const shots = join(d, 'shots');
  mkdirSync(shots);
  const frame = join(d, 'frame.png');
  appFrame(frame);
  const stub = join(d, 'adb');
  writeFileSync(stub, `#!/bin/bash
case "$*" in
  *"shell pidof"*) [ -n "${pid}" ] && echo "${pid}"; exit 0 ;;
  *"exec-out screencap"*) cat ${JSON.stringify(frame)}; exit 0 ;;
esac
exit 0
`);
  chmodSync(stub, 0o755);
  const runner = join(d, 'run.sh');
  writeFileSync(runner, `#!/bin/bash
set -u
export PATH=${JSON.stringify(d)}:$PATH
SHOTS=${JSON.stringify(shots)}
FAILED=0
${extract('shoot')}
shoot dev.ruu.mawaqit app.png 0
echo "FAILED=$FAILED"
`);
  chmodSync(runner, 0o755);
  const r = spawnSync('bash', [runner], { cwd: root, encoding: 'utf8' });
  return { ...r, shots, png: join(shots, 'app.png') };
}

test('a dead process is refused, and no launcher frame is recorded', () => {
  const r = runShoot('');
  assert.match(r.stdout, /no process to photograph/);
  assert.match(r.stdout, /FAILED=1/);
  assert.equal(existsSync(r.png), false, 'the step must not write a picture of whatever is in front');
});

test('a live process is photographed and the frame is checked', () => {
  const r = runShoot('4321');
  assert.doesNotMatch(r.stdout, /no process to photograph/);
  assert.match(r.stdout, /FAILED=0/);
  assert.equal(existsSync(r.png), true, 'a live app gets its frame');
});
