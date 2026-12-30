// A LOOKUP RESULT MUST NOT REACH EMITTED CODE UNRESOLVED.
//
// A miss in a proof costs a leak and shows up as a number in the gate. A miss in an emission costs
// a wrong program and shows up as nothing: the compiler writes whatever the lookup returned into
// the artifact, the artifact compiles, and it fails somewhere else with a message about something
// nobody named. That is the whole reason this lint exists and the reason it is narrow.
//
// A NEAR-GUARD IS THE MOST CONVINCING KIND OF MISSING GUARD. `if (m.has(k)) return `v=${m.get(k)}``
// reads as guarded and is. `if (globals.has(k)) return `v=${globals.get(k)},${ready.get(k)}`` is
// guarded for one receiver and open for the other, and it looks exactly like the guard you wanted.
// The two tables were filled in the same loop; that is a fact about the loop, not about this line.
//
// The rule: a `X.get(...)` (or `X?.get(...)`) whose result is interpolated into a template literal,
// handed to JSON.stringify, or pushed into a line of output, without a guard in between, is a
// finding. The lookup is not the problem - a table where "not there" is a fact about the PROGRAM
// rather than a fact about the COMPILER answers 0, '' or [] and is correct. The problem is the
// result being pasted into the artifact, which turns a fact about the compiler into a fact about
// the user's program.
//
// IT MUST BE ABLE TO GO VACUOUS. A lint that stops matching - because the emitter was refactored,
// a file was renamed, or the pattern moved - would otherwise pass silently forever. So every run
// starts with SELFTEST: known-bad snippets that must be flagged and known-good ones that must not,
// and a run whose selftest does not bite exits 2. The selftest is the lint's own proof that it is
// still looking at something.
//
// Usage: node tools/lint-emitted-lookup.mjs [--quiet]
// Exit: 0 clean, 1 findings, 2 the selftest did not bite (the lint is not looking at anything).
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const backendDir = join(root, 'compiler/backend');

// The spans of a line that become emitted text: template literals, JSON.stringify arguments, and
// the string passed to a push. Offsets are absolute within the line.
function emittedSpans(line) {
  const spans = [];
  // Template literals, including nested ${...} only as far as the backtick pairing goes: an
  // interpolation may itself contain a backtick, so this walks and tracks depth crudely but
  // conservatively - an over-wide span is a false positive the selftest would catch.
  let i = 0;
  while (i < line.length) {
    if (line[i] === '`') {
      const start = i;
      i += 1;
      while (i < line.length) {
        if (line[i] === '\\') { i += 2; continue; }
        if (line[i] === '`') break;
        i += 1;
      }
      spans.push([start, Math.min(i + 1, line.length)]);
    }
    i += 1;
  }
  // JSON.stringify(...) - the argument span, to its matching close paren.
  const re = /JSON\.stringify\(/g;
  let m;
  while ((m = re.exec(line))) {
    let depth = 0, j = m.index + m[0].length - 1;
    for (; j < line.length; j += 1) {
      if (line[j] === '(') depth += 1;
      else if (line[j] === ')') { depth -= 1; if (depth === 0) break; }
    }
    spans.push([m.index + m[0].length, j]);
  }
  return spans;
}

// A `.get(` inside an emitted span, where the result is not first bound to a name on the same line.
export function findingsInLine(line) {
  // A comment is not code: the emitted-text spans of a comment are prose about a program.
  if (line.trim().startsWith('//') || line.trim().startsWith('*')) return [];
  const spans = emittedSpans(line);
  if (!spans.length) return [];
  const out = [];
  // `.get()` with no argument is not a table lookup at all: it is a call the EMITTED program makes
  // (`${x}.$r.get()`), which is text this lint must not judge.
  const re = /[A-Za-z_$][\w$?.\-\[\]'"]*\.get\((?!\s*\))/g;
  let m;
  while ((m = re.exec(line))) {
    const at = m.index;
    if (!spans.some(([a, b]) => at >= a && at < b)) continue;
    // `const x = table.get(k)` binds first and is guarded by whoever reads x; that is not this
    // rule. The pattern here is the lookup appearing INSIDE the emitted text itself.
    const before = line.slice(0, at);
    if (/(?:const|let|var)\s+[\w$]+\s*=\s*[^`]*$/.test(before)) continue;
    // A `has()` check on the same receiver, anywhere on the line, is a guard: the emitter has
    // already asked whether the key is there, so the lookup below it cannot miss.
    const recv = m[0].replace(/\.get\($/, '');
    if (line.includes(`${recv}.has(`) || line.includes(`${recv}?.has(`)) continue;
    out.push({ at, text: m[0] });
  }
  return out;
}

export function scanSource(src, file = '<src>') {
  const found = [];
  src.split('\n').forEach((line, i) => {
    for (const f of findingsInLine(line)) found.push({ file, line: i + 1, expr: f.text, text: line.trim().slice(0, 160) });
  });
  return found;
}

// Known-bad: each must be flagged. Known-good: each must not be. If a refactor of the emitter, or
// of this file, stops the pattern matching, the first group stops being flagged and the run exits 2.
const BAD = [
  'return `spawn(${JSON.stringify(this.fnNames.get(worker))}, 1)`;',
  'lines.push(`export {${this.fnNames.get(name)} as ${this.fnNames.get(name)}};`);',
  'out += `${m.get(k)};`;',
  'const s = `x ${t.get(a)} y`;',
];
const GOOD = [
  'const callee = this.fnNames.get(key); if (!callee) throw new Error("no method"); return `f(${callee})`;',
  'const n = (counts.get(k) ?? 0) + 1;',
  'for (const name of list) lines.push(`use ${name};`);',
  'return g._bareOwners.get(bare) ?? [];',
  'const v = e ? e[k] : 0; return `n=${v}`;',
];

function selftest() {
  const missed = BAD.filter((s) => findingsInLine(s).length === 0);
  const spurious = GOOD.filter((s) => findingsInLine(s).length > 0);
  if (missed.length || spurious.length) {
    for (const s of missed) console.error(`SELFTEST: a known-bad line was not flagged: ${s}`);
    for (const s of spurious) console.error(`SELFTEST: a known-good line was flagged: ${s}`);
    return false;
  }
  return true;
}

// The run happens only when this file is executed, not when it is imported for its rule (the test
// that pins the rule imports findingsInLine, and an import must not exit the process).
function main() {
  const quiet = process.argv.includes('--quiet');
  if (!selftest()) {
    console.error('lint-emitted-lookup: THE SELFTEST DID NOT BITE - this lint is not looking at anything, so a clean run would mean nothing. Fix the lint before trusting it.');
    process.exit(2);
  }
  const files = readdirSync(backendDir).filter((f) => f.endsWith('.js')).sort();
  const findings = [];
  for (const f of files) findings.push(...scanSource(readFileSync(join(backendDir, f), 'utf8'), `compiler/backend/${f}`));

  if (!quiet) {
    console.log(`lint-emitted-lookup: selftest ok (${BAD.length} known-bad flagged, ${GOOD.length} known-good clean), ${files.length} backend files scanned`);
  }
  if (!findings.length) {
    if (!quiet) console.log('lint-emitted-lookup: no lookup result reaches emitted code unresolved');
    process.exit(0);
  }
  for (const f of findings) console.error(`${f.file}:${f.line}  ${f.expr} reaches emitted text: ${f.text}`);
  console.error(`lint-emitted-lookup: ${findings.length} finding(s). Resolve the lookup or refuse at the site - do not allowlist the file.`);
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
