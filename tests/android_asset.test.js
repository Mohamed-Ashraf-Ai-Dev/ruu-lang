// compiler/stdruu/asset.ruu against a stand-in for the wrapper's `asset` service.
//
// The stand-in (tests/android_asset/fake_asset.js) speaks the same contract the Java side does: a
// name for the whole file, `name offset length` for a range, `ok <file> <bytes>`, and
// `error not_found <name>` for a name that is not packaged. The real AssetManager path needs a
// phone; what this covers is everything on the Ruu side of the bridge - the request shape, the
// reply parsing, the temp file, the error mapping and the deletion.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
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
      p.on('close', () => { fw.kill(); res(out); });
      setTimeout(() => { p.kill(); fw.kill(); res(out); }, 60000);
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
  // A call that fails after the wrapper wrote a file: the sweep removes it and the error says so.
  // This is the shape that used to leave a survivor behind an early return.
  assert.match(out, /orphan ERR asset::not_found no asset named 'orphan\.txt' in this build; 1 temp file\(s\) the wrapper had already written were removed/, out);
  // A reply that does not name the file: swept too, because a reply that names nothing does not
  // mean the wrapper wrote nothing.
  assert.match(out, /badreply ERR asset::bad_reply .*1 temp file\(s\) the wrapper had already written were removed/, out);
  // A delete that cannot succeed is REPORTED, not swallowed, AND the read that succeeded still
  // returns its bytes: the fixture puts the bytes in a directory with no write permission, so the
  // unlink must fail. `locked 14 bytes` is the payload arriving; `left_behind=1` and the path are
  // the cleanup failure made visible. An error here would be the destructive version, and a count
  // of 0 would be the silent one - both fail this assertion.
  assert.match(out, /locked 14 bytes left_behind=1 path=.*asset_locked\.bin/, out);
  assert.doesNotMatch(out, /locked ERR/, out);
});

test('the temp file the wrapper wrote is deleted after the read', async () => {
  const d = setup();
  const out = await run(d);
  assert.match(out, /whole hello, world/, out);
  const leftovers = readdirSync(d).filter((f) => f.startsWith('asset_'));
  assert.deepEqual(leftovers, [], `files left behind: ${leftovers.join(', ')}`);
  // And the one the module reported as left behind is still there, in the read-only fixture
  // directory. Both halves matter: a test that only saw an empty list could pass on a module that
  // deleted nothing and reported nothing, and a test that only saw the count could pass on a
  // module that never deleted the file it claimed to have failed to delete.
  assert.deepEqual(readdirSync(join(d, 'ro')), ['asset_locked.bin'],
    'the file the module reported as left behind is the file that is left behind');
});

test('outside the wrapper every call answers asset::no_wrapper and says why', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-asset-bare-'));
  const r = spawnSync('node', [ruu, 'run', src, '--cap=env'], { env: { ...process.env, GFX_DIR: '' }, encoding: 'utf8', timeout: 60000 });
  const out = String(r.stdout) + String(r.stderr);
  assert.match(out, /whole ERR asset::no_wrapper/, out);
  assert.match(out, /exists-no false/, out);
});
