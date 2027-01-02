// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// THE WRAPPER A LANE RUNS BEFORE IT QUOTES A SHA. tools/ci/clone-provenance.mjs answers both questions
// about a clone - is the origin a URL, and does a named ref read back as the hash you meant - but a
// guard nothing calls is a comment, and on 1 January 2027 a lane measured 46 refs against a main 28
// commits old and called it "at main" while that guard sat in the tree, called by nothing.
//
// So this is the call. It answers one question in one line, the line a report should quote:
//
//   origin/main = f454d766ee8ee2b336a7693b977e0e7a9e8c0495 (live main, 2027-01-02T07:52:10Z)
//
// and it exits non-zero when the line would be a lie. It refuses rather than falling back: if the
// clone's origin is a working tree, or the fetch does not move the ref to what origin advertises, there
// is no stamp to print and nothing downstream should quote one.
//
// Usage:
//   node tools/ci/read-at.mjs                       # main against its own remote
//   node tools/ci/read-at.mjs --ref refs/heads/fix/x
//   node tools/ci/read-at.mjs --repo /path/to/clone --remote upstream
// Exit: 0 stamped; 1 the clone or the ref is not what it claims; 2 the check could not run.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (n, d = null) => { const i = args.indexOf(n); return i === -1 ? d : args[i + 1]; };
const repo = flag('--repo', process.cwd());
const ref = flag('--ref', 'refs/heads/main');
const remote = flag('--remote', 'origin');
const git = (...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' });

// 1. PROVENANCE FIRST, because a clone of a working tree answers ancestry about that tree and every
//    number after it would be about the wrong history. The guard owns that judgement; do not repeat it.
const prov = spawnSync(process.execPath, [join(here, 'clone-provenance.mjs'), '--repo', repo], { encoding: 'utf8' });
process.stdout.write(prov.stdout ?? '');
if (prov.status !== 0) {
  process.stderr.write(prov.stderr ?? '');
  process.exit(prov.status === 2 ? 2 : 1);
}

// 2. WHAT ORIGIN ADVERTISES, read live. This is the only sha in the whole procedure that is not the
//    clone's own opinion, which is why it is the one the fetch is compared against.
const live = git('ls-remote', remote, ref);
if (live.status !== 0) {
  console.error(`read-at: FAIL - ls-remote ${remote} ${ref} failed: ${(live.stderr || '').trim() || `exit ${live.status}`}`);
  process.exit(2);
}
const advertised = (live.stdout.trim().split('\n')[0] ?? '').split('\t')[0] || '';
if (!/^[0-9a-f]{40}$/.test(advertised)) {
  console.error(`read-at: FAIL - ${remote} advertises no ${ref} (got '${advertised}'); there is nothing to stamp`);
  process.exit(2);
}

// 3. THE FETCH, THEN THE REF THE CLONE ACTUALLY HOLDS. A fetch that cannot update is silent, so the
//    exit code proves nothing: the comparison below is the check.
const fetched = git('fetch', '-q', remote, ref);
if (fetched.status !== 0) {
  console.error(`read-at: FAIL - git fetch ${remote} ${ref} failed: ${(fetched.stderr || '').trim() || `exit ${fetched.status}`}`);
  process.exit(2);
}
const local = git('rev-parse', '--verify', '--quiet', `${remote}/${ref.replace(/^refs\/heads\//, '')}`);
const held = local.status === 0 ? local.stdout.trim() : '';
if (held !== advertised) {
  console.error(`read-at: FAIL - ${remote}/${ref.replace(/^refs\/heads\//, '')} is ${held || '<absent>'} and ${remote} advertises ${advertised}. A fetch that changed nothing looks exactly like a fetch that worked, and every number taken from this clone would be about the older tree.`);
  process.exit(1);
}

// 4. THE STAMP. The time is part of it: this line is a statement about a clone and a moment, not a
//    property of the clone - a proof that a fetch works has a half-life of one landing.
console.log(`${ref.replace(/^refs\/heads\//, '')} = ${held} (live ${ref.replace(/^refs\/heads\//, '')}, ${new Date().toISOString().replace(/\.\d+Z$/, 'Z')})`);
