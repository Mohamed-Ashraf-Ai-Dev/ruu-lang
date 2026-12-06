import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// An app's signing key cannot be regenerated: a new key means the installed app can never be
// updated in place. `ruu keygen` must therefore (1) honour --out so two apps can have two files,
// (2) never touch another file or another alias, (3) refuse to replace an alias that exists.
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-keygen-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
// HOME is redirected so a failure here can never touch the developer's real keystore
const env = { ...process.env, HOME: join(dir, 'home') };
const gen = (...a) => spawnSync('node', [ruu, 'keygen', ...a], { env });

test('two keygens with two outputs leave the first file untouched', () => {
  const a = join(dir, 'a.json'), b = join(dir, 'b.json');
  assert.equal(gen(`--out=${a}`, '--alias=release', '--cn=App A').status, 0);
  const before = readFileSync(a);
  assert.equal(gen(`--out=${b}`, '--alias=release', '--cn=App B').status, 0);
  assert.deepEqual(readFileSync(a), before);
  assert.notEqual(readFileSync(b, 'utf8'), before.toString());
  assert.ok(!existsSync(join(dir, 'home', '.ruu', 'keystore', 'debug.json')), 'the default debug path was not written');
});

test('a second alias in the same file keeps the first alias key', () => {
  const f = join(dir, 'c.json');
  assert.equal(gen(`--out=${f}`, '--alias=one').status, 0);
  const one = JSON.parse(readFileSync(f, 'utf8')).keys.one;
  assert.equal(gen(`--out=${f}`, '--alias=two').status, 0);
  const ks = JSON.parse(readFileSync(f, 'utf8'));
  assert.deepEqual(ks.keys.one, one);
  assert.ok(ks.keys.two);
});

test('the same alias in the same file is refused and the file is unchanged; --force replaces it', () => {
  const f = join(dir, 'd.json');
  assert.equal(gen(`--out=${f}`, '--alias=release').status, 0);
  const before = readFileSync(f);
  const r = gen(`--out=${f}`, '--alias=release');
  assert.notEqual(r.status, 0);
  assert.match(String(r.stderr), /already has a key for alias 'release'/);
  assert.deepEqual(readFileSync(f), before);
  assert.equal(gen(`--out=${f}`, '--alias=release', '--force').status, 0);
  assert.notDeepEqual(readFileSync(f), before);
});

// The default keystore path must be able to live outside the home directory, because a key that
// dies with the machine makes every later rebuild a new key (and a new key means uninstall before
// install). RUU_KEYSTORE moves the default; --keystore and --out still win over it.
test('RUU_KEYSTORE moves the default keystore path for keygen and the build', () => {
  const ks = join(dir, 'survives', 'app.json');
  const env2 = { ...env, RUU_KEYSTORE: ks };
  const g = spawnSync('node', [ruu, 'keygen', '--alias=release'], { env: env2 });
  assert.equal(g.status, 0, g.stderr?.toString());
  assert.ok(existsSync(ks), 'keygen wrote the keystore at RUU_KEYSTORE');
  assert.ok(!existsSync(join(dir, 'home', '.ruu', 'keystore', 'debug.json')), 'the home default was not written');
  const ks2 = join(dir, 'explicit.json');
  const g2 = spawnSync('node', [ruu, 'keygen', `--out=${ks2}`, '--alias=release'], { env: env2 });
  assert.equal(g2.status, 0, g2.stderr?.toString());
  assert.ok(existsSync(ks2), '--out still wins over RUU_KEYSTORE');
});
