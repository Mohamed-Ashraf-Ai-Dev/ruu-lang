// A stand-in for the wrapper's `asset` channel service, so compiler/stdruu/asset.ruu can be tested
// without a phone. It serves the same contract the Java side implements (MainActivity handleChan,
// the "asset" branch): a name for the whole file, or `name offset length` for a range, answering
// `<id> ok <file> <bytes>` after writing the bytes, and `<id> error not_found <name>` otherwise.
//
//   node tests/android_asset/fake_asset.js <app-dir>
//
// <app-dir> plays the app's files directory: GFX_DIR for the program, chan_req.txt in, chan_resp.txt
// out, and assets/ holding the packaged files this stand-in serves.
import { readFileSync, writeFileSync, existsSync, renameSync, statSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node fake_asset.js <app-dir>');
  process.exit(2);
}
const reqPath = join(dir, 'chan_req.txt');
const respPath = join(dir, 'chan_resp.txt');
let last = '';

// What this stand-in wrote, and what it answered without writing, in the order it did it. The app
// directory is the only place the test can see the wrapper's side of the exchange, and a red that
// says only "files left behind" makes the next reader repeat the whole investigation.
function note(line) {
  try { appendFileSync(join(dir, '_wrapper_writes.log'), line + '\n'); } catch { }
}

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
  try {
    const reply = answer(req);
    const ok = /^\S+ ok (\S+) (\d+)$/.exec(reply);
    note(ok ? `WROTE ${ok[1]} ${ok[2]}B <- ${req}` : `NOFILE <- ${req} :: ${reply}`);
    atomic('chan_resp.txt', reply);
  } catch (e) { atomic('chan_resp.txt', `${req.split(' ')[0]} error ${String(e.message)}`); }
}, 3);
