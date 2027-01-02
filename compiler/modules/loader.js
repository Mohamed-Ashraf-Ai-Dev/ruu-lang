// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Module loading and linking.
//
// Ruu keeps one flat namespace at run time: the loader reads every module, renames
// each module's items to a qualified name (`lib::util::add`), rewrites the references
// that pointed at them and hands the checker one merged program. That keeps the whole
// pipeline single-program and means nothing after this file has to know about modules.
//
// Resolution: `import lib.util;` looks for `lib/util.ruu` and `lib/util/mod.ruu` in the
// entry file's directory and then in the directories the project declares as module roots
// (ruu.json "modules", or --module-root), nearest first. Resolution never looks next to the
// importing file and never walks above the entry directory, so a bare name means the same
// file in every module of one build, whatever directory that module sits in. A name that
// resolves to two files of the same kind is an error (E0402) naming both: a search order
// would let one copy shadow the other silently. Imports are not transitive: a module sees
// its own items, its imports and nothing else.
//
// One module, one file per target: a module may ship an implementation per backend or
// surface next to the portable file - gfx.ruu, gfx.wasm.ruu, gfx.js.ruu, gfx.canvas.ruu
// - and `import gfx;` reads the file for the backend being compiled for, falling back to
// gfx.ruu. A plain file and a suffixed one are one module in two variants, not a duplicate;
// two plain files, or two files with the same suffix, still are a duplicate (E0402).
//
// A cycle is fine. A module that is already being loaded is handed back as-is, so
// mutually recursive modules link instead of hanging.

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, resolve, relative, join, sep, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, editDistance } from '../parser/parser.js';
import { RENAMED_STD } from '../semantic/renamed.js';

// Modules written in Ruu that ship with the compiler. `import iter;` finds this file when no
// module of that name sits next to the program or in a package, so a program's own `iter.ruu`
// still wins. They are ordinary modules: checked, compiled and run like user code.
const BUNDLED_DIR = fileURLToPath(new URL('../stdruu/', import.meta.url));
const BUNDLED = new Map(readdirSync(BUNDLED_DIR).filter((f) => f.endsWith('.ruu')).sort().map((f) => [f.slice(0, -4), join(BUNDLED_DIR, f)]));

// The export a reader probably meant, as a message suffix; '' when nothing is close.
export function didYouMeanExport(word, exports) {
  let best = null, bestD = 99;
  for (const name of exports) {
    if (name === word || name.startsWith('__') || Math.abs(name.length - word.length) > 2) continue;
    const d = editDistance(name, word);
    if (d < bestD || (d === bestD && best !== null && name.localeCompare(best) < 0)) { best = name; bestD = d; }
  }
  const cap = word.length <= 3 ? 1 : 2;
  return best !== null && bestD <= cap ? ` (did you mean '${best}'?)` : '';
}

const CANDIDATES = (parts) => {
  const base = parts.join('/');
  return [`${base}.ruu`, `${base}/mod.ruu`];
};

// The suffixes a module file may carry. A suffix is a backend id (llvm, wasm, js,
// interpreted) or a surface a target draws on (canvas, for --target=html). The list is
// closed on purpose: `import gfx;` must not depend on a suffix nobody documented, and the
// E0401 error names exactly these.
export const VARIANT_SUFFIXES = ['canvas', 'llvm', 'wasm', 'js', 'interpreted'];

// WHERE THE THING LIVES FOR THE BUILD THAT IS ASKING. A build that falls back to an implementation
// it cannot use gets a note naming the one it read; for `gfx` that note is true and useless on its
// own, because the module it names is llvm-only and the wasm build will die at codegen. The route
// to drawing and to real type on the web is `canvas`, which is a different module rather than a
// different suffix of this one, so the note says so. Only the fallback carries it: a build that
// resolves its own implementation is not told about another module's.
const BACKEND_ROUTE = new Map([
  ['gfx', 'for a wasm build the route to drawing and to real type is the canvas module: set_font with a CSS font, fill_text to draw, font_load for a web font'],
]);

// The target surfaces that select a variant. A page target draws on a canvas.
export const SURFACE_BY_TARGET = { html: 'canvas' };

// `gfx.llvm` -> `gfx`: a variant file is the same module as its portable file.
function stripVariant(name) {
  for (const s of VARIANT_SUFFIXES) if (name.endsWith('.' + s)) return name.slice(0, -(s.length + 1));
  return name;
}

// `lib/util.ruu` -> `lib::util`; the entry file gets no prefix so `main` keeps its name.
// A file inside a package root is keyed by the package name rather than by where it sits
// on disk, so `deps/util/lib.ruu` is `util::lib` and not `deps::util::lib`.
function keyFor(entryDir, file, entryFile, roots = [], moduleRoots = []) {
  if (file === entryFile) return '';
  for (const [name, f] of BUNDLED) if (file === f) return name;
  for (const r of roots) {
    const rel = relative(r.dir, file);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) continue;
    // A package's own entry file is the package: its items are `util::x`, not `util::lib::x`.
    if (r.entry && rel.split(sep).join('/') === r.entry) return r.prefix;
    return `${r.prefix}/${stripVariant(rel.split(sep).join('/').replace(/\.ruu$/, ''))}`;
  }
  // A file inside a declared module root is named relative to that root, so `import gfx;`
  // from any project that declares engine/gpu names the module `gfx`, not a path.
  for (const r of moduleRoots) {
    const rel = relative(r, file);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) continue;
    return stripVariant(rel.split(sep).join('/').replace(/\.ruu$/, ''));
  }
  return stripVariant(relative(entryDir, file).split(sep).join('/').replace(/\.ruu$/, ''));
}

function qualify(prefix, name) {
  return prefix ? `${prefix}::${name}` : name;
}

class Loader {
  constructor(entryFile, opts) {
    this.entryFile = resolve(entryFile);
    this.entryDir = dirname(this.entryFile);
    this.readFile = opts.readFile ?? ((f) => readFileSync(f, 'utf8'));
    this.exists = opts.exists ?? existsSync;
    this.modules = new Map(); // key -> record
    this.order = [];          // dependency order, entry last
    this.diags = [];
    this.cycles = [];
    // Things the user should know about resolution but that are not errors: a module read
    // through the only implementation present, when the build named no backend.
    this.notes = [];
    // Package roots from the package manager: `import util.strings;` finds
    // `roots[util].dir/strings.ruu`. Empty for a plain single-tree program.
    this.roots = opts.roots ?? [];
    // Module roots declared by the project manifest (ruu.json "modules"), absolute.
    this.moduleRoots = (opts.moduleRoots ?? []).map((d) => resolve(d));
    // What this build is for: the backend id (llvm, wasm, js, interpreted) and the surface
    // its target draws on (canvas). Both null means no variants: portable files only.
    this.backend = opts.backend ?? null;
    this.surface = opts.surface ?? null;
    // Optional policy hook from the package manager, asked about every resolved import:
    // (segments, importing file, resolved file) -> a message, or null to accept it.
    this.checkImport = opts.checkImport ?? null;
    this.importSpecs = [];    // every import seen, in load order, for the package manager
  }

  report(code, message, n, file) {
    this.diags.push({ severity: 'error', code, message, line: n?.line ?? 0, col: n?.col ?? 0, file });
  }

  // Finds the file for a module path, trying the entry directory first.
  //
  // A package is reached by its own name: `import util;` is the package's `entry` file and
  // `import util.strings;` is `strings.ruu` inside it. Resolution into a package is directed
  // by the first segment, so two packages that both hold `strings.ruu` cannot shadow each
  // other.
  // The directories a bare module name is looked up in: the entry file's own directory
  // first, then the roots the project declares. Nothing else - walking up to the
  // filesystem root made a stray `b.ruu` in /tmp a second definition of a module for every
  // project under /tmp, and resolution must not depend on what sits above a project. A
  // project that keeps modules in a sibling directory declares that directory.
  moduleDirs() {
    return [this.entryDir, ...this.moduleRoots];
  }

  // The variant suffixes this build tries, most specific first: the surface its target
  // draws on, then its backend. A page target built for wasm tries gfx.canvas.ruu before
  // gfx.wasm.ruu, because the canvas is what the program actually draws into.
  variants() {
    const out = [];
    for (const v of [this.surface, this.backend]) if (v && !out.includes(v)) out.push(v);
    return out;
  }

  // A file that ships with the compiler. Standard library code resolves its own imports
  // among the standard modules first: `import kit;` inside compiler/stdruu/kittext.ruu is
  // the compiler's kit and never a project's kit.ruu that happens to sit on a declared
  // module root. Std code cannot depend on user code, so a project module is not a
  // candidate for a standard module's import at all - it is not a preference about search
  // order. A name that is not a standard module falls through to the normal search below,
  // so nothing that used to resolve stops resolving.
  isStdFile(file) {
    const rel = relative(BUNDLED_DIR, resolve(file));
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
  }

  resolveSpec(parts, fromFile, at) {
    const base = parts.join('/');
    const suffixes = this.variants();
    const tried = [];
    const found = [];       // one entry per directory: { file, cls }, cls '' for the portable file
    // A standard module's import resolves among the standard modules first; anything else
    // resolves by the normal search order, and a standard module whose name is not a
    // standard module falls through to it.
    const dirGroups = this.isStdFile(fromFile) ? [[BUNDLED_DIR], this.moduleDirs()] : [this.moduleDirs()];
    for (const dirs of dirGroups) {
      for (const dir of dirs) {
        const avail = new Map();  // suffix ('' for the portable file) -> file
        for (const sfx of VARIANT_SUFFIXES) {
          const full = join(dir, `${base}.${sfx}.ruu`);
          tried.push(full);
          if (this.exists(full)) avail.set(sfx, full);
        }
        for (const rel of CANDIDATES(parts)) {
          const full = join(dir, rel);
          tried.push(full);
          if (this.exists(full)) { avail.set('', full); break; }
        }
        if (!avail.size) continue;
        let hit = null;
        for (const sfx of suffixes) if (avail.has(sfx)) { hit = { file: avail.get(sfx), cls: sfx }; break; }
        if (!hit && avail.has('')) hit = { file: avail.get(''), cls: '' };
        // AN INTERPRETED BUILD READS THE NATIVE SEAM WHEN THERE IS NO PORTABLE FILE AND NONE OF ITS
        // OWN. `ruu check`, `ruu run` and `ruu test` execute in the interpreter, which has no
        // framebuffer and no host. Before the seam split a gfx program read the one llvm
        // implementation with a note; after it there are three implementations and none of them is
        // the interpreter's, so every check of a gfx program became E0403 "names no backend" and
        // five documentation blocks the compiler is supposed to accept stopped compiling. This sits
        // AFTER the portable check on purpose: a portable file is the fallback for a backend with no
        // variant of its own, and a check is a static check of the program that will be built.
        if (!hit && this.backend === 'interpreted' && avail.has('llvm')) hit = { file: avail.get('llvm'), cls: 'llvm' };
        if (!hit) {
          // No portable file and nothing for this build's backend. One implementation is
          // unambiguous, so read it and say so; more than one is a question only the user
          // can answer, so ask.
          if (avail.size === 1) {
            const [sfx, file] = [...avail.entries()][0];
            hit = { file, cls: sfx };
            const how = sfx === 'canvas' ? '--target=html' : `--backend=${sfx}`;
            // The route comes FIRST and the "pass --backend" clause becomes the fallback, not the
            // advice: a person who wants a page should not be told to abandon it, and a person who
            // wants this module itself still needs the flag. Modules with no route keep the
            // original sentence exactly.
            const route = BACKEND_ROUTE.get(parts.join('.'));
            const flag = route
              ? `; if you need this module itself, pass ${how} to make the choice explicit`
              : `; pass ${how} to make the choice explicit`;
            const note = `module '${parts.join('.')}' has only the ${sfx} implementation (${relative(this.entryDir, file)}), so that is what this build reads${route ? `; ${route}` : ''}${flag}`;
            if (!this.notes.includes(note)) this.notes.push(note);
          } else {
            const files = [...avail.entries()].map(([sfx, f]) => `${relative(this.entryDir, f)} (${sfx})`);
            this.report('E0403',
              `module '${parts.join('.')}' has more than one implementation and this build names no backend for it: ${files.join(', ')}. Pass --backend=<id> (or --target=html for the canvas surface) so the build reads the one it is for; the recognised suffixes are ${VARIANT_SUFFIXES.join(', ')}.`,
              at, fromFile);
            return null;
          }
        }
        if (!found.some((f) => f.file === hit.file)) found.push(hit);
      }
      if (found.length) break;
    }
    // A duplicate is two files of the same kind: gfx.ruu next to gfx.ruu is one
    // module in two variants, gfx.ruu in two directories is a fork that must not resolve
    // by search order.
    const byCls = new Map();
    for (const f of found) byCls.set(f.cls, [...(byCls.get(f.cls) ?? []), f.file]);
    for (const [cls, files] of byCls) {
      if (files.length < 2) continue;
      const which = cls ? ` for ${cls}` : '';
      this.report('E0402',
        `module '${parts.join('.')}' is defined more than once${which}: ${files.map((p) => relative(this.entryDir, p)).join(', ')}. A module name must name one file of each kind across the entry directory and the declared module roots: keep one copy, or reach the other by package name. A file named <name>.<backend>.ruu is the implementation for that backend, so two of the same suffix are still a duplicate.`,
        at, fromFile);
      return files[0];
    }
    if (found.length) return found[0].file;
    const root = this.roots.find((r) => r.prefix === parts[0]);
    if (!root && parts.length === 1 && BUNDLED.has(parts[0]) && this.exists(BUNDLED.get(parts[0]))) return BUNDLED.get(parts[0]);
    if (root) {
      const inner = parts.slice(1);
      const rels = inner.length ? CANDIDATES(inner) : (root.entry ? [root.entry] : []);
      for (const rel of rels) {
        const full = join(root.dir, rel);
        tried.push(full);
        if (this.exists(full)) return full;
      }
    }
    const forWhat = suffixes.length ? ` (this build: ${suffixes.join(', ')})` : '';
    // Name the module the reader probably meant, out of the ones actually reachable here.
    const near = didYouMeanExport(parts.join('.'), this.nearbyModuleNames(parts.length === 1));
    this.report('E0401',
      `cannot find module '${parts.join('.')}'${near}: looked for ${tried.map((p) => relative(this.entryDir, p)).join(', ')}. A module is found in the entry file's directory or in a directory the project declares: list it under "modules" in ruu.json next to the entry file, or pass --module-root=<dir> on the command line. If it is a package that is not installed yet, add it with 'ruu add <name>' first. A file named <name>.<backend>.ruu is the implementation for that backend or surface${forWhat}; the recognised suffixes are ${VARIANT_SUFFIXES.join(', ')}.`,
      at, fromFile);
    return null;
  }

  // The module names a reader could have meant: the files next to the program and in every
  // declared module root, the package prefixes those roots answer to, and (for a one-word
  // import) the modules that ship with the compiler. Used to name a typo in E0401.
  nearbyModuleNames(includeBundled) {
    const names = new Set();
    for (const dir of this.moduleDirs()) {
      let entries = [];
      try { entries = readdirSync(dir); } catch { continue; }
      for (const f of entries) if (f.endsWith('.ruu')) names.add(stripVariant(f.slice(0, -4)));
    }
    for (const r of this.roots) if (r.prefix) names.add(r.prefix);
    if (includeBundled) for (const n of BUNDLED.keys()) names.add(n);
    return names;
  }

  load(file, spec) {
    const key = keyFor(this.entryDir, file, this.entryFile, this.roots, this.moduleRoots);
    const known = this.modules.get(key);
    if (known) {
      if (known.loading) this.cycles.push([key, spec ?? key]);
      return known;
    }
    const rec = { key, file, prefix: key === '' ? '' : key.split('/').join('::'), program: null, imports: new Map(), localNames: new Map(), exports: new Set(), loading: true };
    this.modules.set(key, rec);

    let src;
    try { src = this.readFile(file); } catch (e) {
      this.report('E0401', `cannot read module file ${file}: ${e.message}`, null, file);
      rec.loading = false;
      return rec;
    }
    try { rec.program = parse(src); } catch (e) {
      // A syntax error in a module still carries its own file and position.
      this.diags.push({ severity: 'error', code: e.code ?? 'E0400', message: e.message, line: e.line ?? 0, col: e.col ?? 0, file });
      rec.loading = false;
      return rec;
    }

    for (const it of rec.program.items) {
      if (it.type !== 'Import') continue;
      const target = this.resolveSpec(it.path, file, it);
      if (!target) continue;
      const targetRec = this.load(target, it.path.join('.'));
      const alias = it.alias ?? it.path[it.path.length - 1];
      this.importSpecs.push({ path: it.path.slice(), alias, file, line: it.line, col: it.col });
      if (this.checkImport) {
        const problem = this.checkImport(it.path, file, target);
        if (problem) this.report('E0405', problem, it, file);
      }
      if (rec.imports.has(alias)) {
        this.report('E0403', `'${alias}' is already imported in this module`, it, file);
        continue;
      }
      rec.imports.set(alias, { rec: targetRec, at: it });
    }
    rec.loading = false;
    this.order.push(rec);
    return rec;
  }

  // Names a module's items and records which of them other modules may see.
  nameItems(rec) {
    for (const it of rec.program.items) {
      const name = it.name;
      if (!name || !['Fn', 'Struct', 'Enum', 'Trait', 'Const', 'GlobalVar', 'TypeAlias'].includes(it.type)) continue;
      const mangled = qualify(rec.prefix, name);
      if (rec.localNames.has(name)) {
        this.report('E0102', `'${name}' is already declared in this module`, it, rec.file);
        continue;
      }
      it.name = mangled;
      rec.localNames.set(name, mangled);
      if (it.pub) rec.exports.add(name);
    }
  }

  // Rewrites one module's references so they name the merged program's items.
  rewrite(rec) {
    const manglePath = (segs, node) => {
      if (segs.length === 1) {
        const n = segs[0];
        return rec.localNames.has(n) ? [rec.localNames.get(n)] : segs;
      }
      // A path through a local type (`Type::Variant`, `Type::assocFn`) follows the
      // type to its qualified name; without this the module's own two-segment paths
      // keep pointing at the unrenamed item. `crypto::name` and std paths keep their
      // shape: their heads are never local names.
      if (!rec.imports.has(segs[0]) && rec.localNames.has(segs[0]))
        return [rec.localNames.get(segs[0]), ...segs.slice(1)];
      // A module may also write its own prefix (`lib::E::A` inside lib.ruu): the
      // leading segments name the module itself, so what follows is a local item.
      // Imports win over the self-prefix when a name collides.
      const selfSegs = rec.prefix ? rec.prefix.split('::') : [];
      if (selfSegs.length && segs.length > selfSegs.length && !rec.imports.has(segs[0]) &&
          selfSegs.every((s, i) => segs[i] === s) && rec.localNames.has(segs[selfSegs.length]))
        return [rec.localNames.get(segs[selfSegs.length]), ...segs.slice(selfSegs.length + 1)];
      const imp = rec.imports.get(segs[0]);
      if (!imp) return segs;
      const head = segs[1];
      if (!imp.rec.exports.has(head)) {
        // A name that was RENAMED says where it went and why, before the typo suggestion runs: an
        // alias would keep the trap, and "did you mean" does not carry the reason. The table is in
        // compiler/semantic/checker.js (RENAMED_STD) because that is where the rest of the standard
        // library's names are resolved; this is the other place a module member is looked up.
        const renamed = RENAMED_STD[`${segs[0]}::${head}`];
        if (renamed) {
          this.report('E0404', `'${segs[0]}::${head}' was renamed to '${renamed.to}': ${renamed.why}`, node, rec.file);
          return segs;
        }
        this.report('E0404', `'${head}' is not exported by module '${segs[0]}'` +
          (imp.rec.localNames.has(head) ? " (it exists but is not marked 'pub')" : didYouMeanExport(head, imp.rec.exports)), node, rec.file);
        return segs;
      }
      return [qualify(imp.rec.prefix, head), ...segs.slice(2)];
    };
    const mangleType = (name, node) => {
      if (name.includes('::')) {
        const parts = name.split('::');
        const imp = rec.imports.get(parts[0]);
        if (!imp) return name;
        const head = parts[1];
        if (!imp.rec.exports.has(head)) {
          this.report('E0404', `type '${head}' is not exported by module '${parts[0]}'` +
            (imp.rec.localNames.has(head) ? " (it exists but is not marked 'pub')" : didYouMeanExport(head, imp.rec.exports)), node, rec.file);
          return name;
        }
        return qualify(imp.rec.prefix, parts.slice(1).join('::'));
      }
      return rec.localNames.has(name) ? rec.localNames.get(name) : name;
    };

    // Only value paths participate in lexical shadowing; type and variant paths do not.
    let bindings = new Set();
    const scoped = (names, fn) => {
      const outer = bindings;
      bindings = new Set([...bindings, ...names]);
      try { fn(); } finally { bindings = outer; }
    };
    const patternNames = p => !p ? [] : p.type === 'BindingPattern' ? [p.name]
      : [...(p.elems ?? []), ...(p.alts ?? [])].flatMap(patternNames);
    const walk = (n) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      // Every node remembers its file, so a diagnostic can name the right one.
      if (!n.file) n.file = rec.file;
      switch (n.type) {
        case 'Fn': case 'Closure': {
          walk(n.generics);
          for (const p of n.params) if (p.ty) walk(p.ty);
          if (n.ret) walk(n.ret);
          scoped(n.params.map(p => p.name), () => {
            walk(n.requires);
            const hasResult = n.ret && !(n.ret.type === 'NamedType' && n.ret.name === 'unit');
            scoped(hasResult ? ['result'] : [], () => walk(n.ensures));
            walk(n.body);
          });
          return;
        }
        case 'Block':
          scoped([], () => {
            for (const stmt of n.stmts) {
              walk(stmt);
              if (stmt.type === 'Let') for (const name of stmt.pattern ? patternNames(stmt.pattern) : [stmt.name]) bindings.add(name);
            }
            walk(n.tail);
          });
          return;
        case 'For':
          walk(n.iter);
          scoped([n.name], () => walk(n.body));
          return;
        case 'Match':
          walk(n.scrutinee);
          for (const arm of n.arms) {
            walk(arm.pattern);
            scoped(patternNames(arm.pattern), () => { walk(arm.guard); walk(arm.body); });
          }
          return;
        case 'Path':
          if (n.segments.length !== 1 || !bindings.has(n.segments[0])) n.segments = manglePath(n.segments, n);
          break;
        case 'StructLit': n.path = manglePath(n.path, n); break;
        case 'VariantPattern': n.path = manglePath(n.path, n); break;
        case 'NamedType': n.name = mangleType(n.name, n); break;
        case 'DynType': n.name = mangleType(n.name, n); break;
      }
      for (const [k, v] of Object.entries(n)) {
        if (k === 'resolved' || k === 'resolvedSegs') continue;
        // `ty` holds either an AST type node (walk it) or a resolved type (leave it).
        if (k === 'ty' && v && typeof v === 'object' && v.k && !v.type) continue;
        if (v && typeof v === 'object') walk(v);
      }
    };
    for (const it of rec.program.items) walk(it);
  }

  finish() {
    for (const rec of this.order) this.nameItems(rec);
    for (const rec of this.order) this.rewrite(rec);
    const items = [];
    for (const rec of this.order) {
      for (const it of rec.program.items) {
        if (it.type === 'Import' || it.type === 'Module') continue;
        items.push(it);
      }
    }
    const first = this.order[this.order.length - 1]?.program?.items[0] ?? { line: 1, col: 1 };
    const program = { type: 'Program', file: this.entryFile, line: first.line, col: first.col, items };
    const modules = new Map();
    for (const rec of this.order) {
      modules.set(rec.key || '<entry>', { key: rec.key, file: rec.file, prefix: rec.prefix, exports: [...rec.exports], imports: [...rec.imports.keys()] });
    }
    return { program, modules, diagnostics: this.diags, cycles: this.cycles, entry: this.entryFile, importSpecs: this.importSpecs, notes: this.notes };
  }
}

// Loads `entryFile` and everything it imports. `program` is ready for the checker.
export function loadModules(entryFile, opts = {}) {
  const l = new Loader(entryFile, opts);
  l.load(l.entryFile, null);
  return l.finish();
}
