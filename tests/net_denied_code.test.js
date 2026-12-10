// A network call without the capability reports denied, whatever the scheme.
//
// https is a scheme the language supports. Without --net-allow the call is DENIED - the capability is
// what is missing - and it used to answer net::unsupported_scheme, which sends the reader looking for
// scheme support instead of adding the flag. http in the same position already answered net::denied,
// so the two disagreed about the same missing thing.
//
// Both directions are tested, because a fix that made every scheme answer denied would pass the first
// half and break the second: with --net-allow the same program gets past the capability gate. And an
// unknown scheme still answers unsupported_scheme, so the scheme check was not swallowed by this.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/net-denied');
const dir = mkdtempSync(join(tmpdir(), 'ruu-netdenied-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function build(name, extra = []) {
  const out = join(dir, name);
  const r = spawnSync('node', [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`), '--backend=llvm', `--out=${out}`, ...extra], { encoding: 'utf8', env: process.env });
  assert.equal(r.status, 0, `${name} did not build:\n${r.stdout}${r.stderr}`);
  const run = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  return run.stdout.trim().split('\n')[0] ?? '';
}

test('without the capability, https and http both report denied, and an unknown scheme still does not', () => {
  assert.equal(build('https'), 'err net::denied', 'https without --net-allow must report the missing capability, not a missing scheme');
  assert.equal(build('http'), 'err net::denied', 'http without --net-allow is the control: it already reported denied');
  assert.equal(build('ftp'), 'err net::unsupported_scheme', 'an unknown scheme must still report unsupported_scheme');
});

test('with the capability the same program gets past the gate, which is what proves the code is about the capability', () => {
  // A dead port on an allowed host: the call must fail for a connection reason, not for the capability.
  const local = build('local', ['--net-allow=127.0.0.1']);
  assert.notEqual(local, 'err net::denied', `with --net-allow the call must not report denied, saw ${local}`);
  assert.match(local, /^err net::(connect|closed|io|dns|timeout)/, `expected a connection-level failure, saw ${local}`);
  // https with the capability: this build has TLS (BearSSL is compiled in), so the call proceeds. What
  // it answers depends on the machine's network, so the assertion is only that it is not denied.
  const tls = build('https', ['--net-allow=example.com']);
  assert.notEqual(tls, 'err net::denied', `with --net-allow an https call must not report denied, saw ${tls}`);
});
