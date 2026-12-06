// Shared fixtures for the two AAB tests: one stubbed build and the two functions that turn an APK
// manifest and a bundle manifest into the same list of attribute strings.
//
// Moved here mechanically from tests/aab_options.test.js so the option matrix can hold the parity
// test without a second copy of them. No behaviour change: the same stub, the same project, the same
// attribute spelling.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildAndroid, androidBuildArgs, keygen } from '../../compiler/backend/apk/build_android.js';
import { readZip } from '../../compiler/backend/apk/project.js';
import { manifestOf, resMap, readStoredEntry, walk } from './axml-read.mjs';
import { readProtoManifest, flatten } from './proto-read.mjs';

export { walk, resMap, readStoredEntry };

export const FAKE_SO = Buffer.from('a stand-in for the arm64 library the llvm backend emits\n');
export const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

// The llvm backend is the only step that needs a toolchain. Replacing it keeps every other step -
// the manifest writers, the asset markers, the zip, the signature - the real code under test.
export const stubBuild = (p) => ({
  compileFileToIr: () => ({ optimized: { env: { fns: new Map([['main', {}]]) } } }),
  getBackend: () => ({
    available: () => ({ ok: true }),
    emit: () => ({ files: [{ path: 'libprogram.so', contents: FAKE_SO }] }),
  }),
  projectFor: async () => ({}),
  capabilityErrors: async () => [],
  // The program module is the real file on disk, so the channel scan that decides which manifest
  // components an app needs runs for real.
  loadFile: () => ({ modules: new Map([['main', { file: p.appFile }]]) }),
  capList: () => [],
});

export function project() {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-aab-'));
  const ks = join(dir, 'keystore.json');
  keygen({ out: ks, alias: 'debug', cn: 'Ruu Test' });
  keygen({ out: ks, alias: 'release', cn: 'Ruu Test' });
  const icon = join(dir, 'icon.png');
  writeFileSync(icon, PNG);
  // A program that can reach an alarm call, so the manifest components the wrapper needs are
  // exercised on both paths rather than only the launcher activity.
  const appFile = join(dir, 'main.ruu');
  writeFileSync(appFile, 'fn main() { channel::alarm_set("a", 1); }\n');
  return { dir, ks, icon, appFile };
}

export async function build(p, opts) {
  return buildAndroid(androidBuildArgs({
    appFile: p.appFile, pkg: 'dev.ruu.aabopts', label: 'AabOpts', iconPath: p.icon,
    outDir: join(p.dir, 'out'), keystorePath: p.ks, ...stubBuild(p), ...opts,
  }));
}

export const aabFiles = (r) => readZip(readFileSync(r.outPath));

// One comparable string per attribute, so the two encodings can be held against each other: a
// number in a binary AXML attribute and a compiled protobuf item are the same fact about the app.
export function axmlPairs(apkPath) {
  const T = { 0x03: 'str', 0x01: 'ref', 0x10: 'int', 0x12: 'bool' };
  const out = [];
  for (const el of manifestOf(apkPath, readFileSync)) {
    for (const [name, a] of Object.entries(el.attrs)) {
      const kind = T[a.type] ?? `type${a.type}`;
      const v = kind === 'str' ? a.raw : kind === 'bool' ? (a.data !== 0) : a.data;
      out.push(`${el.name}|${name}=${kind}:${v}`);
    }
  }
  return out;
}

export function protoPairs(pbBuf) {
  const out = [];
  for (const el of flatten(readProtoManifest(pbBuf))) {
    for (const a of el.attrs) {
      const [kind, v] = 'int' in a ? ['int', a.int]
        : 'bool' in a ? ['bool', a.bool]
        : 'ref' in a ? ['ref', a.ref]
        : ['str', a.str ?? a.value];
      out.push(`${el.name}|${a.name}=${kind}:${v}`);
    }
  }
  return out;
}
