// A PROJECT FILE'S netLan AND netAllow HAVE TO REACH THE GENERATED C, not the returned object.
//
// Run 52160195247 at e3363e72 is why this file exists. apps/naql/ruu.json declares "netLan": true,
// parseManifest accepted the key (it is in KNOWN_KEYS) and did not return it, the APK was built
// without RUU_NET_LAN, and the language's own allow-list refused 10.0.2.2 before a socket existed:
// "net::denied: host not allowed: 10.0.2.2". Everything between the file and the C read correct.
//
// So these tests assert the DEFINE and the ALLOWED-HOST LIST - the artefacts the compiler emits -
// and each carries its control, because a check that only proves the positive half would pass on a
// compiler that emits RUU_NET_LAN unconditionally, which would allow every host.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBesideManifest } from '../compiler/backend/apk/project.js';
import { androidEmitPolicy } from '../compiler/backend/apk/build_android.js';
import { netDefines } from '../compiler/backend/llvm.js';
import { mergeNetAllow } from '../compiler/backend/apk/net-grants.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

// The whole path a project file takes: read the manifest, build the policy the Android build hands
// to the backend, and ask the backend what it would put in the C.
function definesFor(text, label, cliHosts = []) {
  const m = parseBesideManifest(text, label);
  // The same merge bin/ruu.js does: the command line's hosts and the project file's, one list.
  return netDefines(androidEmitPolicy([], mergeNetAllow(cliHosts, m.netAllow ?? []), m.netLan ?? false));
}

test('a project file with "netLan": true produces #define RUU_NET_LAN 1', () => {
  const c = definesFor(read('apps/naql/ruu.json'), 'naql');
  assert.match(c, /#define RUU_NET_LAN 1/, 'the define is the claim, not the returned field');
});

test('CONTROL: a project file without it produces no RUU_NET_LAN at all', () => {
  const c = definesFor(read('examples/kit-demo/ruu.json'), 'kit');
  assert.doesNotMatch(c, /RUU_NET_LAN/);
});

test('a project file that names allowed hosts produces RUU_NET_ALLOW with exactly those hosts', () => {
  const c = definesFor(JSON.stringify({
    name: 'probe', package: 'dev.ruu.probe', entry: 'main.ruu',
    netAllow: ['example.com', 'api.example.com'],
  }), 'probe');
  assert.match(c, /#define RUU_NET_ALLOW "example\.com,api\.example\.com,"/);
});

test('CONTROL: no netAllow means no RUU_NET_ALLOW, not an empty allow-list that allows everything', () => {
  const c = definesFor(read('examples/kit-demo/ruu.json'), 'kit');
  assert.doesNotMatch(c, /RUU_NET_ALLOW/);
});

test('the reader returns both fields rather than accepting and dropping them', () => {
  const m = parseBesideManifest(read('apps/naql/ruu.json'), 'naql');
  assert.equal(m.netLan, true);
  assert.deepEqual(m.netAllow, []);
});

test('the command line and the project file contribute to ONE allow-list, deduped and lowercased', () => {
  assert.deepEqual(mergeNetAllow(['Example.com'], ['example.com', 'api.example.com']), ['example.com', 'api.example.com']);
});

test('a project file alone is enough: no --net-allow on the command line still reaches the C', () => {
  const c = definesFor(JSON.stringify({
    name: 'probe', package: 'dev.ruu.probe', entry: 'main.ruu', netAllow: ['Only.Here.example'],
  }), 'probe');
  assert.match(c, /#define RUU_NET_ALLOW "only\.here\.example,"/);
});
