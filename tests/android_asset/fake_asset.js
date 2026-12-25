// A stand-in for the wrapper's `asset` channel service, so compiler/stdruu/asset.ruu can be tested
// without a phone. It serves the contract the Java side is supposed to implement - and does not yet:
// MainActivity's channel dispatch has no "asset" branch and answers `error unknown_service`, so this
// file is the only implementation of the service that exists. A name for the whole file, or
// `name offset length` for a range, answering
// `<id> ok <file> <bytes>` after writing the bytes, and `<id> error not_found <name>` otherwise.
//
//   node tests/android_asset/fake_asset.js <app-dir>
//
// <app-dir> plays the app's files directory: GFX_DIR for the program, chan_req.txt in, chan_resp.txt
// out, and assets/ holding the packaged files this stand-in serves.
import { readFileSync, writeFileSync, existsSync, renameSync, statSync, mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node fake_asset.js <app-dir>');
  process.exit(2);
}
const reqPath = join(dir, 'chan_req.txt');
const respPath = join(dir, 'chan_resp.txt');
let last = '';

function atomic(name, text) {
  const tmp = join(dir, `.${name}.tmp`);
  writeFileSync(tmp, text);
  renameSync(tmp, join(dir, name));
}

function answer(req) {
  const parts = req.split(' ');
  const id = parts[0];
  const service = parts[1];
  const payload = parts.slice(2).join(' ').trim();
  if (service !== 'asset') return `${id} error unknown_service ${service}`;
  const a = payload.split(' ').filter((x) => x.length > 0);
  const name = a[0] ?? '';
  if (!name || name.includes('..') || name.startsWith('/')) return `${id} error bad_name ${name || '(empty)'}`;
  // Two fixtures for the temp file's failure paths, so the module's behaviour there is measured
  // rather than argued:
  //   locked.bin  - the bytes are written inside a directory with no write permission, so the
  //                 unlink MUST fail. The module has to report that, not swallow it.
  //   orphan.txt  - the wrapper writes a file and then fails the call, which is the shape that used
  //                 to leave a survivor behind an early return. The module has to sweep it.
  if (name === 'locked.bin') {
    const ro = join(dir, 'ro');
    if (!existsSync(ro)) mkdirSync(ro, { mode: 0o755 });
    const payload = Buffer.from('locked payload');
    writeFileSync(join(ro, 'asset_locked.bin'), payload);
    chmodSync(ro, 0o555);
    return `${id} ok ro/asset_locked.bin ${payload.length}`;
  }
  if (name === 'badreply.txt') {
    // The wrapper writes the file and then answers something that is not '<file> <len>'. The reply
    // cannot name the file, so the module has to sweep rather than trust that nothing was written.
    writeFileSync(join(dir, 'asset_bad_1.bin'), Buffer.from('bad'));
    return `${id} ok`;
  }
  if (name === 'orphan.txt') {
    writeFileSync(join(dir, 'asset_orphan_1.bin'), Buffer.from('orphan'));
    return `${id} error not_found orphan.txt`;
  }
  const src = join(dir, 'assets', name);
  if (!existsSync(src)) return `${id} error not_found ${name}`;
  const all = readFileSync(src);
  let off = 0;
  let want = -1;
  if (a.length >= 3) {
    off = Number(a[1]);
    want = Number(a[2]);
    if (!Number.isFinite(off) || !Number.isFinite(want) || off < 0 || want === 0 || want < -1) return `${id} error bad_range ${off} ${want}`;
  }
  const end = want < 0 ? all.length : Math.min(all.length, off + want);
  const slice = all.subarray(Math.min(off, all.length), end);
  const file = `asset_${id.replace(/\./g, '_')}.bin`;
  if (want >= 0 && slice.length < want) {
    // a short read writes nothing: a caller that gets an error must not be left a file to clean up
    return `${id} error short ${slice.length} of ${want}`;
  }
  writeFileSync(join(dir, file), slice);
  return `${id} ok ${file} ${slice.length}`;
}

setInterval(() => {
  if (!existsSync(reqPath)) return;
  let req = '';
  try { req = readFileSync(reqPath, 'utf8').trim(); } catch { return; }
  if (!req || req === last) return;
  last = req;
  try { atomic('chan_resp.txt', answer(req)); } catch (e) { atomic('chan_resp.txt', `${req.split(' ')[0]} error ${String(e.message)}`); }
}, 3);
