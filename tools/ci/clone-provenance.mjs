// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A CLONE OF A WORKING TREE LOOKS EXACTLY LIKE A CLONE OF THE REPOSITORY. On 25 Dec the compiler lane's
// /tmp/b51 and /tmp/b52 were cloned from /tmp/w1, another lane's working tree, so their origin was that
// tree and their origin/main was that tree's local main branch - 1423 commits from the real one. The
// lane read "origin/main is now 88d0ff6c" and started rebasing a 21-file patch onto a history that is
// not main. Nothing in the output of a clone says which kind it is; only the origin URL does.
//
// What caught it was an inference from a contradiction: a base the lane had been told main contained
// was in NO branch of that clone, which is impossible for a ref a fetch just fast-forwarded. A guard is
// better than an inference, so this reads the URL and says it out loud either way.
//
// THE SECOND QUESTION IN THE SAME FAMILY: a fetch that changes nothing looks exactly like a fetch that
// worked. A fetch into an existing branch that is not a fast-forward is a no-op - no error, no output,
// exit 0 - and a push of that ref then carries a lineage nobody meant to send. The defence is not the
// exit code: it is naming the hash you meant to send and reading the ref back. That is --verify-ref.
//
// Usage:
//   node tools/ci/clone-provenance.mjs --repo /path/to/clone
//   node tools/ci/clone-provenance.mjs --repo /path/to/clone --verify-ref refs/heads/fix/x --expect <40-hex> [--remote origin]
// Exit: 0 the origin is a URL (and the ref, if asked, reads back as expected); 1 it is a filesystem
// path or the ref does not match; 2 the check could not run - and a check that could not run is not a
// pass.
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i === -1 ? null : args[i + 1]; };
const repo = flag('--repo') ?? process.cwd();
const ref = flag('--verify-ref');
const expect = flag('--expect');
// The ref is read back from a named remote: origin is the one whose URL decides provenance, but a
// lane may be verifying what a different remote holds.
const remote = flag('--remote') ?? 'origin';

const git = (a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
const origin = git(['remote', 'get-url', 'origin']);
if (origin.status !== 0) {
  console.error(`clone-provenance: FAIL - ${repo} has no origin: ${(origin.stderr || '').trim() || `exit ${origin.status}`}`);
  process.exit(1);
}
const rawUrl = origin.stdout.trim();
// A remote URL can carry a token in its userinfo, and this line goes into CI logs. The provenance is
// the host and the path; the credential is not provenance and must never be printed.
const url = rawUrl.replace(/^([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^@/]*@/, '$1***@');

// A URL has a scheme and a host. A filesystem path has neither, and it is the one that answers ancestry
// about somebody else's working tree. Printed either way, because provenance on the record is the
// point: the next reader should not have to infer where a clone came from.
const isPath = /^\//.test(rawUrl) || /^\.\.?\//.test(rawUrl) || /^[A-Za-z]:[\\/]/.test(rawUrl)
  || (!/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(rawUrl) && !/^[^/]+@[^/]+:/.test(rawUrl));
console.log(`clone-provenance: origin of ${repo} is ${url}`);
if (isPath) {
  console.error(`clone-provenance: FAIL - that is a filesystem path, not a URL. This clone was made from another working tree, so its origin/main is that tree's local branch and every ancestry answer from it is about the wrong history. Clone from the repository URL instead.`);
  process.exit(1);
}

if (ref) {
  if (!expect || !/^[0-9a-f]{40}$/.test(expect)) {
    console.error('clone-provenance: FAIL - --verify-ref needs --expect <40-hex>; a ref read back is compared to a hash, not to a feeling');
    process.exit(2);
  }
  const ls = git(['ls-remote', remote, ref]);
  if (ls.status !== 0) {
    console.error(`clone-provenance: FAIL - ls-remote ${ref} failed: ${(ls.stderr || '').trim() || `exit ${ls.status}`}`);
    process.exit(2);
  }
  const got = (ls.stdout.trim().split('\n')[0] ?? '').split('\t')[0] || '';
  console.log(`clone-provenance: ${ref} reads back as ${got || '<absent>'}, expected ${expect}`);
  if (got !== expect) {
    console.error(`clone-provenance: FAIL - ${ref} is ${got || '<absent>'} and ${expect} was meant to be sent. A fetch that changed nothing looks exactly like a fetch that worked, and a push carries whatever the ref is.`);
    process.exit(1);
  }
}
console.log('clone-provenance: OK');
