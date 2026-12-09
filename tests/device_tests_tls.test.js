// The TLS device script, run against a fake adb. The device lane is the only place a handshake
// actually happens, and nothing in this sandbox can boot an emulator, so what is proved here is the
// part that decides whether that lane means anything: that the script reads the app's own result,
// passes when the page came back over TLS, and fails when it did not.
//
// The fake adb answers the five commands the script issues and nothing else, so a command the script
// starts depending on shows up as a failure here rather than as a quiet no-op on the device.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const script = new URL('../tools/device-tests-tls.sh', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-dtls-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// A fake adb: `shell run-as <pkg> cat files/<name>` prints the file this run was given, everything
// else succeeds silently. It records every command so a test can see what the script asked for.
function fakeAdb() {
  const path = join(dir, 'adb');
  writeFileSync(path, `#!/bin/sh
printf '%s\\n' "$*" >> "${join(dir, 'commands.txt')}"
case "$*" in
  *"run-as"*"cat files/tls.txt"*) cat "${join(dir, 'app-tls.txt')}" 2>/dev/null ;;
  *"run-as"*"cat files/tls_body.txt"*) cat "${join(dir, 'app-tls-body.txt')}" 2>/dev/null ;;
  *"run-as"*"cat files/plain_body.txt"*) cat "${join(dir, 'app-plain-body.txt')}" 2>/dev/null ;;
  *) exit 0 ;;
esac
`);
  chmodSync(path, 0o755);
  return path;
}

function runScript({ report, body, plain, pkg = 'dev.ruu.tls' }) {
  writeFileSync(join(dir, 'app-tls.txt'), report);
  writeFileSync(join(dir, 'app-tls-body.txt'), body);
  writeFileSync(join(dir, 'app-plain-body.txt'), plain);
  writeFileSync(join(dir, 'commands.txt'), '');
  const out = join(dir, 'evidence');
  mkdirSync(out, { recursive: true });
  const r = spawnSync('bash', [script], {
    encoding: 'utf8',
    env: { ...process.env, ADB: fakeAdb(), RUU_DEVICE_PACKAGE: pkg, RUU_DEVICE_OUT: out, RUU_WAIT_S: '2' },
  });
  return { ...r, log: (r.stdout ?? '') + (r.stderr ?? ''), out };
}

const PAGE = '<!doctype html><html><head><title>Example Domain</title></head><body>hi</body></html>\n';

test('a completed handshake with the page in hand passes, and the evidence says why', () => {
  const r = runScript({ report: 'started\ntls_ok bytes=513\nplain_err net::tls\ndone\n', body: PAGE, plain: '' });
  assert.equal(r.status, 0, r.log);
  assert.match(r.log, /PASS: the TLS request came back over the handshake with 513 bytes/);
  assert.match(r.log, /PASS: the body is the page the app asked for/);
  assert.match(r.log, /PASS: the plaintext request to the TLS port returned no page/);
  assert.match(r.log, /== 3 passed, 0 failed, 0 skipped/);
  // It read the app's file and the body it saved, not a log line.
  const commands = readFileSync(join(dir, 'commands.txt'), 'utf8');
  assert.match(commands, /run-as dev\.ruu\.tls cat files\/tls\.txt/);
  assert.match(commands, /run-as dev\.ruu\.tls cat files\/tls_body\.txt/);
});

test('a TLS request that failed inside the app is a failure, with the app\'s own code', () => {
  const r = runScript({ report: 'started\ntls_err net::tls the certificate for example.com:443 was rejected\ndone\n', body: '', plain: '' });
  assert.equal(r.status, 1, r.log);
  assert.match(r.log, /FAIL: the TLS request failed inside the app: net::tls the certificate for example\.com:443 was rejected/);
  assert.match(r.log, /FAIL: the TLS body does not contain 'Example Domain'/);
});

test('a body that is not the page fails even when the request reported bytes', () => {
  const r = runScript({ report: 'started\ntls_ok bytes=0\ndone\n', body: '', plain: '' });
  assert.equal(r.status, 1, r.log);
  assert.match(r.log, /FAIL: the TLS request came back with 0 bytes, which is not a body/);
});

test('the page arriving over plaintext is a failure: that is the fallback this exists to catch', () => {
  const r = runScript({ report: 'started\ntls_ok bytes=513\nplain_ok bytes=513\ndone\n', body: PAGE, plain: PAGE });
  assert.equal(r.status, 1, r.log);
  assert.match(r.log, /FAIL: the plaintext request to port 443 came back with the page/);
});

test('an app that never finished is a failure, not a skip', () => {
  const r = runScript({ report: 'started\ntls_ok bytes=513\n', body: PAGE, plain: '' });
  assert.equal(r.status, 1, r.log);
  assert.match(r.log, /FAIL: the app did not finish/);
});

test('a run pointed at another example skips and says so, and does not fail', () => {
  const r = runScript({ report: '', body: '', plain: '', pkg: 'dev.ruu.bridgedevice' });
  assert.equal(r.status, 0, r.log);
  assert.match(r.log, /SKIP: dev\.ruu\.bridgedevice is not dev\.ruu\.tls/);
  assert.doesNotMatch(r.log, /FAIL/);
});
