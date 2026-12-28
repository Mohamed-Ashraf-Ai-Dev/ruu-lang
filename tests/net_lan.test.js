import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { netDefines } from '../compiler/backend/llvm.js';
import { parseManifest } from '../compiler/backend/apk/project.js';

// net:: WITH --net-lan: a project file's netLan and netAllow reach the build, the DEFINE reaches the
// runtime, and the grant covers a literal private IPv4 and nothing else.
//
// WHY THIS ROW EXISTS. netLan and netAllow were ACCEPTED by KNOWN_KEYS and were in NEITHER the
// object parseManifest returns, so a project said "netLan": true, got no error and got no effect:
// the APK was built with the network closed and the app failed on the phone. A field that is
// accepted and dropped is worse than an unknown field, because the unknown field is a refusal and
// that is silence. The test asserts the DEFINE and the allowed-host list, because those are what
// the compiler and the runtime actually read, not the shape of the returned object.
//
// AND THE SECOND CHECK. The socket path asks net_host_allowed; the HTTP path has its own allow loop
// beside it. Adding the grant to one and not the other is why a --net-lan build denied its own
// local address on the first attempt here, so the behaviour cases below are what pin both.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const have = (cmd, args = ['--version']) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = have(process.env.RUU_ZIG || 'zig', ['version']);

test('the DEFINE and the allowed-host list are what the build reads', () => {
  // A bare --net-lan is a policy with no host list.
  assert.equal(netDefines({ netLan: true }, null), '#define RUU_NET_LAN 1\n');
  // With hosts, both defines are present and the list is the comma-terminated form the C walks.
  const both = netDefines({ netLan: true, netAllow: ['a.example', 'b.example'] }, null);
  assert.match(both, /#define RUU_NET_LAN 1\n/);
  assert.match(both, /#define RUU_NET_ALLOW "a\.example,b\.example,"/);
  // Without the flag nothing changes: the LAN define is absent, so the C compiles the grant out.
  assert.equal(netDefines({}, null), '');
  assert.equal(netDefines({ netAllow: ['a.example'] }, null).includes('RUU_NET_LAN'), false);
});

test('a project file declaring netLan and netAllow is accepted, not silently dropped', () => {
  const m = parseManifest(JSON.stringify({ package: 'dev.ruu.netlan', netLan: true, netAllow: ['peer.local'] }), 'netlan');
  assert.equal(m.netLan, true);
  assert.deepEqual(m.netAllow, ['peer.local']);
  // A misspelled key is still a refusal, which is what makes the acceptance above meaningful.
  assert.throws(() => parseManifest(JSON.stringify({ package: 'dev.ruu.x', netLn: true }), 'x'), /unknown field "netLn"/);
});

const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-netlan-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const buildRun = (host, flags) => {
  const d = dir();
  const src = join(d, 'p.ruu');
  writeFileSync(src, `fn main() -> Result<()> {\n  let r = net::http_get("http://${host}:9/x")?;\n  print(r);\n  core::ok(())\n}\n`);
  const out = join(d, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=llvm', `--out=${out}`, ...flags], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build for ${host} ${flags.join(' ')}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  return `${r.stdout}${r.stderr}`;
};

test('--net-lan grants a literal private address and refuses everything else', { skip: !zigOk && 'no zig to build the llvm backend' }, () => {
  // GRANTED: 127/8 is in the LAN set, so the call gets past the allow check and fails at connect.
  // Nothing is listening on port 9 and the assertion is on WHICH error comes back.
  const granted = buildRun('127.0.0.1', ['--net-lan']);
  assert.match(granted, /net::connect/);
  assert.equal(/net::denied/.test(granted), false, `a --net-lan build denied its own local address: ${granted}`);
  // REFUSED: a public address is not the grant.
  assert.match(buildRun('8.8.8.8', ['--net-lan']), /net::denied/);
  // REFUSED: a NAME is refused even when it resolves locally, because the grant is about the
  // address in the source and not about what DNS answers today.
  assert.match(buildRun('localhost', ['--net-lan']), /net::denied/);
  // And without the flag the same local address is still denied: the grant is the flag, not a default.
  assert.match(buildRun('127.0.0.1', []), /net::denied/);
});
