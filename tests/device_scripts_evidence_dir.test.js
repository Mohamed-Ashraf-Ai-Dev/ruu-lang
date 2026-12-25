// A device script must not write its evidence into the tree it is run from.
//
// On 25 December 2026 four of these scripts defaulted their evidence directory to `shots-<name>` in the
// current directory, and running them from the repository root - which is what happens whenever someone
// runs one by hand - left `shots-widget/`, `shots-contacts/`, `shots-shortcut/` and `shots-biokey/` in
// the tree, and they were committed. Same family as the nineteen files a fixture run left at the root:
// output of a run, in the checkout.
//
// The rule: evidence goes to RUU_DEVICE_OUT when the job sets it, to SHOTS_DIR when a caller sets it,
// and otherwise to a directory this script creates under the temp dir. A bare relative path is a
// defect, because the working directory is whatever the caller happened to have.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const scripts = readdirSync(join(root, 'tools')).filter((f) => /^device-tests-.*\.sh$/.test(f));

test('every device script sends its evidence to the job, to SHOTS_DIR, or to a temp directory', () => {
  assert.ok(scripts.length >= 5, `expected the device scripts, found ${scripts.length}`);
  const bad = [];
  for (const f of scripts) {
    const src = readFileSync(join(root, 'tools', f), 'utf8');
    for (const m of src.matchAll(/^\s*(?:else\s+)?SHOTS="([^"$][^"]*)"/gm)) {
      bad.push(`tools/${f} defaults SHOTS to the relative path '${m[1]}', so a run from the repository root writes evidence into the checkout`);
    }
  }
  assert.deepEqual(bad, [], `\n  ${bad.join('\n  ')}\n`);
});

test('the scripts that set a default at all use mktemp', () => {
  const withDefault = scripts.filter((f) => /SHOTS="\$\(mktemp -d/.test(readFileSync(join(root, 'tools', f), 'utf8')));
  assert.ok(withDefault.length >= 5, `expected the five rows added on 25 December to use mktemp, found ${withDefault.length}: ${withDefault.join(', ')}`);
});
