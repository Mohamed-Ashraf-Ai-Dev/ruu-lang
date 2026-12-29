// Seal the build id that `ruu --version` prints after the version.
//
//   node tools/seal-build-id.mjs                 # seal against HEAD
//   node tools/seal-build-id.mjs 4d199437        # seal against a named commit
//   node tools/seal-build-id.mjs --check         # exit 1 unless package.json is sealed for HEAD
//
// docs/RELEASING.md says the build id is set at the seal, on the release commit, after the full
// gate has passed and before the tag exists: it names the commit that gate ran on. Until this file
// existed that was a paragraph and no command, and three releases in a row shipped the value the
// 1.0.0 seal wrote - v1.0.0, v1.0.1, v1.0.2 and v1.0.3 all carry `1.0.0-235a777`, so a 1.0.3
// binary printed `ruu 1.0.3 (build 1.0.0-235a777)`, a build id naming a 1.0.0 commit. The Release
// workflow refuses a tag whose build id does not start with the tag's own version, so this step is
// binding now rather than advisory.
//
// It rewrites one value in package.json and nothing else: the file is re-serialised at the
// two-space indent it already uses, which is byte-identical to the file it was read from, and
// tests/seal_build_id.test.js checks that on the real package.json.

import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE = 'usage: node tools/seal-build-id.mjs [<short sha>] [--check] [--file package.json]';
const args = process.argv.slice(2);
const check = args.includes('--check');
const at = args.indexOf('--file');
const file = at >= 0 ? resolve(args[at + 1]) : fileURLToPath(new URL('../package.json', import.meta.url));
const named = args.filter((a, i) => !a.startsWith('--') && (at < 0 || i !== at + 1));

if (named.length > 1) {
  console.error(USAGE);
  process.exit(2);
}

const sha = named[0] ?? execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: dirname(file), encoding: 'utf8' }).trim();
if (!/^[0-9a-f]{7,40}$/.test(sha)) {
  console.error(`${file}: '${sha}' is not a commit id; pass the short sha the full gate ran on`);
  process.exit(2);
}

const pkg = JSON.parse(readFileSync(file, 'utf8'));
if (typeof pkg.version !== 'string' || !pkg.version) {
  console.error(`${file}: no version to seal against`);
  process.exit(2);
}
const want = `${pkg.version}-${sha}`;

if (check) {
  const have = typeof pkg.buildId === 'string' ? pkg.buildId : '';
  if (have !== want) {
    console.error(`${file}: build id is '${have}', not '${want}'; run node tools/seal-build-id.mjs`);
    process.exit(1);
  }
  console.log(`build id ${have}`);
  process.exit(0);
}

// Keep the field where it is when the file has one, and beside `version` when it does not, so the
// diff of a seal is one line in the usual case.
const sealed = {};
for (const [k, v] of Object.entries(pkg)) {
  sealed[k] = k === 'buildId' ? want : v;
  if (k === 'version' && !('buildId' in pkg)) sealed.buildId = want;
}
if (!('buildId' in sealed)) sealed.buildId = want;

writeFileSync(file, `${JSON.stringify(sealed, null, 2)}\n`);
console.log(`build id ${want}`);
