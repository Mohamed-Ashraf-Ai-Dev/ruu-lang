// Writes the app's embedded Amiri out as a real file, twice: whole, and cut to the 64 KB prefix that
// already parses. proof/prefix_probe.ruu needs both on disk to hold sysfont::open against a real
// font - the whole one must open and the widening must be visible in bytes_read, the cut one must be
// refused rather than opened and drawn wrong.
//
// The bytes come from the module the app already carries (engine/gpu/android/font_data.ruu), so this
// adds no font to the tree; the two files it writes are removed by proof.sh when the probe is done.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..');
const src = readFileSync(join(root, 'engine/gpu/android/font_data.ruu'), 'utf8');
const chunks = [...src.matchAll(/"([A-Za-z0-9+/=]{40,})"/g)].map((m) => m[1]);
const bytes = Buffer.from(chunks.join(''), 'base64');
if (bytes.length < 100000) {
  console.error(`gen_amiri: decoded ${bytes.length} bytes from font_data.ruu, which is not a font`);
  process.exit(1);
}
writeFileSync(join(here, '_amiri.ttf'), bytes);
writeFileSync(join(here, '_amiri64.ttf'), bytes.subarray(0, 65536));
console.log(`gen_amiri bytes=${bytes.length} cut=65536`);
