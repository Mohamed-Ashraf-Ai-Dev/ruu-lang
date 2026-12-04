// Bump the Android version-code the release workflows build with, in place.
//
//   node tools/bump-version-code.mjs 40          # set every --version-code to 40
//   node tools/bump-version-code.mjs --check      # print what is there; exit 1 if they disagree
//
// The version-code is a literal on the build lines in .github/workflows/android-emulator*.yml, and
// it has to move with every archive that is pushed. Doing it with a script rather than shipping the
// workflow files keeps this repository's copy of the workflows authoritative: two agents edit them,
// and a tarball that carried its own copy would quietly undo the other's work.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wfDir = join(root, '.github/workflows');
const RE = /--version-code=(\d+)/g;

const files = readdirSync(wfDir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));
const found = [];
for (const f of files) {
  const p = join(wfDir, f);
  const src = readFileSync(p, 'utf8');
  const hits = [...src.matchAll(RE)];
  if (!hits.length) continue;
  found.push({ file: f, path: p, src, values: hits.map((m) => m[1]) });
}

if (!found.length) {
  console.error('no --version-code found in .github/workflows');
  process.exit(2);
}

const values = [...new Set(found.flatMap((f) => f.values))].sort();
const arg = process.argv[2];

if (!arg || arg === '--check') {
  for (const f of found) console.log(`${f.file}: ${f.values.join(', ')}`);
  if (values.length !== 1) {
    console.error(`version-code disagrees across the workflows: ${values.join(', ')}`);
    process.exit(1);
  }
  console.log(`version-code ${values[0]}`);
  process.exit(0);
}

if (!/^\d+$/.test(arg)) {
  console.error(`not a version-code: ${arg}`);
  process.exit(2);
}

for (const f of found) {
  const next = f.src.replace(RE, `--version-code=${arg}`);
  if (next !== f.src) {
    writeFileSync(f.path, next);
    console.log(`${f.file}: ${f.values.join(', ')} -> ${arg}`);
  } else {
    console.log(`${f.file}: already ${arg}`);
  }
}
