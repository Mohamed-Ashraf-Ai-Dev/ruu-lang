// WHICH LANES A CHANGE HAS TO RUN, decided from what the tests READ.
//
// The gate runs four lanes of the suite because the suite is the critical path (2029 s and 2834 s in
// runs 51084154125 and 51079570524, against 91-121 s of device archive builds and 10-33 s of zig
// install). Most of that time is answering a question the change did not ask: a one-line docs change
// runs the compiler's tests, and a compiler change runs the docs tests.
//
// THE OBVIOUS FILTER IS WRONG, and this module exists because of why. "A docs change cannot break the
// compiler" is true of the compiler and false of the suite: 38 test files read docs/, so a docs change
// can break 38 tests, and nine read .github/workflows. Skipping a lane by the shape of the change
// would skip the tests most likely to catch it, which is a green that passes over something it never
// looked at.
//
// So the rule is not "which lanes does this kind of change need" but "which lanes own a test that
// reads a file this change touched". A lane is omitted only when no test in it reads any changed
// file. When nothing in the map matches - a change to a file no test mentions - the answer is EVERY
// LANE, because the safe default is to run.
//
// The read-map is derived from the tests' own source: the path literals they mention. It is a
// heuristic and it is deliberately biased: a test that builds a path at runtime reads nothing here,
// which can only ADD lanes (an unmatched change runs everything), never remove one for a file that
// is genuinely read under a literal path. The failure it can produce is a slow gate, not a green one.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// A path literal that names a repository file. Kept narrow: a bare word is not a path, and a
// template with a substitution in it is not a literal this module can resolve.
const PATH_LITERAL = /['"`]((?:[\w.-]+\/)*[\w.-]+\.(?:js|mjs|cjs|ruu|md|json|yml|yaml|txt|c|h|cc|sh|py|toml))['"`]/g;

// Every file a test mentions, relative to the repo root.
export function readMap(root, testFiles) {
  const map = new Map();
  for (const file of testFiles) {
    const text = readFileSync(join(root, 'tests', file), 'utf8');
    const paths = new Set();
    for (const m of text.matchAll(PATH_LITERAL)) {
      const p = m[1];
      // A literal that is only a basename says nothing about which directory it lives in; keep it
      // anyway, because a change to a file of that name is a change this test may read, and the
      // match below compares on both the full path and the basename for exactly that reason.
      paths.add(p);
    }
    map.set(file, paths);
  }
  return map;
}

// The lanes to run for `changed`, given the partition and the read-map.
//
// `lanes` is an array of arrays of test filenames, as tools/test-lanes.mjs --lane N --list prints it.
// The answer is the sorted list of lane indices whose tests read at least one changed file. An empty
// answer is not allowed: it becomes every lane, because "nothing matched" means the map does not know
// this change, and the map not knowing is not evidence that the change is safe.
export function selectLanes({ changed, lanes, map }) {
  const wanted = new Set();
  const changedFull = new Set(changed);
  const changedBase = new Set(changed.map((c) => c.split('/').pop()));
  for (let i = 0; i < lanes.length; i++) {
    for (const test of lanes[i]) {
      const reads = map.get(test);
      if (!reads) continue;
      for (const p of reads) {
        if (changedFull.has(p) || changedBase.has(p.split('/').pop())) { wanted.add(i); break; }
      }
      if (wanted.has(i)) break;
    }
  }
  if (wanted.size === 0) return lanes.map((_, i) => i);
  return [...wanted].sort((a, b) => a - b);
}

// Every test file in tests/, which is the pool the partition draws from. Own-job files are included
// here on purpose: they read files too, and a change they read is a change their job has to run for.
export function testFiles(root) {
  return readdirSync(join(root, 'tests')).filter((f) => f.endsWith('.test.js')).sort();
}
