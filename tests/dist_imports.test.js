// A packaged compiler that imports a file the package does not ship dies on startup with
// ERR_MODULE_NOT_FOUND, and no unit test in the tree sees it: every file is present in the
// checkout, so only the tarball is broken. That happened once - compiler/backend/llvm.js began
// importing tools/leak/owned_returns.mjs, which package.json's `files` list did not include - and
// tests/dist.test.js caught it only because it builds and runs the real tarball.
//
// This is the cheaper guard for the same class: the packaged set has to be closed under its own
// imports. Walk every JavaScript file the package ships, follow each relative import, and fail for
// any target that is not itself covered by `files`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const listed = [...(pkg.files ?? []), 'package.json'];
const isJs = (p) => /\.m?js$/.test(p);
const covered = (rel) => listed.some((e) => (e.endsWith('/') ? rel.startsWith(e) : rel === e));

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) walk(p, out);
    else if (isJs(name)) out.push(p);
  }
  return out;
}

// Everything that ships, as absolute paths.
const shipped = [];
for (const e of listed) {
  const p = join(root, e);
  if (!existsSync(p)) continue;
  if (statSync(p).isDirectory()) walk(p, shipped);
  else if (isJs(e)) shipped.push(p);
}

// A comment can contain a perfectly good import statement - std/signatures.js documents its own
// import path in one - so the source is stripped of comments before it is searched, or the guard
// reports the documentation instead of the code.
function stripComments(src) {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { while (i < src.length && src[i] !== '\n') i++; out += '\n'; continue; }
    if (c === '/' && d === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++; i++; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const q = c; out += c;
      for (i++; i < src.length; i++) { out += src[i]; if (src[i] === '\\') { out += src[++i]; continue; } if (src[i] === q) break; }
      continue;
    }
    out += c;
  }
  return out;
}

// `import ... from '...'`, `export ... from '...'`, a bare `import '...'`, and dynamic `import('...')`.
const IMPORT_RE = /(?:^|[^.\w$])(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|(?:^|[^.\w$])import\s*\(\s*['"]([^'"]+)['"]\s*\)|(?:^|[^.\w$])import\s*['"]([^'"]+)['"]/g;

test('every module the package ships imports only modules the package ships', () => {
  const violations = [];
  for (const file of shipped) {
    const src = stripComments(readFileSync(file, 'utf8'));
    IMPORT_RE.lastIndex = 0;
    let m;
    while ((m = IMPORT_RE.exec(src))) {
      const spec = m[1] ?? m[2] ?? m[3];
      if (!spec.startsWith('.')) continue; // a builtin or a dependency, not a file of ours
      const rel = relative(root, resolve(dirname(file), spec)).split(sep).join('/');
      if (!covered(rel)) violations.push(`${relative(root, file).split(sep).join('/')} imports ${spec} -> ${rel}, which package.json files does not ship`);
    }
  }
  assert.deepEqual(violations, [], `the package is not closed under its imports:\n  ${violations.join('\n  ')}`);
});

// The walk is only worth anything if it actually walks something.
test('the walk covers the compiler, the runtime entry and the standard library', () => {
  const rels = shipped.map((p) => relative(root, p).split(sep).join('/'));
  for (const want of ['bin/ruu.js', 'compiler/backend/llvm.js']) {
    assert.ok(rels.includes(want), `the import walk never reached ${want}: ${rels.length} files walked`);
  }
  assert.ok(rels.length > 100, `only ${rels.length} files walked`);
});
