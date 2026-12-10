// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The web regression suite runner: every tests/*.mjs file next to this one is a suite of
// browser tests. Other agents add a file here and the suite picks it up.
//
// A suite file exports:
//   export const name = 'ui demo';
//   export const tests = [
//     { name: 'taps change the counter', async (t) => { ... } },
//   ];
// and `t` carries:
//   t.page        a fresh page in the shared browser (already open, about:blank)
//   t.build(ruu, {backend, target}) -> file:// url of the built program.html (cached)
//   t.ruu(args)   run the CLI, returns {status, stdout, stderr}
//   t.artifacts   directory for screenshots and logs (kept under tools/webharness/artifacts)
//   t.shot(img, name)  write a screenshot and return its path
//   t.suite       the suite name
//   t.log(msg)    progress line
// `expectPageErrors: true` says the page is meant to throw (a page that reports its own
// errors), so the runner will not fail the test for it.
// A test marked `xfail: true` is a known defect: the runner reports XFAIL when it fails
// (expected) and XPASS when it passes (the defect is fixed; flip it). `skip: 'why'` skips.
//
//   node tools/webharness/runner.mjs                 everything
//   node tools/webharness/runner.mjs ui wasm         suites whose name matches
//   node tools/webharness/runner.mjs --filter dot    tests whose name matches
//   node tools/webharness/runner.mjs --json out.json machine-readable report
//   node tools/webharness/runner.mjs --list          list suites and tests
//   RUU_WEB_KEEP=1                                   keep every screenshot, not just failures
import { readdirSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { launch, haveChrome, chromeBin, sleep } from './driver.mjs';
import { encode } from './png.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const testsDir = join(here, 'tests');
const artifactsRoot = join(here, 'artifacts');

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, d = null) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] ?? d : d; };
const positional = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--') && argv[i - 1] !== '--json'));

const suites = [];
for (const f of readdirSync(testsDir).filter((f) => f.endsWith('.mjs')).sort()) {
  const mod = await import(pathToFileURL(join(testsDir, f)).href);
  suites.push({ file: f, name: mod.name ?? f.replace(/\.mjs$/, ''), tests: mod.tests ?? [], mod });
}

const want = positional;
const picked = suites.filter((s) => !want.length || want.some((w) => s.name.toLowerCase().includes(w.toLowerCase()) || s.file.includes(w)));
const filter = opt('--filter');
if (flag('--list')) {
  for (const s of picked) {
    console.log(`${s.name}  (${s.file})`);
    for (const t of s.tests) console.log(`  - ${t.name}${t.xfail ? '  [known defect]' : ''}${t.skip ? `  [skip: ${t.skip}]` : ''}`);
  }
  process.exit(0);
}

if (!haveChrome) {
  console.log('no Chrome on this machine: the web suite cannot run');
  process.exit(2);
}

const keep = !!process.env.RUU_WEB_KEEP;
const timeoutMs = Number(opt('--timeout', '180000'));
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const artifacts = join(artifactsRoot, stamp);
mkdirSync(artifacts, { recursive: true });

const results = [];
const browser = await launch();
const buildCache = new Map();
const log = (...a) => console.log(...a);

function build(ruuFile, { backend = 'js', target = 'html', extra = [] } = {}) {
  const key = `${ruuFile}|${backend}|${target}|${extra.join(' ')}`;
  if (buildCache.has(key)) return buildCache.get(key);
  const out = join(artifacts, 'build', key.replace(/[^\w.-]+/g, '_'));
  mkdirSync(out, { recursive: true });
  const r = spawnSync(process.execPath, [join(repo, 'bin', 'ruu.js'), 'build', ruuFile, `--backend=${backend}`, `--target=${target}`, `--out=${out}`, ...extra], { cwd: repo, encoding: 'utf8' });
  if (r.status !== 0) {
    const e = new Error(`build failed for ${ruuFile} (${backend}/${target}):\n${(r.stderr || r.stdout || '').trim().split('\n').slice(-8).join('\n')}`);
    e.buildFailure = true;
    e.stderr = r.stderr;
    throw e;
  }
  const url = pathToFileURL(join(out, 'program.html')).href;
  buildCache.set(key, url);
  return url;
}

function ruu(args) {
  const r = spawnSync(process.execPath, [join(repo, 'bin', 'ruu.js'), ...args], { cwd: repo, encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

let failures = 0, xfails = 0, xpasses = 0, passes = 0, skips = 0;
for (const s of picked) {
  const suiteTests = s.tests.filter((t) => !filter || t.name.toLowerCase().includes(filter.toLowerCase()));
  if (!suiteTests.length) continue;
  log(`\n== ${s.name}`);
  for (const t of suiteTests) {
    if (t.skip) { log(`  skip  ${t.name} (${t.skip})`); results.push({ suite: s.name, test: t.name, status: 'skip', why: t.skip }); skips++; continue; }
    const page = await browser.page();
    const shots = [];
    const t0 = Date.now();
    const ctx = {
      page, build, ruu, artifacts, suite: s.name, log: (m) => log(`        ${m}`),
      async shot(img, name) {
        const file = join(artifacts, `${s.file.replace(/\.mjs$/, '')}-${name.replace(/[^\w.-]+/g, '_')}.png`);
        writeFileSync(file, encode(img));
        shots.push(file);
        return file;
      },
    };
    let status = 'pass', error = null;
    try {
      await Promise.race([
        t.fn(ctx),
        sleep(timeoutMs).then(() => { throw new Error(`test timed out after ${timeoutMs}ms`); }),
      ]);
    } catch (e) {
      status = t.xfail ? 'xfail' : 'fail';
      error = e && e.message ? e.message : String(e);
    }
    const health = page.health();
    await page.close().catch(() => {});
    // A page-level error fails the test unless the test is already an expected defect.
    if (status === 'pass' && !t.expectPageErrors && (health.errors.length || health.crashes.length)) {
      status = 'fail';
      error = `page reported ${health.errors.length} uncaught error(s): ${health.errors.slice(0, 3).join(' | ')}`;
    }
    if (status === 'pass' && t.xfail) { status = 'xpass'; }
    const ms = Date.now() - t0;
    results.push({ suite: s.name, test: t.name, status, ms, error, health, shots });
    if (status === 'pass') { passes++; log(`  ok    ${t.name} (${ms}ms)`); }
    else if (status === 'xfail') { xfails++; log(`  XFAIL ${t.name} (${ms}ms)  known defect: ${String(error).split('\n')[0]}`); }
    else if (status === 'xpass') { xpasses++; log(`  !! XPASS ${t.name} (${ms}ms)  the known defect no longer reproduces; drop xfail`); }
    else { failures++; log(`  FAIL  ${t.name} (${ms}ms)\n        ${String(error).split('\n').join('\n        ')}`); }
    if ((status === 'fail' || status === 'xpass') && health.errors.length) log(`        page errors: ${health.errors.slice(0, 3).join(' | ')}`);
    if (!keep && status === 'pass') for (const f of shots) { try { rmSync(f); } catch { /* gone */ } }
  }
}

await browser.close();

const summary = { stamp, chrome: chromeBin, passes, failures, xfails, xpasses, skips, results, artifacts };
writeFileSync(join(artifacts, 'report.json'), JSON.stringify(summary, null, 2));
if (opt('--json')) writeFileSync(opt('--json'), JSON.stringify(summary, null, 2));
log(`\n${passes} passed, ${failures} failed, ${xfails} known defects (xfail), ${xpasses} fixed-but-marked (xpass), ${skips} skipped`);
log(`artifacts: ${artifacts}`);
// An xfail that starts passing is a fix nobody was told about, so it fails the run too.
process.exit(failures || xpasses ? 1 : 0);
