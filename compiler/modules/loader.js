// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Module loading and linking.
//
// Ruu keeps one flat namespace at run time: the loader reads every module, renames
// each module's items to a qualified name (`lib::util::add`), rewrites the references
// that pointed at them and hands the checker one merged program. That keeps the whole
// pipeline single-program and means nothing after this file has to know about modules.
//
// Resolution: `import lib.util;` looks for `lib/util.ruu` and `lib/util/mod.ruu`,
// first next to the entry file, then next to the importing file. Imports are not
// transitive: a module sees its own items, its imports and nothing else.
//
// A cycle is fine. A module that is already being loaded is handed back as-is, so
// mutually recursive modules link instead of hanging.

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, resolve, relative, join, sep, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '../parser/parser.js';

// Modules written in Ruu that ship with the compiler. `import iter;` finds this file when no
// module of that name sits next to the program or in a package, so a program's own `iter.ruu`
// still wins. They are ordinary modules: checked, compiled and run like user code.
const BUNDLED_DIR = fileURLToPath(new URL('../stdruu/', import.meta.url));
const BUNDLED = new Map(readdirSync(BUNDLED_DIR).filter((f) => f.endsWith('.ruu')).sort().map((f) => [f.slice(0, -4), join(BUNDLED_DIR, f)]));

const CANDIDATES = (parts) => {
  const base = parts.join('/');
  return [`${base}.ruu`, `${base}/mod.ruu`];
};

// `lib/util.ruu` -> `lib::util`; the entry file gets no prefix so `main` keeps its name.
// A file inside a package root is keyed by the package name rather than by where it sits
// on disk, so `deps/util/lib.ruu` is `util::lib` and not `deps::util::lib`.
function keyFor(entryDir, file, entryFile, roots = []) {
  if (file === entryFile) return '';
  for (const [name, f] of BUNDLED) if (file === f) return name;
  for (const r of roots) {
    const rel = relative(r.dir, file);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) continue;
    // A package's own entry file is the package: its items are `util::x`, not `util::lib::x`.
    if (r.entry && rel.split(sep).join('/') === r.entry) return r.prefix;
    return `${r.prefix}/${rel.split(sep).join('/').replace(/\.ruu$/, '')}`;
  }
  return relative(entryDir, file).split(sep).join('/').replace(/\.ruu$/, '');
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
    // Package roots from the package manager: `import util.strings;` finds
    // `roots[util].dir/strings.ruu`. Empty for a plain single-tree program.
    this.roots = opts.roots ?? [];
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
  resolveSpec(parts, fromFile, at) {
    const tried = [];
    for (const dir of [this.entryDir, dirname(fromFile)]) {
      for (const rel of CANDIDATES(parts)) {
        const full = join(dir, rel);
        tried.push(full);
        if (this.exists(full)) return full;
      }
    }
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
    this.report('E0401',
      `cannot find module '${parts.join('.')}': looked for ${tried.map((p) => relative(this.entryDir, p)).join(', ')}`,
      at, fromFile);
    return null;
  }

  load(file, spec) {
    const key = keyFor(this.entryDir, file, this.entryFile, this.roots);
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
      this.diags.push({ severity: 'error', code: 'E0400', message: e.message, line: e.line ?? 0, col: e.col ?? 0, file });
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
        this.report('E0404', `'${head}' is not exported by module '${segs[0]}'` +
          (imp.rec.localNames.has(head) ? " (it exists but is not marked 'pub')" : ''), node, rec.file);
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
            (imp.rec.localNames.has(head) ? " (it exists but is not marked 'pub')" : ''), node, rec.file);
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
    return { program, modules, diagnostics: this.diags, cycles: this.cycles, entry: this.entryFile, importSpecs: this.importSpecs };
  }
}

// Loads `entryFile` and everything it imports. `program` is ready for the checker.
export function loadModules(entryFile, opts = {}) {
  const l = new Loader(entryFile, opts);
  l.load(l.entryFile, null);
  return l.finish();
}
