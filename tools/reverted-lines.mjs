#!/usr/bin/env node
// WHAT A BRANCH TAKES AWAY, AND WHO WROTE IT.
//
// A branch can revert a deliberate change without touching anything main changed after the branch's
// base, so no base-versus-main comparison can see it: the line it removes was already in the base.
// That happened on 26 Dec - a gfx commit replaced main's encoded coverage blend with linear light,
// and the encoded blend was an ancestor of the branch's own base, so "does the branch delete a line
// main added since its base" answered zero. The gate caught it; this is the cheap check that would
// have caught it first.
//
// The instrument is blame. For every line a branch removes, find the commit that added that line, at
// the base, and print its subject. "added by 4b7d41ba gfx: coverage composites in sRGB, not in
// linear light" tells a reviewer in one line that the branch is undoing a deliberate fix. The
// subject is the whole point: a count says something changed, the subject says what.
//
// It reports rather than fails, because a branch editing a line someone else wrote is ordinary work.
// What is not ordinary is doing it silently, and this makes it impossible to do silently.
//
//   node tools/reverted-lines.mjs --base <rev> --head <rev> [--root <dir>] [--lines] [--json]
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const git = (rootDir, args) => execFileSync('git', args, { cwd: rootDir, encoding: 'utf8', maxBuffer: 1 << 28 });

// The base-side line numbers a diff removes, per file. -U0 so a hunk header gives the exact window.
export function removedLines(rootDir, base, head) {
  const out = git(rootDir, ['diff', '--unified=0', base, head]);
  const perFile = new Map();
  let file = null;
  let at = 0;
  for (const line of out.split('\n')) {
    if (line.startsWith('diff --git ')) { file = null; continue; }
    if (line.startsWith('+++ b/')) { file = line.slice(6); if (file !== '/dev/null') perFile.set(file, perFile.get(file) ?? []); continue; }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) { at = Number(hunk[1]); continue; }
    if (!file || !perFile.has(file)) continue;
    if (line.startsWith('-') && !line.startsWith('---')) {
      perFile.get(file).push({ line: at, text: line.slice(1) });
      at += 1;
    } else if (line.startsWith('+') && !line.startsWith('+++')) {
      // an added line does not consume a base line number
    }
  }
  return perFile;
}

// line number -> { sha, subject } for one file at one revision, from blame's porcelain output.
export function blameAt(rootDir, rev, file) {
  let out;
  try {
    out = git(rootDir, ['blame', '--line-porcelain', rev, '--', file]);
  } catch {
    return new Map();
  }
  const map = new Map();
  let sha = null;
  let summary = null;
  for (const line of out.split('\n')) {
    const header = /^([0-9a-f]{40}) \d+ (\d+)/.exec(line);
    if (header) { sha = header[1]; summary = null; map.set(Number(header[2]), { sha, subject: null }); continue; }
    if (line.startsWith('summary ')) {
      summary = line.slice(8);
      const last = [...map.keys()].pop();
      if (last !== undefined && map.get(last).subject === null) map.get(last).subject = summary;
      continue;
    }
    if (line.startsWith('\t')) {
      const last = [...map.keys()].pop();
      if (last !== undefined && map.get(last).subject === null) map.get(last).subject = summary ?? '';
    }
  }
  return map;
}

export function collect(rootDir, base, head) {
  const removals = removedLines(rootDir, base, head);
  const rows = [];
  for (const [file, lines] of removals) {
    if (!lines.length) continue;
    const blame = blameAt(rootDir, base, file);
    const own = git(rootDir, ['log', '--format=%h %s', `${base}..${head}`, '--', file])
      .split('\n').filter(Boolean);
    for (const { line, text } of lines) {
      const who = blame.get(line) ?? { sha: null, subject: null };
      rows.push({ file, line, text, sha: who.sha, subject: who.subject, own });
    }
  }
  return rows;
}

export function byCommit(rows) {
  const groups = new Map();
  for (const r of rows) {
    const key = r.sha ?? '(not in the base)';
    if (!groups.has(key)) groups.set(key, { sha: r.sha, subject: r.subject, rows: [] });
    groups.get(key).rows.push(r);
    if (!groups.get(key).subject && r.subject) groups.get(key).subject = r.subject;
  }
  return [...groups.values()].sort((a, b) => b.rows.length - a.rows.length);
}

function main(argv) {
  const arg = (name, dflt) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : dflt;
  };
  const base = arg('base');
  const head = arg('head');
  if (!base || !head) {
    console.error('usage: node tools/reverted-lines.mjs --base <rev> --head <rev> [--root <dir>] [--lines] [--json]');
    process.exit(2);
  }
  const rootDir = arg('root', root);
  const rows = collect(rootDir, base, head);
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ base, head, count: rows.length, groups: byCommit(rows) }, null, 2));
    return;
  }
  if (!rows.length) {
    console.log(`reverted-lines: this branch removes no line at all between ${base.slice(0, 8)} and ${head.slice(0, 8)}`);
    return;
  }
  const groups = byCommit(rows);
  console.log(`reverted-lines: ${rows.length} line(s) removed between ${base.slice(0, 8)} and ${head.slice(0, 8)}, added by ${groups.length} commit(s). Read the subjects.`);
  // Every line that exists in the base was added by an ANCESTOR of the base, so none of them can be
  // "added by a commit in this branch's own series": that list is empty by construction. What a
  // reviewer needs instead is the pairing - who wrote the line being removed, and what this branch's
  // own commits say they are doing in the same file. The judgement between the two subjects is the
  // reviewer's, and printing them side by side is what makes it possible.
  for (const g of groups) {
    console.log(`  ${(g.sha ?? '(unknown)').slice(0, 8)} ${g.subject ?? '(no subject)'} - ${g.rows.length} line(s)`);
    const files = [...new Set(g.rows.map((r) => r.file))];
    for (const f of files) {
      const own = g.rows.find((r) => r.file === f)?.own ?? [];
      console.log(`      ${f}: this branch's own commits on it - ${own.length ? own.join('; ') : '(none, the branch removes a line from a file it does not otherwise change)'}`);
    }
    if (argv.includes('--lines')) {
      for (const r of g.rows) console.log(`      ${r.file}:${r.line}  ${r.text.trim().slice(0, 100)}`);
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
