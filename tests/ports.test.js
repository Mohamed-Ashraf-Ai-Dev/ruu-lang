import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// A test file that declares a fixed port range claims those ports for as long as it runs, and
// node --test runs the files of a lane side by side. Two files whose declared ranges overlap bind
// the same port for some pid residues: the loser dies with EADDRINUSE and every test behind that
// bind is cancelled, which reads as a flake rather than as the collision it is.
//
// That is what happened in the lane gate on 2026-12-07. net_tcp.test.js, net_timeout.test.js,
// network.test.js and network_limits.test.js all derived their ports from process.pid % 500, so
// two children whose pids differed by a multiple of 500 computed the same numbers:
// net_timeout's PORT = 20300 + 306 = 20606 and network_limits' SILENT = 19300 + 306 + 1000 = 20606.
// The four net_timeout cases behind that bind were cancelled with
// "listen EADDRINUSE: address already in use 127.0.0.1:20606".
//
// The fix is that those files no longer choose a port: they bind 0 and read back the port the
// kernel assigned. This test keeps it that way, and fails as soon as a new file declares a range
// that overlaps another file's.

const TESTS = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(TESTS);
const SELF = fileURLToPath(import.meta.url);
const NUM = String.raw`\d+`;

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const span = (r) => (r.lo === r.hi ? `${r.lo}` : `${r.lo}-${r.hi}`);
const shift = (ranges, delta) => ranges.map((r) => ({ lo: r.lo + delta, hi: r.hi + delta, kind: r.kind }));

// Every port range one source file declares: a literal base, a bounded deterministic offset
// (a literal, or process.pid % N), resolved through the names the same file declares. A range
// drawn from Math.random() comes back with kind 'random': the file does not choose those ports,
// but it does occupy part of that span, so a fixed range landing inside it is still a collision.
export function declaredRanges(source) {
  const names = new Map();
  const decl = /^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(.+?);\s*$/;
  const pidForm = new RegExp(String.raw`^(${NUM})\s*\+\s*\(?\s*process\.pid\s*%\s*(${NUM})\s*\)?$`);
  const randomForm = new RegExp(String.raw`^(${NUM})\s*\+\s*Math\.floor\(\s*Math\.random\(\)\s*\*\s*(${NUM})\s*\)$`);
  const plusLit = new RegExp(String.raw`^(${NUM})\s*\+\s*(${NUM})$`);
  const bareLit = new RegExp(String.raw`^(${NUM})$`);
  const namePlus = new RegExp(String.raw`^([A-Za-z_$][\w$]*)\s*\+\s*(${NUM})$`);
  const nameMinus = new RegExp(String.raw`^([A-Za-z_$][\w$]*)\s*-\s*(${NUM})$`);

  const evaluate = (expr) => {
    let m;
    if ((m = expr.match(pidForm))) {
      const base = Number(m[1]);
      return [{ lo: base, hi: base + Number(m[2]) - 1, kind: 'pid' }];
    }
    if ((m = expr.match(randomForm))) {
      const base = Number(m[1]);
      return [{ lo: base, hi: base + Number(m[2]) - 1, kind: 'random' }];
    }
    if ((m = expr.match(plusLit))) {
      const v = Number(m[1]) + Number(m[2]);
      return [{ lo: v, hi: v, kind: 'fixed' }];
    }
    if ((m = expr.match(bareLit))) {
      const v = Number(m[1]);
      return [{ lo: v, hi: v, kind: 'fixed' }];
    }
    if ((m = expr.match(namePlus)) && names.has(m[1])) return shift(names.get(m[1]), Number(m[2]));
    if ((m = expr.match(nameMinus)) && names.has(m[1])) return shift(names.get(m[1]), -Number(m[2]));
    if (names.has(expr)) return names.get(expr).slice();
    return null;
  };

  for (const line of source.split('\n')) {
    const m = line.match(decl);
    if (!m) continue;
    const [, name, raw] = m;
    const expr = raw.trim();
    const ranges = evaluate(expr);
    if (!ranges) continue;
    const namesPort = /port/i.test(name);
    const chainsFromPort = [...names.keys()].some(
      (n) => /port/i.test(n) && new RegExp(`(^|[^\\w$])${escape(n)}([^\\w$]|$)`).test(expr),
    );
    if (!namesPort && !chainsFromPort) continue;
    if (!ranges.every((r) => r.lo >= 1024 && r.hi <= 65535)) continue;
    names.set(name, ranges);
  }

  const out = [];
  const seen = new Set();
  const add = (r) => {
    const key = `${r.lo}:${r.hi}:${r.kind}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(r);
  };
  for (const [name, ranges] of names) {
    for (const r of ranges) add(r);
    const use = new RegExp(String.raw`\$\{\s*${escape(name)}\s*\+\s*(${NUM})\s*\}`, 'g');
    let u;
    while ((u = use.exec(source))) for (const r of shift(ranges, Number(u[1]))) add(r);
  }
  return out;
}

// files: [{ name, ranges }]. Two ranges that overlap collide; two ranges that are both drawn from
// Math.random() are two draws and neither file declares a port, so they are not reported here.
function overlaps(files) {
  const findings = new Set();
  for (let i = 0; i < files.length; i++) {
    for (let j = i + 1; j < files.length; j++) {
      for (const a of files[i].ranges) {
        for (const b of files[j].ranges) {
          if (a.kind === 'random' && b.kind === 'random') continue;
          const lo = Math.max(a.lo, b.lo);
          const hi = Math.min(a.hi, b.hi);
          if (lo > hi) continue;
          findings.add(`${files[i].name} [${span(a)}] and ${files[j].name} [${span(b)}] both cover ${lo}-${hi}`);
        }
      }
    }
  }
  return [...findings].sort();
}

function scan(dir) {
  const found = [];
  const walk = (d) => {
    for (const entry of readdirSync(d)) {
      const path = join(d, entry);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!entry.endsWith('.test.js') || path === SELF) continue;
      const ranges = declaredRanges(readFileSync(path, 'utf8'));
      if (ranges.length) found.push({ name: relative(ROOT, path), ranges });
    }
  };
  walk(dir);
  return found;
}

test('no two test files declare port ranges that overlap', () => {
  const files = scan(TESTS);
  const findings = overlaps(files);
  assert.deepEqual(findings, [], `declared port ranges overlap:\n  ${findings.join('\n  ')}`);
});

test('the four network lane files take the port the kernel gives them', () => {
  for (const name of ['net_tcp', 'net_timeout', 'network', 'network_limits']) {
    const source = readFileSync(join(TESTS, `${name}.test.js`), 'utf8');
    assert.deepEqual(declaredRanges(source), [], `${name}.test.js declares a port; it must bind 0 and read the assigned port back`);
  }
});

test('the check reports the overlaps it is shown', () => {
  const file = (name, source) => ({ name, ranges: declaredRanges(source) });

  const a = file('a.test.js', 'const PORT = 19000 + (process.pid % 500);\n');
  assert.deepEqual(a.ranges, [{ lo: 19000, hi: 19499, kind: 'pid' }], 'a pid range must resolve to its whole span');
  const b = file('b.test.js', 'const PORT = 19000 + (process.pid % 500);\n');
  assert.equal(overlaps([a, b]).length, 1, 'two identical pid ranges must be reported');

  const c = file('c.test.js', 'const PORT = 18300 + (process.pid % 500);\nconst BAD_PORT = PORT + 1000;\n');
  assert.equal(overlaps([c, b]).length, 1, 'a derived offset that reaches into another file must be reported');

  const random = file('d.test.js', 'const port = 18000 + Math.floor(Math.random() * 4000);\n');
  assert.deepEqual(random.ranges, [{ lo: 18000, hi: 21999, kind: 'random' }]);
  assert.equal(overlaps([random, b]).length, 1, 'a fixed range inside a random one must be reported');

  const far = file('e.test.js', 'const PORT = 30000 + (process.pid % 500);\n');
  assert.deepEqual(overlaps([far, b]), [], 'disjoint ranges must not be reported');

  assert.deepEqual(declaredRanges('const server = net.createServer().listen(0, \'127.0.0.1\');\n'), [], 'binding 0 declares nothing');
  assert.deepEqual(declaredRanges('const CHUNK = 4096;\n'), [], 'a non-port constant is not a port');
});
