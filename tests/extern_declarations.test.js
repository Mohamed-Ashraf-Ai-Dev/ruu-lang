import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

// A declaration that disagrees with the C it calls is a class of bug, not an instance: on 14 Dec a
// hand-written extern declared stbi_write_png_to_func's 7th argument (the stride) as int instead of
// ptrdiff_t, and because the 7th argument travels on the STACK the upper half of the slot was
// garbage - a "heap corruption" that was really a declaration. So every `extern "C" fn` in the tree
// is compared here against the prototype that defines it, on two properties:
//
//   1. the number of C argument slots. A Ruu `bytes` or `string` parameter is TWO slots (pointer
//      and length); `cstr` and `&mut int64` are one.
//   2. the width of every slot. A pointer-sized C type (size_t, ptrdiff_t, ssize_t, long,
//      intptr_t, uintptr_t, or any pointer) declared as a 32-bit Ruu type is the crash above. A
//      register-width mismatch truncates harmlessly - which is exactly why the class is dangerous:
//      the same mistake at the third argument is invisible and the tests are green.
//
// The prototypes come from three places, and all three are real: the vendored C sources, the C
// emitted into every program from compiler/backend/llvm.js (the gfx primitives live there, not in a
// file), and the examples' own C. A declaration whose name is found in NONE of them fails rather
// than being skipped, so ALLOW is enumerated and closed: an entry names where the definition lives
// and why this check cannot see it. If the list can grow by writing a name in the test body, it
// grows until it covers the thing that breaks.

const root = fileURLToPath(new URL('..', import.meta.url));

// Every entry needs a reason on the line beside it. Empty is the correct state.
const ALLOW = new Map([]);

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    if (e === 'node_modules' || e === '.git' || e === 'out' || e === 'build' || e === '.zig-cache' || e === 'zig-cache') continue;
    const p = join(dir, e);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const files = walk(root);
const cSources = new Map();
for (const f of files) {
  const ext = extname(f);
  if (['.c', '.h', '.cpp', '.cc', '.hpp', '.m'].includes(ext)) {
    cSources.set(f, readFileSync(f, 'utf8'));
  } else if (f.endsWith('compiler/backend/llvm.js') || f.endsWith('compiler/backend/wasm_host.js')) {
    // The runtime C the compiler emits: prototypes and definitions are in there as text.
    cSources.set(f, readFileSync(f, 'utf8'));
  }
}

const stripC = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
const cText = new Map([...cSources].map(([f, s]) => [f, stripC(s)]));

function splitTop(s) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of s) {
    if ('([{'.includes(ch)) depth++;
    if (')]}'.includes(ch)) depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

// A prototype for `name`, found by balancing parentheses from the name rather than by matching
// prototype-shaped text - an attribute macro on the line before is enough to fool the second.
function findPrototype(name) {
  for (const [f, src] of cText) {
    const re = new RegExp(`(?<![A-Za-z0-9_])${name}\\s*\\(`, 'g');
    let m;
    while ((m = re.exec(src))) {
      let depth = 0, i = m.index + m[0].length - 1;
      for (; i < Math.min(src.length, m.index + 4000); i++) {
        if (src[i] === '(') depth++;
        else if (src[i] === ')') { depth--; if (depth === 0) break; }
      }
      if (depth !== 0) continue;
      const after = src.slice(i + 1, i + 40).replace(/^\s+/, '');
      if (after[0] !== ';' && after[0] !== '{') continue;
      let params = splitTop(src.slice(m.index + m[0].length, i));
      if (params.length === 1 && params[0] === 'void') params = [];
      return { file: relative(root, f), params };
    }
  }
  return null;
}

const W64 = /\b(size_t|ptrdiff_t|ssize_t|intptr_t|uintptr_t|long|unsigned\s+long|long\s+long|int64_t|uint64_t|double)\b/;
const W32 = /\b(int|unsigned|int32_t|uint32_t|float|short|char|signed|bool)\b/;
function cWidth(p) {
  const t = p.replace(/const/g, ' ').trim();
  if (t.includes('*')) return 64;
  if (W64.test(t)) return 64;
  if (W32.test(t)) return 32;
  return null;
}
function ruuWidth(t) {
  const n = t.split(':').pop().trim();
  if (['int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32', 'float32', 'bool'].includes(n)) return 32;
  if (['int64', 'uint64', 'float64'].includes(n)) return 64;
  if (['string', 'bytes', 'cstr'].includes(n) || n.startsWith('&')) return 64;
  return null;
}
const cSlots = (t) => (['bytes', 'string'].includes(t.split(':').pop().trim()) ? 2 : 1);

// ---- the declarations
const declRe = /extern\s+"C"\s+fn\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*(?:->\s*([^;]+))?;/g;
const decls = new Map();
for (const f of files.filter((p) => p.endsWith('.ruu'))) {
  const src = readFileSync(f, 'utf8');
  let m;
  while ((m = declRe.exec(src))) {
    const line = src.slice(0, m.index).split('\n').length;
    if (!decls.has(m[1])) decls.set(m[1], { name: m[1], file: relative(root, f), line, params: splitTop(m[2]) });
  }
}

test('extern "C": every declaration matches the C prototype it calls, in argument count and width', () => {
  assert.ok(decls.size > 50, `found only ${decls.size} extern declarations; the scan is broken`);
  const problems = [];
  for (const d of decls.values()) {
    const proto = findPrototype(d.name);
    if (!proto) {
      if (!ALLOW.has(d.name)) problems.push(`${d.name} ${d.file}:${d.line}: no prototype anywhere in the tree, and it is not in ALLOW (an entry has to name where its definition lives)`);
      continue;
    }
    const expected = d.params.reduce((n, p) => n + cSlots(p), 0);
    if (proto.params.length !== expected) {
      problems.push(`${d.name} ${d.file}:${d.line}: C takes ${proto.params.length} argument slots, the declaration supplies ${expected} (${proto.file})`);
      continue;
    }
    let ci = 0;
    for (let i = 0; i < d.params.length; i++) {
      const rp = d.params[i];
      if (cSlots(rp) === 2) {
        const lw = cWidth(proto.params[ci + 1]);
        if (lw !== null && lw !== 64) problems.push(`${d.name} ${d.file}:${d.line}: argument ${i + 1} (${rp}) has a C length slot of type [${proto.params[ci + 1]}], which is ${lw}-bit and must be pointer-sized (${proto.file})`);
        ci += 2;
        continue;
      }
      const cw = cWidth(proto.params[ci]);
      const rw = ruuWidth(rp);
      if (cw !== null && rw !== null && cw !== rw) problems.push(`${d.name} ${d.file}:${d.line}: argument ${i + 1} is [${proto.params[ci]}] (${cw}-bit) in C and [${rp}] (${rw}-bit) in the declaration (${proto.file})`);
      ci += 1;
    }
  }
  assert.deepEqual(problems, [], `\n${problems.join('\n')}\n`);
});

test('extern "C": the declarations that take six or more arguments are the stack-argument class, and they are checked', () => {
  // The 7th argument and beyond travels on the stack, where a width mismatch does not truncate: it
  // shifts every argument after it. f6fab09e's bug was the seventh. This test exists so the count of
  // them is visible and so a new one shows up in the diff of this number rather than in a crash.
  const big = [...decls.values()].filter((d) => d.params.length >= 6);
  assert.ok(big.length >= 5, `expected at least 5 declarations with 6+ arguments, found ${big.length}`);
  for (const d of big) {
    const proto = findPrototype(d.name);
    assert.ok(proto, `${d.name} ${d.file}:${d.line}: a stack-argument declaration with no prototype`);
  }
});
