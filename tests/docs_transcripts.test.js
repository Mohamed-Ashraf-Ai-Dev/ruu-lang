import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, mkdirSync, mkdtempSync, chmodSync, rmSync, existsSync } from 'node:fs';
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
//   console restages     executed, and it stages its own starting files: it shows a file an
//                        earlier block on the same page showed differently. A page may do that to
//                        set up a second scenario, but it has to say so, because a block that
//                        quietly shows one file with two contents is the bug this page was fixed
//                        for. Without the label the difference fails the run (see below), and a
//                        block carrying the label has to actually restate something, so the label
//                        cannot be used as a blanket exemption.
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
//
// Because a block may set a file its own way, a page can show one file with two contents. That is
// allowed - a page may stage a second scenario, as the package conflict on PACKAGES.md does - but
// only when the file belongs to a package staged beside the project. Two versions of a file in the
// page's own project is a contradiction a reader has to resolve, and nothing else on this page
// would notice it, so it is printed as a diagnostic under a test that runs on every push. It is
// not a failure: the page may be showing a file change on purpose.
const FENCE = /^```([^\n`]*)\n([\s\S]*?)^```[ \t]*$/gm;
const docs = ['README.md', ...readdirSync(join(process.cwd(), 'docs')).filter((f) => f.endsWith('.md')).map((f) => join('docs', f))];
const LABELS = ['console', 'console illustrative', 'console restages'];

// WHAT A SESSION NEEDS, declared on the fence: "console needs=checkout,toolchain". A session that
// needs something this machine does not have is REFUSED, with what was looked for printed, rather
// than passing silently: a transcript that cannot run must not read as green. The needs are
//   checkout   the session runs against the repository checkout, so it runs in this tree instead of
//              the page's own temporary directory, and it may not stage files with `$ cat`
//              (that would write into the tree). Every command in such a session is the page
//              showing a real checkout, which no temporary directory can imitate.
//   toolchain  a zig the compiler can find. REFERENCE.md's two blocks depend on the declared
//              absence RUU_NO_TOOLCHAIN=1, so it is lifted only for a session that says it needs a
//              toolchain, and the ambient RUU_ZIG is passed through.
//   dist       a built release beside the checkout (dist/SHA256SUMS.txt), which is what the
//              verification step on INSTALL.md reads.
//   network    a Node.js distribution already in .dist-cache, or RUU_ALLOW_NETWORK=1. The release
//              build downloads one for the target platform when the cache is empty, and a smoke run
//              must never depend on the network: the cache is read, never a handshake timed, so the
//              answer is deterministic. A developer with network opts in with the variable.
//   fresh-cache  the session must build the runtime as a first build, because the page shows the
//              notice a first build prints. The harness gives it a HOME of its own, so the runtime
//              cache under ~/.cache/ruu/rt starts empty and the notice is certain rather than
//              depending on whether this machine happens to have built before.
const NEEDS = ['checkout', 'toolchain', 'dist', 'network', 'fresh-cache'];
const needsOf = (lang) => {
  const m = / needs=([a-z,-]+)$/.exec(lang);
  return m ? m[1].split(',').filter(Boolean) : [];
};
const bareLabel = (lang) => lang.replace(/ needs=[a-z,-]+$/, '');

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
// A `console needs=checkout` session runs in the tree, and the release build on INSTALL.md writes
// dist/ there. Whatever the checkout gained while this file ran is removed at the end - only the
// entries that were not there when it started, never a blanket clean and never a reset, so a run
// cannot take away anything it did not make. The sessions on one page share the tree, which is why
// this is one cleanup for the whole file and not one per session.
const checkoutBefore = new Set(readdirSync(process.cwd()));
test.after(() => {
  rmSync(work, { recursive: true, force: true });
  for (const entry of readdirSync(process.cwd())) {
    if (!checkoutBefore.has(entry)) rmSync(join(process.cwd(), entry), { recursive: true, force: true });
  }
});

// `ruu` inside a transcript is this tree's own bin/ruu.js, whatever the machine has installed.
const shimDir = join(work, 'bin');
mkdirSync(shimDir, { recursive: true });
writeFileSync(join(shimDir, 'ruu'), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(join(process.cwd(), 'bin', 'ruu.js'))} "$@"\n`);
chmodSync(join(shimDir, 'ruu'), 0o755);
// No toolchain, ON EVERY MACHINE, INCLUDING THE PROBES THE PATH CANNOT REACH. Two blocks on
// REFERENCE.md state what a machine without a native toolchain prints (`ruu backends`, and the llvm
// build that refuses), and that claim is only checkable if the run is the same everywhere.
// Filtering the PATH and deleting RUU_ZIG was not enough: findZig (compiler/backend/llvm.js) also
// probes <repo>/zig/zig and <repo>/../zig/zig, so a worktree that merely sits beside a toolchain -
// /tmp/land2 with a zig at /tmp/zig, or a checkout that carries zig/zig - reported "ready" where
// the page says "unavailable", and this test went red for a reason that was about the box rather
// than the code. The declared absence RUU_NO_TOOLCHAIN=1 short-circuits every candidate, so the
// verdict is a property of the code. What a wrong answer looks like on each machine: on a box with
// no zig anywhere it is invisible, because the probes find nothing either way, and on a box with a
// zig beside the checkout it is the transcript diff itself - "ready" where the page says
// "unavailable". The assertion below is what gives the declaration teeth on BOTH machines, because
// it plants a discoverable toolchain and requires the declaration to win.
const noZigPath = process.env.PATH.split(':').filter((d) => d && !existsSync(join(d, 'zig'))).join(':');
const ENV = { ...process.env, PATH: `${shimDir}:${noZigPath}`, RUU_NO_TOOLCHAIN: '1' };
delete ENV.RUU_ZIG;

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

// One expected line against one produced line. A `...` INSIDE the page's line stands for the part
// the machine decides - a cache name, a size - and matches any run of characters, so a line that
// carries a hash can still be shown and checked.
function lineMatches(want, got) {
  if (!want.includes('...')) return want === got;
  const parts = want.split('...').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${parts.join('.*')}$`).test(got);
}

// Two streams: the page shows them as one session, but stdout and stderr are separate pipes, so
// which of the two arrives first is a buffering detail. Each stream keeps its own order, every line
// the page shows has to come from one of them, and a line that is exactly `...` leaves out whatever
// came next in BOTH streams - which is how a first-build notice can be elided where it does not
// print. Nothing is dropped silently: the elision is the page saying a line was left out.
function matchBoth(want, out, err, label) {
  let o = 0;
  let e = 0;
  for (let i = 0; i < want.length; i++) {
    const line = want[i];
    if (line === '...') {
      let j = i + 1;
      while (j < want.length && want[j] === '...') j++;
      if (j >= want.length) {
        o = out.length;
        e = err.length;
        break;
      }
      const next = want[j];
      while (o < out.length && !lineMatches(next, out[o])) o++;
      while (e < err.length && !lineMatches(next, err[e])) e++;
      continue;
    }
    if (o < out.length && lineMatches(line, out[o])) o++;
    else if (e < err.length && lineMatches(line, err[e])) e++;
    else assert.fail(`${label}: ${JSON.stringify(line)} is not the next line of stdout or stderr: ${JSON.stringify({ out: out.slice(o), err: err.slice(e) })}`);
  }
  assert.deepEqual(out.slice(o), [], `${label}: stdout has lines the page does not show`);
  assert.deepEqual(err.slice(e), [], `${label}: stderr has lines the page does not show`);
}

// Every file a page shows with `$ cat`, in page order, so two blocks showing one file with
// different contents can be compared. A `$ cat` inside a transcript is the page telling the
// reader what the file holds at that moment.
function shownFiles(doc) {
  const shown = [];
  const all = [...readFileSync(join(process.cwd(), doc), 'utf8').matchAll(FENCE)].map((m) => ({ lang: m[1].trim(), src: m[2] }));
  all.forEach((f, i) => {
    if (!/^console/.test(f.lang)) return;
    for (const s of steps(f.src)) {
      const m = /^cat ([^\s|>&;]+)$/.exec(s.cmd);
      if (m) shown.push({ block: i + 1, lang: f.lang, path: m[1], content: s.want.join('\n') });
    }
  });
  return shown;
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
      if (!LABELS.includes(bareLabel(t.lang))) unknown.push(`${doc} fence ${t.i + 1} (${t.lang})`);
      for (const need of needsOf(t.lang)) {
        if (!NEEDS.includes(need)) unknown.push(`${doc} fence ${t.i + 1} (unknown need ${need})`);
      }
      if (needsOf(t.lang).includes('checkout') && steps(t.src).some((st) => /^cat [^\s|>&;]+$/.test(st.cmd))) {
        unknown.push(`${doc} fence ${t.i + 1} (a checkout session stages files with $ cat, which would write into the tree)`);
      }
      if (!steps(t.src).length) unknown.push(`${doc} fence ${t.i + 1} (no command)`);
    }
  }
  assert.deepEqual(unknown, [], `transcripts this test cannot read: ${unknown.join(', ')}`);
});

// IS A DECLARED NEED MET HERE? Each answer names what it looked for, so a refusal to run can say
// why rather than reading as a pass. The toolchain answer is asked of the compiler itself with the
// declared absence lifted, so it is the same verdict the build would reach.
let toolchainAnswer;
function toolchainPath() {
  if (toolchainAnswer !== undefined) return toolchainAnswer;
  const probe = join(work, 'findzig-needs.mjs');
  writeFileSync(probe, `import { llvmInternals } from ${JSON.stringify(join(process.cwd(), 'compiler', 'backend', 'llvm.js'))};\nprocess.stdout.write(String(llvmInternals.findZig()));\n`);
  const r = spawnSync(process.execPath, [probe], { encoding: 'utf8', cwd: process.cwd(), env: { ...process.env, RUU_NO_TOOLCHAIN: '' } });
  const found = r.status === 0 ? r.stdout.trim() : '';
  toolchainAnswer = found && found !== 'null' ? found : null;
  return toolchainAnswer;
}
const MET = {
  checkout: () => (existsSync(join(process.cwd(), 'package.json')) && existsSync(join(process.cwd(), 'bin', 'ruu.js'))
    ? null
    : 'no package.json and bin/ruu.js in the tree this test runs from'),
  toolchain: () => (toolchainPath() ? null : 'the compiler found no zig (RUU_ZIG is unset and there is none on the PATH or beside the checkout)'),
  dist: () => (existsSync(join(process.cwd(), 'dist', 'SHA256SUMS.txt')) ? null : 'no dist/SHA256SUMS.txt beside the checkout, so no release has been built'),
  'fresh-cache': () => null,
  network: () => {
    if (process.env.RUU_ALLOW_NETWORK === '1') return null;
    const cache = join(process.cwd(), '.dist-cache');
    const cached = existsSync(cache) && readdirSync(cache).some((f) => /^node-v.*-linux-x64\.(tar\.xz|zip)$/.test(f));
    return cached ? null : 'no Node.js distribution for linux-x64 in .dist-cache and RUU_ALLOW_NETWORK is not 1, so the release build would have to download one';
  },
};

for (const { doc, transcripts } of sessions) {
  const root = join(work, doc.replace(/[\\/.]/g, '_'));
  const cwd = join(root, 'proj');
  mkdirSync(cwd, { recursive: true });
  for (const t of transcripts) {
    if (bareLabel(t.lang) === 'console illustrative') continue;
    test(`${doc} fence ${t.i + 1}: the session prints what the page shows`, (tc) => {
      const needs = needsOf(t.lang);
      const missing = needs.filter((n) => MET[n]());
      if (missing.length) {
        tc.skip(`not run, this session needs ${missing.join(' and ')}: ${missing.map((n) => MET[n]()).join('; ')}`);
        return;
      }
      // A checkout session runs where the repository is, because that is what the page shows; every
      // other session runs in its own directory so a `$ cat` cannot write into the tree.
      const runCwd = needs.includes('checkout') ? process.cwd() : cwd;
      let runEnv = needs.includes('toolchain') ? { ...process.env, PATH: `${shimDir}:${noZigPath}` } : ENV;
      if (needs.includes('fresh-cache')) {
        const home = join(root, 'home');
        mkdirSync(home, { recursive: true });
        runEnv = { ...runEnv, HOME: home };
      }
      let status = 0;
      const declaredHere = new Set();
      for (const s of steps(t.src)) {
        const where = `${doc} fence ${t.i + 1}: $ ${s.cmd}`;
        const declared = /^cat ([^\s|>&;]+)$/.exec(s.cmd);
        const path = declared && resolve(runCwd, declared[1]);
        if (declared && !path.startsWith(root)) assert.fail(`${where} names a file outside the session`);
        if (declared && !declaredHere.has(path)) {
          declaredHere.add(path);
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, `${s.want.join('\n')}\n`);
        }
        // $? is the status of the command above it, which a fresh shell cannot know.
        const r = spawnSync('sh', ['-c', s.cmd.replaceAll('$?', String(status))], { cwd: runCwd, env: runEnv, encoding: 'utf8' });
        status = r.status;
        const strip = needs.includes('checkout') ? process.cwd() : root;
        const out = normal(r.stdout, strip).replace(/\n$/, '').split('\n').filter((l, i, a) => !(l === '' && a.length === 1));
        const err = normal(r.stderr, strip).replace(/\n$/, '').split('\n').filter((l, i, a) => !(l === '' && a.length === 1));
        matchBoth(s.want, out, err, where);
      }
    });
  }
}

// The first `$ cat` of a path inside a block is what that block says the file holds; a later one
// in the same block is an assertion the transcript already checks, so only the first counts here.
const pageLabels = new Map();
const pageFiles = new Map();
for (const doc of docs) {
  const labels = [...readFileSync(join(process.cwd(), doc), 'utf8').matchAll(FENCE)].map((m) => m[1].trim());
  pageLabels.set(doc, labels);
  const files = new Map();
  for (const s of shownFiles(doc)) {
    if (!files.has(s.block)) files.set(s.block, new Map());
    if (!files.get(s.block).has(s.path)) files.get(s.block).set(s.path, s.content);
  }
  pageFiles.set(doc, files);
}

function differences() {
  const out = [];
  for (const [doc, files] of pageFiles) {
    const byPath = new Map();
    for (const [block, paths] of files) {
      for (const [path, content] of paths) {
        if (!byPath.has(path)) byPath.set(path, []);
        byPath.get(path).push({ block, content });
      }
    }
    for (const [path, list] of byPath) {
      if (new Set(list.map((s) => s.content)).size < 2) continue;
      const blocks = [...new Set(list.map((s) => s.block))];
      const silent = blocks.slice(1).every((b) => pageLabels.get(doc)[b - 1] === 'console restages');
      out.push({ doc, path, blocks, silent });
    }
  }
  return out;
}

test('no page shows one file with two contents unless a block says it restages', () => {
  const unexplained = differences().filter((d) => !d.silent);
  assert.deepEqual(
    unexplained.map((d) => `${d.doc}: ${d.path} is shown with different contents in blocks ${d.blocks.join(' and ')}`),
    [],
    'a block that shows a file differently from an earlier block on the same page has to carry the console restages label, and that label has to restate something real',
  );
});

test('a block marked console restages restates something', () => {
  const diffs = differences();
  const wrong = [];
  for (const [doc, files] of pageFiles) {
    for (const [block, paths] of files) {
      if (pageLabels.get(doc)[block - 1] !== 'console restages') continue;
      const restates = diffs.some((d) => d.doc === doc && d.blocks.includes(block) && d.path && paths.has(d.path));
      if (!restates) wrong.push(`${doc} block ${block}`);
    }
  }
  assert.deepEqual(wrong, [], `marked console restages but restates nothing: ${wrong.join(', ')}`);
});

function existsAt(path) {
  try {
    readFileSync(path);
    return true;
  } catch {
    return false;
  }
}

// THE DECLARED ABSENCE HAS TEETH ON EVERY MACHINE, not only on the one that happens to have a zig
// beside the checkout. The two REFERENCE.md blocks above depend on findZig reporting nothing, so it
// is asked directly here: with a stand-in toolchain planted in RUU_ZIG and the declaration set, it
// must find nothing; with the declaration absent it must find the stand-in. The second half is the
// control that keeps the first from passing on a machine where nothing is discoverable anyway, and
// the stand-in answers `version` the way a real zig does, which is all findZig asks of a candidate.
test('the declared absence beats a toolchain that is right there', () => {
  const fake = join(work, 'fake-zig');
  writeFileSync(fake, '#!/bin/sh\nif [ "$1" = version ]; then echo 0.17.1; exit 0; fi\nexit 0\n');
  chmodSync(fake, 0o755);
  const probe = join(work, 'findzig.mjs');
  writeFileSync(probe,
    `import { llvmInternals } from ${JSON.stringify(join(process.cwd(), 'compiler', 'backend', 'llvm.js'))};\n` +
    'process.stdout.write(String(llvmInternals.findZig()));\n');
  const run = (extra) => spawnSync(process.execPath, [probe], {
    encoding: 'utf8',
    cwd: process.cwd(),
    env: { ...process.env, RUU_ZIG: fake, ...extra },
  });
  const declared = run({ RUU_NO_TOOLCHAIN: '1' });
  assert.equal(declared.status, 0, declared.stderr);
  assert.equal(declared.stdout, 'null',
    `RUU_NO_TOOLCHAIN=1 must find no toolchain even with one named in RUU_ZIG, and it found ${declared.stdout}`);
  const control = run({ RUU_NO_TOOLCHAIN: '' });
  assert.equal(control.status, 0, control.stderr);
  assert.equal(control.stdout, fake,
    `the control must find the stand-in in RUU_ZIG, or the assertion above is measuring nothing: ${control.stdout}`);
});
