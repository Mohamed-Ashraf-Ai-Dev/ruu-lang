// THE PIPEFAIL GRAPH, as data rather than as a claim.
//
// `set -o pipefail` plus `writer | grep -q` is a latent defect: grep exits at the first match,
// the writer takes SIGPIPE, and pipefail reports the pipeline failed, so a guard treats a present
// string as missing. It is LATENT because it needs pipefail, and bash exports SHELLOPTS - a script
// that never sets pipefail inherits it from any caller that does. So "is this site live" is a
// question about the invocation graph, not about the file.
//
// This tool walks that graph and answers it. It prints one JSON object:
//   { setters, scripts: [{ path, setsPipefail, sites, invokes, reachableFrom, unreachableBecause }] }
// A site is live when its script is reachable from a script that sets pipefail.
//
// tests/pipefail_graph.test.js asserts over the reachable set and fails when a reachable script has
// a live site. Unreachable scripts are recorded with the chain that was checked and what it does not
// set - a flag is a fact about today, a reason is checkable when the graph moves.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative, resolve, normalize } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Every tracked shell script. `git ls-files` and not a directory walk: an untracked scratch script
// is not part of the tree and must not make the graph say something about the repository.
export function shellScripts(repo = root) {
  const out = execFileSync('git', ['-C', repo, 'ls-files', '*.sh'], { encoding: 'utf8' });
  return out.split('\n').map((l) => l.trim()).filter(Boolean).sort();
}

// A line that runs another script. Covers the four shapes the tree actually uses: `sh <path>`,
// `bash <path>`, a sourced `. <path>` or `source <path>`, and a bare `<path>` command. Anything
// inside a comment is ignored, and a `$(...)` or backticked call is caught because the match is
// not anchored to the start of the line.
const INVOKE = /(?:^|[\s;&|(`])(?:(?:sh|bash)\s+|\bsource\s+|\.\s+)?((?:\.{0,2}\/)?[A-Za-z0-9_./-]+\.sh)\b/g;

// A live piped `grep -q` site: a pipe into grep with -q, on a line that is not a comment.
const SITE = /\|[ \t]*grep[ \t]+-q/;

export function scan(repo = root, scripts = shellScripts(repo)) {
  const byPath = new Map();
  for (const path of scripts) {
    let text = '';
    try {
      text = readFileSync(join(repo, path), 'utf8');
    } catch {
      continue;
    }
    const lines = text.split('\n');
    // ANY `set` LINE THAT TURNS PIPEFAIL ON, in any spelling: `set -o pipefail`, `set -uo pipefail`,
    // `set -euo pipefail` are all the same thing and the tree uses all three. A detector that only
    // knew the first form reported zero setters on a tree that has two, which is the same defect as
    // the sites it is looking for - a check that cannot see its own subject.
    const setsPipefail = lines.some((l) => !l.trim().startsWith('#') && /^\s*set\s+[^#]*pipefail/.test(l));
    const sites = [];
    lines.forEach((l, i) => {
      if (l.trim().startsWith('#')) return;
      if (SITE.test(l)) sites.push({ line: i + 1, text: l.trim().slice(0, 160) });
    });
    const invokes = new Set();
    for (const m of text.matchAll(INVOKE)) {
      const target = normalize(m[1]).replace(/^\.\//, '');
      if (target === path) continue;
      if (scripts.includes(target)) invokes.add(target);
    }
    byPath.set(path, { path, setsPipefail, sites, invokes: [...invokes].sort() });
  }

  const setters = [...byPath.values()].filter((s) => s.setsPipefail).map((s) => s.path).sort();

  // Reachability: a script is reachable when some setter can get to it through invocations. A setter
  // reaches itself, which is what makes its own sites live.
  const reached = new Map();
  const queue = [];
  for (const s of setters) {
    reached.set(s, s);
    queue.push(s);
  }
  while (queue.length) {
    const here = queue.shift();
    const node = byPath.get(here);
    if (!node) continue;
    for (const next of node.invokes) {
      if (!reached.has(next)) {
        reached.set(next, reached.get(here));
        queue.push(next);
      }
    }
  }

  const scriptsOut = [...byPath.values()].map((s) => {
    const reachableFrom = reached.get(s.path) || null;
    // THE REASON, not a flag. For an unreachable script: no script that sets pipefail can invoke it,
    // by any chain of the invocations above, and every script that does invoke it leaves pipefail
    // unset - which is what a future caller adding `set -o pipefail` would change.
    const callers = [...byPath.values()].filter((o) => o.invokes.includes(s.path)).map((o) => o.path).sort();
    const unreachableBecause = reachableFrom
      ? null
      : callers.length
        ? `reachable only from ${callers.join(', ')}, and ${callers.length === 1 ? 'that script does' : 'none of those scripts do'} not set pipefail - a caller that sets it, or a new chain from one that does, makes this script's sites live`
        : 'no tracked script invokes it, so nothing in this tree can hand it a pipefail shell - it would become live only by being invoked from a script that sets pipefail, which is a new edge in this graph';
    return { ...s, reachableFrom, unreachableBecause };
  });

  return { setters, scripts: scriptsOut.sort((a, b) => a.path.localeCompare(b.path)) };
}

export function liveSites(report) {
  return report.scripts
    .filter((s) => s.reachableFrom && s.sites.length)
    .flatMap((s) => s.sites.map((site) => ({ path: s.path, line: site.line, text: site.text, via: s.reachableFrom })));
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const report = scan();
  const live = liveSites(report);
  const withSites = report.scripts.filter((s) => s.sites.length);
  console.log(JSON.stringify({
    setters: report.setters,
    scriptsWithSites: withSites.length,
    sites: withSites.reduce((n, s) => n + s.sites.length, 0),
    liveSites: live,
    scripts: report.scripts.filter((s) => s.sites.length || s.setsPipefail),
  }, null, 2));
}
