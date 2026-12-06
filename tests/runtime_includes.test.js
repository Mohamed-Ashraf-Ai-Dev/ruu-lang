// The emitted runtime is compiled in three places - the host build, the cross build and the
// freestanding audit - and each of them used to carry its own hand-written include path. They drifted:
// the audit lost the vendored -I entirely and refused programs the real build compiled (run
// 47612820049, smoke 382/379/3, the three net:: llvm tests). One list fixed that instance. This test
// is what keeps a fourth list from appearing quietly: an include path or a fatal-warning flag may be
// written in the constants and nowhere else in compiler/backend/llvm.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'compiler/backend/llvm.js'), 'utf8');

// The one home for the include path and the fatal-warning set. Both names must exist, and both must be
// arrays of flag literals, or the exemptions below would silently cover nothing.
const CONSTANTS = ['RUNTIME_INCLUDES', 'ANDROID_RUNTIME_INCLUDES', 'RUNTIME_FATAL_WARNINGS'];

function definitionLines(text) {
  // The whole statement a constant is declared in: from its `const NAME =` to the line that ends it.
  const lines = new Set();
  for (const name of CONSTANTS) {
    const start = text.indexOf(`const ${name} =`);
    if (start === -1) continue;
    const end = text.indexOf('\n', start);
    for (let i = text.slice(0, start).split('\n').length; i <= text.slice(0, end).split('\n').length; i++) lines.add(i);
  }
  return lines;
}

test('the runtime include path and fatal-warning flags are written only in their constants', () => {
  const text = src;
  const exempt = definitionLines(text);
  const offenders = [];
  text.split('\n').forEach((line, i) => {
    const n = i + 1;
    if (exempt.has(n)) return;
    // A literal include path or a literal -Werror flag anywhere else in the backend.
    if (/'-I'/.test(line) || /"-I"/.test(line)) offenders.push(`${n}: include path written as a literal outside the constants: ${line.trim()}`);
    if (/'-Werror/.test(line) || /"-Werror/.test(line)) offenders.push(`${n}: fatal-warning flag written as a literal outside the constants: ${line.trim()}`);
  });
  assert.deepEqual(offenders, [], `compiler/backend/llvm.js has a hand-written compile flag again. The emitted runtime is compiled in three places; the flags live in ${CONSTANTS.join(', ')} and every compile site spreads them, so a header or a warning added once is added everywhere:\n${offenders.join('\n')}`);
});

test('the constants the compile sites read actually exist', () => {
  for (const name of CONSTANTS) {
    assert.match(src, new RegExp(`const ${name} = \\[`), `${name} is gone from compiler/backend/llvm.js; the compile sites that spread it are now reading nothing`);
  }
  // The Android list is the base list plus the shim, not a second copy of the base entries.
  assert.match(src, /const ANDROID_RUNTIME_INCLUDES = \[\.\.\.RUNTIME_INCLUDES, /, 'ANDROID_RUNTIME_INCLUDES must be RUNTIME_INCLUDES plus the Android-only entries, not its own list');
});
