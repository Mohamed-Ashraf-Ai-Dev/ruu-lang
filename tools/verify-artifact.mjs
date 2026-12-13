// Verify the bytes that arrived, not the name that was asked for.
//
//   node tools/verify-artifact.mjs <path> <sha256> [<label>]
//
// Exits 0 when the file's sha256 is the recorded one. Exits 1 with both hashes and the label when it
// is not, because "the font changed" and "the font is missing" are different problems and a metric
// mismatch three cases later names neither. The label is what the caller calls the artifact; it
// defaults to the basename so a failure always says which file.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

export function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function verifyArtifact(path, expected, label = basename(path)) {
  let actual;
  try {
    actual = sha256(path);
  } catch (e) {
    throw new Error(`${label}: cannot read ${path} (${e.code || e.message}). Expected sha256 ${expected}.`);
  }
  if (actual !== expected) {
    throw new Error(`${label}: the bytes at ${path} are not the recorded artifact.\n  expected sha256 ${expected}\n  actual   sha256 ${actual}`);
  }
  return actual;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [path, expected, label] = process.argv.slice(2);
  if (!path || !expected) {
    console.error('usage: node tools/verify-artifact.mjs <path> <sha256> [<label>]');
    process.exit(2);
  }
  try {
    verifyArtifact(path, expected, label);
    console.log(`${label || basename(path)}: sha256 ${expected} as recorded`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
