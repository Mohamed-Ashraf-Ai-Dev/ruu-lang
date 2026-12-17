// compiler/stdruu/asset.ruu against a stand-in for the wrapper's `asset` service.
//
// The stand-in (tests/android_asset/fake_asset.js) speaks the same contract the Java side does: a
// name for the whole file, `name offset length` for a range, `ok <file> <bytes>`, and
// `error not_found <name>` for a name that is not packaged. The real AssetManager path needs a
// phone; what this covers is everything on the Ruu side of the bridge - the request shape, the
// reply parsing, the temp file, the error mapping and the deletion.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./android_asset/asset_check.ruu', import.meta.url).pathname;
const fake = new URL('./android_asset/fake_asset.js', import.meta.url).pathname;

function setup() {
  const d = mkdtempSync(join(tmpdir(), 'ruu-asset-'));
  mkdirSync(join(d, 'assets'));
  writeFileSync(join(d, 'assets', 'hello.txt'), 'hello, world');
  writeFileSync(join(d, 'assets', 'utf8.txt'), 'héllo');
  mkdirSync(join(d, 'assets', 'fonts'));
  writeFileSync(join(d, 'assets', 'fonts', 'face.bin'), 'TTF!');
  return d;
}

function run(d) {
  return new Promise((res) => {
    const fw = spawn('node', [fake, d]);
    let out = '';
    setTimeout(() => {
      const p = spawn('node', [ruu, 'run', src, '--cap=env', '--fs-open'], { env: { ...process.env, GFX_DIR: d } });
      p.stdout.on('data', (x) => { out += x; });
      p.stderr.on('data', (x) => { out += x; });
      // The guard is cleared when the program closes, because a timer that outlives the test holds
      // the whole process open: this file's four tests each armed one, so every invocation of it cost
      // 60 s of wall clock for about 1.4 s of test.
      let guard = null;
      p.on('close', () => { if (guard) clearTimeout(guard); fw.kill(); res(out); });
      guard = setTimeout(() => { p.kill(); fw.kill(); res(out); }, 60000);
    }, 400);
  });
}

test('asset::read, read_range and the error codes over the channel bridge', async () => {
  const d = setup();
  const out = await run(d);
  assert.match(out, /whole hello, world/, out);
  assert.match(out, /range world/, out);
  assert.match(out, /toend hello, world \(12 bytes\)/, out);
  // a range that starts past the end is a short read, not a silent empty value
  assert.match(out, /past-end ERR asset::short/, out);
  assert.match(out, /missing ERR asset::not_found no asset named 'missing.txt'/, out);
  assert.match(out, /badname ERR asset::bad_name/, out);
  assert.match(out, /nested TTF!/, out);
  assert.match(out, /exists-yes true/, out);
  assert.match(out, /exists-no false/, out);
  assert.match(out, /size 12/, out);
  // 2 bytes from the middle of "héllo" is not valid UTF-8; the module must say so rather than
  // hand back a mangled string (the byte range is still exact, which is what a JSON reader needs)
  assert.match(out, /utf8-mid (2 bytes|ERR )/, out);
});

test('the temp file the wrapper wrote is deleted after the read', async () => {
  const d = setup();
  const out = await run(d);
  assert.match(out, /whole hello, world/, out);
  const leftovers = readdirSync(d).filter((f) => f.startsWith('asset_'));
  // The assertion is the property and it stays as it is. What a red carries is the evidence to act
  // on: which files the wrapper wrote and which reads produced no file, beside what the program
  // printed. Without that, a red says "something survived" and the reader starts from nothing.
  let writes = [];
  try {
    writes = readFileSync(join(d, '_wrapper_writes.log'), 'utf8').trim().split('\n').filter(Boolean);
  } catch { writes = ['(the wrapper wrote no log)']; }
  const wrote = writes.filter((w) => w.startsWith('WROTE'));
  // One call at a time, so the wrapper's log and the program's printed lines are in the same order
  // and the k-th of each is the same call. That pairing is what turns "a file survived" into "this
  // read returned and its delete did not run" - derived from the two records, not assumed.
  const printed = out.trim().split('\n').filter(Boolean);
  const paired = writes.length === printed.length;
  const survived = leftovers.map((f) => {
    const idx = writes.findIndex((w) => w.includes(' ' + f + ' '));
    if (idx < 0) return `${f} (no write in the wrapper's log names this file)`;
    const call = `call ${idx + 1}`;
    // The pairing is an ordering argument, not a proof: the module makes one channel::call per
    // read and channel::call blocks, so the wrapper's log and the program's output are in the same
    // order - but equal lengths do not prove the k-th of each is the same call, since a program
    // could print two lines for one call and none for another. So the message reports the two
    // records side by side and leaves the conclusion to the reader.
    const line = paired ? `, and the program's line at the same position reads "${printed[idx].trim()}"` : '';
    return `${f} (the wrapper wrote it at ${call}: ${writes[idx].split(' <- ')[0]}${line})`;
  });
  assert.deepEqual(
    leftovers,
    [],
    [
      `files left behind: ${leftovers.join(', ')}`,
      `survived: ${survived.join('; ') || '(none)'}`,
      `the wrapper wrote ${wrote.length} file(s) and answered ${writes.length - wrote.length} request(s) without writing one`,
      `wrapper log: ${writes.join(' | ')}`,
      `program output: ${out.trim().replace(/\n/g, ' | ')}`,
    ].join('\n'),
  );
});

test('outside the wrapper every call answers asset::no_wrapper and says why', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-asset-bare-'));
  const r = spawnSync('node', [ruu, 'run', src, '--cap=env'], { env: { ...process.env, GFX_DIR: '' }, encoding: 'utf8', timeout: 60000 });
  const out = String(r.stdout) + String(r.stderr);
  assert.match(out, /whole ERR asset::no_wrapper/, out);
  assert.match(out, /exists-no false/, out);
});
