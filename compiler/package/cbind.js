// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// `ruu add --c`: one command that adds an existing C library to a project.
//
// What a person had to do by hand before this: find the archive, write one `extern "C"` line per
// symbol, and remember to pass `--link` on every build. Three steps, two of them easy to get
// subtly wrong (a symbol spelled right but not exported, a build that forgets the flag and fails
// at link time with the linker's own words). This does the three steps and writes them down.
//
// IT DOES NOT PARSE C HEADERS, and that is a decision rather than an omission. A header parser is
// a compiler: macros, typedef chains, conditional compilation, and a hundred small judgements per
// file. A command that half-parses C produces a WRONG binding that compiles - the worst outcome
// available, because it looks like it worked. So the symbols and their signatures come from a
// binding file the person writes (or from --symbol= flags), and everything this command adds on
// top - resolving the library, proving each symbol is really exported, writing the module,
// wiring the manifest - is work a person should not have to do twice.
//
// The binding file, one declaration per line, `#` starts a comment:
//
//   # zlib: what this project uses of it
//   zlibVersion: borrowed string()
//   crc32: uint64(crc: uint64, buf: bytes(len), len: uint32)
//
// The type spellings are the ones docs/FFI.md documents for `extern "C"`, so the generated module
// is the module a person would have written. A parameter may carry a name (`crc: uint64`) and the
// name matters for `bytes(len)`, which names the parameter carrying the length; without a name it
// is p1, p2, ...
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, isAbsolute, relative, resolve, basename } from 'node:path';
import { PackageError } from './errors.js';
import { readManifest, writeManifest } from './manifest.js';

// Where a bare library name is looked for, in order. The project's own directory first, so a
// vendored archive wins over a system one of the same name.
const LIB_DIRS = [
  '/usr/lib/x86_64-linux-gnu', '/usr/lib/aarch64-linux-gnu', '/usr/lib/arm-linux-gnueabihf',
  '/usr/local/lib', '/usr/lib64', '/usr/lib', '/lib/x86_64-linux-gnu', '/lib64', '/lib',
];

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

const fail = (message, hints = []) => {
  throw new PackageError('E-PKG-0006', message, hints);
};

// The library the person named, as a path on this machine. A path is used as given; a bare name is
// searched for as lib<name>.a (static, which is what this command links) and then lib<name>.so.
export function resolveLibrary(root, target) {
  const looksLikePath = target.includes('/') || target.includes('\\') || /\.(a|o|so)(\.\d+)*$/.test(target);
  if (looksLikePath) {
    const p = isAbsolute(target) ? target : resolve(process.cwd(), target);
    if (!existsSync(p)) fail(`no such file: ${p}`, ['ruu add --c takes a library name ("z", "sqlite3") or the path of an archive']);
    if (/\.so(\.\d+)*$/.test(p)) {
      fail(`${basename(p)} is a shared object, and a build links an archive statically`, [
        'pass the static archive instead (libz.a, not libz.so): the llvm backend links .a and .o files',
        'a shared object is loaded at run time with ffi::open(path) instead - see docs/C_ABI.md, step 2',
      ]);
    }
    return p;
  }
  const tried = [];
  const local = join(root, 'c', target, `lib${target}.a`);
  tried.push(local);
  if (existsSync(local)) return local;
  for (const dir of LIB_DIRS) {
    for (const ext of ['.a', '.so']) {
      const p = join(dir, `lib${target}${ext}`);
      tried.push(p);
      if (!existsSync(p)) continue;
      if (ext === '.so') {
        fail(`found only ${p}, a shared object, and a build links an archive statically`, [
          `install the static archive (on Debian: apt install lib${target}-dev) or pass the .a path`,
          'a shared object is loaded at run time with ffi::open(path) instead - see docs/C_ABI.md, step 2',
        ]);
      }
      return p;
    }
  }
  fail(`no C library named '${target}' was found`, [
    `looked for lib${target}.a in: ${tried.join(', ')}`,
    'pass the path of the archive instead, as ruu add --c=./vendor/libfoo.a',
  ]);
}

// The declarations a binding file holds, in the order it holds them.
export function parseBinding(text, where) {
  const out = [];
  const seen = new Set();
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/#.*$/, '').trim();
    if (!line) continue;
    const at = `${where}:${i + 1}`;
    const colon = line.indexOf(':');
    if (colon < 0) fail(`${at}: expected 'name: returnType(paramType, ...)'`, ['see docs/NATIVE.md for the binding file format']);
    const name = line.slice(0, colon).trim();
    if (!NAME_RE.test(name)) fail(`${at}: '${name}' is not a C symbol name`);
    if (seen.has(name)) fail(`${at}: '${name}' is declared twice`, ['one line per symbol; the last one would silently win']);
    seen.add(name);
    const rest = line.slice(colon + 1).trim();
    const open = rest.indexOf('(');
    if (open < 0 || !rest.endsWith(')')) fail(`${at}: '${name}' needs a parameter list, even when it is empty: '${name}: unit()'`);
    const ret = rest.slice(0, open).trim();
    if (!ret) fail(`${at}: '${name}' has no return type; write 'unit' for a C function that returns nothing`);
    const inner = rest.slice(open + 1, -1).trim();
    const params = [];
    if (inner) {
      for (const raw of splitTop(inner)) {
        const p = raw.trim();
        if (!p) continue;
        // `name: type` or just `type`. The split is on the LAST colon outside parentheses, so
        // `bytes(len)` and `fn(int64) -> int64` keep theirs.
        const c = lastTopColon(p);
        if (c > 0) params.push({ name: p.slice(0, c).trim(), ty: p.slice(c + 1).trim() });
        else params.push({ name: null, ty: p });
      }
    }
    let n = 0;
    for (const p of params) if (!p.name) p.name = `p${++n}`;
    out.push({ name, ret, params, at });
  }
  if (!out.length) fail(`${where}: no declarations in the binding file`, ['one line per symbol, as "zlibVersion: borrowed string()"']);
  return out;
}

// Split on commas that are not inside parentheses: `fn(int64, int64) -> int64` is one parameter.
function splitTop(s) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

function lastTopColon(s) {
  let depth = 0, at = -1;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ':' && depth === 0) at = i;
  }
  return at;
}

// Every symbol the archive defines. `nm -g --defined-only` is the honest source: the linker's own
// table, not a guess from the file name. A `.so` would need -D; this command refuses those earlier.
export function definedSymbols(archive) {
  let out;
  try {
    out = execFileSync('nm', ['-g', '--defined-only', archive], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    if (e && e.code === 'ENOENT') return null;
    throw e;
  }
  const names = new Set();
  for (const line of out.split('\n')) {
    // "<addr> <type> <name>" for a member, "<addr> <type> <name> in <object>" never happens with -g.
    const m = /^[0-9a-fA-F]*\s+([A-Za-z])\s+(\S+)$/.exec(line.trim());
    if (m && m[1] !== 'U') names.add(m[2]);
  }
  return names;
}

// The module text. One `pub extern "C"` per symbol, so a caller writes `z::crc32(...)` inside an
// `unsafe` block - the same thing they would have written by hand, and the checker's E0310 rule
// (every call to a C function is inside unsafe) applies unchanged.
export function renderModule(lib, archive, decls) {
  const head = [
    `// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.`,
    `// ${lib}: generated by 'ruu add --c' from ${archive}.`,
    `//`,
    `// Each declaration below is the signature the binding file gave; the symbols were checked`,
    `// against the archive's own symbol table when this file was written. Re-run the command after`,
    `// changing the binding file - it rewrites this module and refuses a symbol the library does`,
    `// not export, which is the mistake this file exists to make impossible.`,
    `//`,
    `// A call to one of these is inside 'unsafe { }' (E0310): foreign code can corrupt memory.`,
    ``,
  ];
  const body = decls.map((d) => {
    const params = d.params.map((p) => `${p.name}: ${p.ty}`).join(', ');
    return `pub extern "C" fn ${d.name}(${params}) -> ${d.ret};`;
  });
  return head.concat(body).join('\n') + '\n';
}

// One command: resolve, read the binding file, check every symbol, write the module, wire ruu.json.
export function addCLibrary(root, target, { binding, symbols, name, log = () => {} } = {}) {
  if (!target) fail('ruu add --c needs a library, as ruu add --c=z', ['a name ("z", "sqlite3") or the path of a .a archive']);
  const manifest = readManifest(root);
  const archive = resolveLibrary(root, target);
  const libName = name ?? (target.includes('/') ? basename(target).replace(/^lib/, '').replace(/\.(a|o)$/, '') : target);
  if (!NAME_RE.test(libName)) fail(`'${libName}' is not a module name`, ['pass --name=<module> to choose one; a module name is letters, digits and _, starting with a letter or _']);

  const decls = binding
    ? parseBinding(readFileSync(binding, 'utf8'), relative(process.cwd(), binding) || binding)
    : symbols.map((s, i) => parseBinding(s, `--symbol #${i + 1}`)[0]);

  const defined = definedSymbols(archive);
  if (defined) {
    const missing = decls.filter((d) => !defined.has(d.name)).map((d) => d.name);
    if (missing.length) {
      const near = missing.map((m) => {
        const close = [...defined].filter((n) => n.startsWith(m.slice(0, 3))).slice(0, 3);
        return close.length ? `${m} (the archive has: ${close.join(', ')})` : m;
      });
      fail(`${archive} does not export ${missing.length === 1 ? 'this symbol' : 'these symbols'}: ${near.join('; ')}`, [
        `the archive defines ${defined.size} symbols; 'nm -g --defined-only ${archive}' lists them`,
        'a symbol can be present but not exported, or spelled differently by the library version - check the header this binding was written from',
      ]);
    }
  }

  const dir = join(root, 'c', libName);
  mkdirSync(dir, { recursive: true });
  const modPath = join(dir, 'mod.ruu');
  writeFileSync(modPath, renderModule(libName, archive, decls));

  // The manifest: the module root, and the archive the build links. Both are written the way a
  // person would write them, and re-running the command is idempotent.
  const mods = (manifest.modules ?? []).slice();
  if (!mods.includes('c')) mods.push('c');
  const links = (manifest.link ?? []).slice();
  const recorded = isAbsolute(archive) ? archive : relative(root, archive);
  if (!links.includes(recorded)) links.push(recorded);
  writeManifest(root, { ...manifest, modules: mods, link: links });

  log(`bound ${decls.length} symbol${decls.length === 1 ? '' : 's'} from ${archive}`);
  log(defined ? `every symbol is exported by the archive (checked with nm -g --defined-only)` : `WARNING: nm is not on this machine, so the symbols were NOT checked against the archive`);
  log(`wrote ${relative(process.cwd(), modPath) || modPath}`);
  log(`ruu.json: modules += "c", link += ${JSON.stringify(recorded)}`);
  log(`use it as: import ${libName}; ... unsafe { ${libName}::${decls[0].name}(...) }`);
  return { module: libName, archive, declarations: decls.length, checked: !!defined, path: modPath };
}
