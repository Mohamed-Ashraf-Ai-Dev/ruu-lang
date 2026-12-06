import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, mkdirSync, mkdtempSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

// A ```console block is a shell session, and this test runs it. Every line that starts with
// "$ " is a command; the lines under it are the output the page says it printed. The commands
// run for real, in this tree, with `ruu` on the PATH pointing at bin/ruu.js, so a transcript that
// stops being true breaks the build instead of quietly misleading the next reader.
//
// The labels:
//
//   console              executed. The commands must run, and their output must be what the page
//                        shows. A command's exit status is checked when the page echoes $?.
//   console illustrative not executed: it needs files it does not create (a package on the page
//                        above, a project beside it) or it prints what this machine happens to
//                        have installed (zig, a backend). The label is the promise: a transcript
//                        that CAN run must not be marked this way.
//
// Two conventions inside an executed transcript, both of which are what the lines mean to a
// reader who types them:
//
//   $ cat FILE           the file exists and holds what is shown. The first `$ cat` of a path in
//                        a block sets the file, so the steps after it are real and a block can
//                        show a file an earlier block showed differently. A second `$ cat` of the
//                        same path in the same block is checked for real: whatever changed it
//                        (ruu add, say) has to have produced what the page shows.
//   ...                  one or more output lines are left out here, so a long listing can be
//                        quoted in part. It never hides a wrong answer: everything shown around
//                        it still has to match, in order.
//
// The transcripts on one page share one directory and run in page order, the way a reader walks
// the page: a block may use a file an earlier block on the same page created.
const FENCE = /^```([^\n`]*)\n([\s\S]*?)^```[ \t]*$/gm;
const docs = ['README.md', ...readdirSync(join(process.cwd(), 'docs')).filter((f) => f.endsWith('.md')).map((f) => join('docs', f))];
const LABELS = ['console', 'console illustrative'];

// "$ cmd" starts a step; everything up to the next one is that step's output.
function steps(body) {
  const out = [];
  for (const line of body.split('\n')) {
    if (line.startsWith('$ ')) out.push({ cmd: line.slice(2), want: [] });
    else if (out.length) out[out.length - 1].want.push(line);
  }
  for (const s of out) while (s.want.length && s.want.at(-1) === '') s.want.pop();
  return out;
}

const work = mkdtempSync(join(tmpdir(), 'ruu-transcripts-'));
test.after(() => rmSync(work, { recursive: true, force: true }));

// `ruu` inside a transcript is this tree's own bin/ruu.js, whatever the machine has installed.
const shimDir = join(work, 'bin');
mkdirSync(shimDir, { recursive: true });
writeFileSync(join(shimDir, 'ruu'), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(join(process.cwd(), 'bin', 'ruu.js'))} "$@"\n`);
chmodSync(join(shimDir, 'ruu'), 0o755);
const ENV = { ...process.env, PATH: `${shimDir}:${process.env.PATH}` };

// The path a command prints depends on where the session lives, so it comes off before the
// comparison; the page shows the name the command was given.
const normal = (text, root) => String(text).replaceAll(root, '').replace(/^\/?proj\//gm, '');

// One stream, in order, with `...` standing for any run of lines.
function matchStream(want, got, label) {
  const segments = [[]];
  for (const line of want) {
    if (line === '...') segments.push([]);
    else segments.at(-1).push(line);
  }
  let at = 0;
  for (const [i, seg] of segments.entries()) {
    if (!seg.length) continue;
    const from = i === 0 ? at : got.indexOf(seg[0], at);
    const found = i === 0 ? at : from;
    if (from < 0) assert.fail(`${label}: ${JSON.stringify(seg[0])} is not in the output: ${JSON.stringify(got)}`);
    assert.deepEqual(got.slice(found, found + seg.length), seg, `${label}: output around ${JSON.stringify(seg[0])}`);
    at = found + seg.length;
  }
  if (segments.at(-1).length) assert.equal(at, got.length, `${label}: nothing after the last line the page shows`);
}

// Two streams: the page shows them as one session, but stdout and stderr are separate pipes, so
// which of the two arrives first is a buffering detail. Each stream keeps its own order, and
// every line the page shows has to come from one of them.
function matchBoth(want, out, err, label) {
  let o = 0;
  let e = 0;
  for (const line of want) {
    if (out[o] === line) o++;
    else if (err[e] === line) e++;
    else assert.fail(`${label}: ${JSON.stringify(line)} is not the next line of stdout or stderr: ${JSON.stringify({ out: out.slice(o), err: err.slice(e) })}`);
  }
  assert.deepEqual(out.slice(o), [], `${label}: stdout has lines the page does not show`);
  assert.deepEqual(err.slice(e), [], `${label}: stderr has lines the page does not show`);
}

const sessions = [];
for (const doc of docs) {
  const all = [...readFileSync(join(process.cwd(), doc), 'utf8').matchAll(FENCE)].map((m) => ({ lang: m[1].trim(), src: m[2] }));
  const transcripts = all.map((f, i) => ({ ...f, i })).filter((f) => /^console/.test(f.lang));
  if (transcripts.length) sessions.push({ doc, transcripts });
}

test('every transcript says whether it runs', () => {
  const unknown = [];
  for (const { doc, transcripts } of sessions) {
    for (const t of transcripts) {
      if (!LABELS.includes(t.lang)) unknown.push(`${doc} fence ${t.i + 1} (${t.lang})`);
      if (!steps(t.src).length) unknown.push(`${doc} fence ${t.i + 1} (no command)`);
    }
  }
  assert.deepEqual(unknown, [], `transcripts this test cannot read: ${unknown.join(', ')}`);
});

for (const { doc, transcripts } of sessions) {
  const root = join(work, doc.replace(/[\\/.]/g, '_'));
  const cwd = join(root, 'proj');
  mkdirSync(cwd, { recursive: true });
  for (const t of transcripts) {
    if (t.lang === 'console illustrative') continue;
    test(`${doc} fence ${t.i + 1}: the session prints what the page shows`, () => {
      let status = 0;
      const declaredHere = new Set();
      for (const s of steps(t.src)) {
        const where = `${doc} fence ${t.i + 1}: $ ${s.cmd}`;
        const declared = /^cat ([^\s|>&;]+)$/.exec(s.cmd);
        const path = declared && resolve(cwd, declared[1]);
        if (declared && !path.startsWith(root)) assert.fail(`${where} names a file outside the session`);
        if (declared && !declaredHere.has(path)) {
          declaredHere.add(path);
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, `${s.want.join('\n')}\n`);
        }
        // $? is the status of the command above it, which a fresh shell cannot know.
        const r = spawnSync('sh', ['-c', s.cmd.replaceAll('$?', String(status))], { cwd, env: ENV, encoding: 'utf8' });
        status = r.status;
        const out = normal(r.stdout, root).replace(/\n$/, '').split('\n').filter((l, i, a) => !(l === '' && a.length === 1));
        const err = normal(r.stderr, root).replace(/\n$/, '').split('\n').filter((l, i, a) => !(l === '' && a.length === 1));
        if (s.want.includes('...')) matchStream(s.want, out, where);
        else matchBoth(s.want, out, err, where);
      }
    });
  }
}

function existsAt(path) {
  try {
    readFileSync(path);
    return true;
  } catch {
    return false;
  }
}
