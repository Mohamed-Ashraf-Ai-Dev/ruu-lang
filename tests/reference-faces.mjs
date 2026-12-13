// The suite's reference faces, resolved from one place.
//
// No fixture in this tree may contain a machine path. A fixture carries @@REFACE:<name>@@ and the
// harness substitutes the real path from tests/reference-faces/manifest.json at run time, so the
// manifest is the single place the path is decided and moving the tree, running from another cwd,
// or running from a packaged copy cannot change which face a case measured.
//
// The hash is asserted where the face is read, not where it is copied: a ground truth that arrives
// from a package mirror is not a ground truth, and a ground truth checked against a hash is one the
// next person can prove they are looking at.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyArtifact } from '../tools/verify-artifact.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const manifest = JSON.parse(readFileSync(join(here, 'reference-faces', 'manifest.json'), 'utf8'));

const byName = new Map(manifest.faces.map((f) => [f.name, f]));

export const faceNames = [...byName.keys()];

// The absolute path of a recorded face, with its bytes checked against the manifest.
export function facePath(name) {
  const f = byName.get(name);
  if (!f) throw new Error(`reference face "${name}" is not in tests/reference-faces/manifest.json; known faces: ${faceNames.join(', ')}`);
  if (!f.vendored) throw new Error(`reference face "${name}" has no vendored path in the manifest`);
  const p = join(repo, f.vendored);
  if (!existsSync(p)) throw new Error(`reference face ${name}: expected it at ${p} and it is not there`);
  verifyArtifact(p, f.sha256, name);
  return p;
}

// Substitute every @@REFACE:<name>@@ in a fixture with that face's resolved path.
export function resolveFixture(text, where = 'fixture') {
  return text.replace(/@@REFACE:([^@]+)@@/g, (_, name) => {
    if (!byName.has(name)) {
      throw new Error(`${where} asks for reference face "${name}", which the manifest does not record. Known faces: ${faceNames.join(', ')}`);
    }
    return facePath(name);
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    for (const f of manifest.faces) {
      facePath(f.name);
      console.log(`${f.name}: sha256 ${f.sha256} as recorded`);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
