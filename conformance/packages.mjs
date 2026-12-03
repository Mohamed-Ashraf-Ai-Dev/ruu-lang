// Package conformance: builds project trees (path dep + git dep at an exact rev) in a temp dir,
// runs `ruu add`, then compares run / js / llvm / wasm on the project's main.ruu.
// Usage: node conformance/packages.mjs   (exit 1 on MISMATCH or setup failure)
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'bin', 'ruu.js');
const sh = (cmd, args, o = {}) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 120000, ...o });
const w = (p, s) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, s); };
const manifest = (name, version, entry) => JSON.stringify({ name, version, entry, dependencies: {} }) + '\n';

const base = mkdtempSync(join(tmpdir(), 'ruu-pkg-'));
w(join(base, 'util/ruu.json'), manifest('util', '1.0.0', 'lib.ruu'));
w(join(base, 'util/lib.ruu'),
  'pub fn double(x: int32) -> int32 { return x * 2; }\n' +
  'pub fn div(a: int32, b: int32) -> int32 {\n  return a / b;\n}\n');
w(join(base, 'gitdep/ruu.json'), manifest('gitdep', '0.3.0', 'g.ruu'));
w(join(base, 'gitdep/g.ruu'), 'pub fn greet(n: string) -> string { return "hi " + n; }\n');
const g = (...a) => sh('git', ['-c', 'user.email=c@c', '-c', 'user.name=c', ...a], { cwd: join(base, 'gitdep') });
g('init', '-q'); g('add', '-A'); g('commit', '-qm', 'c1');
const rev = g('rev-parse', 'HEAD').stdout.trim();
// a later commit that must NOT be picked up: the dep is pinned to the first rev
w(join(base, 'gitdep/g.ruu'), 'pub fn greet(n: string) -> string { return "CHANGED " + n; }\n');
g('add', '-A'); g('commit', '-qm', 'c2');

const projects = {
  ok: 'import util;\nimport gitdep;\nfn main() {\n  print(to_string(util::double(21)));\n  print(gitdep::greet("ruu"));\n}\n',
  trap: 'import util;\nfn main() {\n  print("before");\n  print(to_string(util::div(7, 0)));\n  print("after");\n}\n',
};
const results = []; let bad = 0;
for (const [name, src] of Object.entries(projects)) {
  const app = join(base, 'app-' + name);
  w(join(app, 'ruu.json'), manifest('app', '0.1.0', 'main.ruu'));
  w(join(app, 'main.ruu'), src);
  const adds = [['add', '../util'], ['add', `git+file://${base}/gitdep#${rev}`]];
  let setup = true;
  for (const a of adds) { const r = sh(process.execPath, [CLI, ...a], { cwd: app }); if (r.status !== 0) { console.log(`SETUP-FAIL ${name}: ruu ${a.join(' ')}\n${r.stdout}${r.stderr}`); setup = false; } }
  if (!setup) { bad++; continue; }
  const norm = (s) => s.split(app + '/').join('').split(base).join('<tmp>').split('\n').filter((l) => !/ExperimentalWarning: WASI|--trace-warnings/.test(l)).join('\n');
  const cells = {};
  const rr = sh(process.execPath, [CLI, 'run', 'main.ruu'], { cwd: app });
  cells.run = { out: rr.stdout, code: rr.status, err: norm(rr.stderr) };
  for (const b of ['js', 'llvm', 'wasm']) {
    const out = join(app, 'out-' + b);
    const bd = sh(process.execPath, [CLI, 'build', 'main.ruu', `--backend=${b}`, `--out=${out}`], { cwd: app });
    if (bd.status !== 0) { cells[b] = { refused: norm((bd.stdout + bd.stderr).trim()) }; continue; }
    const r = b === 'llvm' ? sh(join(out, 'program'), [], { cwd: app }) : sh(process.execPath, [join(out, 'program.mjs')], { cwd: app });
    cells[b] = { out: r.stdout, code: r.status, err: norm(r.stderr) };
  }
  const ref = cells.run;
  const row = { project: name, ref: { stdout: ref.out, code: ref.code, stderr: ref.err }, cells: {} };
  for (const b of ['js', 'llvm', 'wasm']) {
    const c = cells[b];
    let cls;
    if (c.refused !== undefined) cls = 'REFUSED';
    else if (c.out === ref.out && c.code === ref.code && c.err === ref.err) cls = 'PASS';
    else cls = 'MISMATCH';
    if (cls === 'MISMATCH') bad++;
    row.cells[b] = cls;
    console.log(`${name} ${b}: ${cls}` + (cls === 'REFUSED' ? ' - ' + c.refused.split('\n')[0] : '') +
      (cls === 'MISMATCH' ? `\n  ref: ${JSON.stringify(ref)}\n  got: ${JSON.stringify(c)}` : ''));
  }
  row.ref_ok = name === 'ok' ? ref.out === '42\nhi ruu\n' : true;   // oracle: pinned rev, not the later commit
  if (!row.ref_ok) { bad++; console.log('ORACLE-FAIL ok: got ' + JSON.stringify(ref.out)); }
  results.push(row);
}
writeFileSync(join(ROOT, 'conformance', 'packages-results.json'), JSON.stringify({ rev, results }, null, 2) + '\n');
rmSync(base, { recursive: true, force: true });
console.log(bad ? `packages: ${bad} problem(s)` : 'packages: ok');
process.exit(bad ? 1 : 0);
