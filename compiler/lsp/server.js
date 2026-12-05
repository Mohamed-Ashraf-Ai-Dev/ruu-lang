// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A Language Server Protocol server for Ruu, over stdio (`ruu lsp`).
//
// Supported: text synchronisation (full documents), diagnostics, hover, go to definition,
// find references, completion, signature help, rename and workspace symbols.
// Each change re-runs the same loader and checker `ruu check` uses, with the editor's unsaved
// text standing in for the file on disk, so what the editor shows is what `ruu check` reports.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadFile } from '../interpreter/interpreter.js';
import * as ty from '../types/types.js';
import { KEYWORDS as LEXER_KEYWORDS } from '../lexer/tokens.js';
import { STD } from '../semantic/stdlib.js';
import { findProjectRoot } from '../package/project.js';
import { readLock } from '../package/lock.js';
import { POLICY_FILE, checkCapabilities, loadPolicy } from '../capabilities/policy.js';

const WORD = /[A-Za-z0-9_]/;
// The placeholder a half-typed member access or call is completed with before it is checked.
const PROBE = '__ruu_probe';

// ---- helpers over source text ----
function lineOf(text, line) { return text.split('\n')[line] ?? ''; }

// The identifier at (line, col), with `a::b` paths kept whole: {word, start, end, qualified}.
export function wordAt(text, line, col) {
  const s = lineOf(text, line);
  let a = Math.min(col, s.length), b = a;
  if (!WORD.test(s[a] ?? '') && WORD.test(s[a - 1] ?? '')) { a--; b--; }
  if (!WORD.test(s[a] ?? '')) return null;
  while (a > 0 && WORD.test(s[a - 1])) a--;
  while (b < s.length && WORD.test(s[b])) b++;
  const word = s.slice(a, b);
  let qa = a, qb = b;
  while (qa >= 2 && s.slice(qa - 2, qa) === '::') { let k = qa - 2; while (k > 0 && WORD.test(s[k - 1])) k--; qa = k; }
  while (s.slice(qb, qb + 2) === '::' && WORD.test(s[qb + 2] ?? '')) { qb += 2; while (qb < s.length && WORD.test(s[qb])) qb++; }
  return { word, start: a, end: b, qualified: s.slice(qa, qb) };
}

// Column of `name` as a whole word on a 0-based line, at or after `from`.
function nameCol(text, line, name, from = 0) {
  const s = lineOf(text, line);
  const re = new RegExp(`(^|[^A-Za-z0-9_])${name.replace(/[^A-Za-z0-9_]/g, '')}(?![A-Za-z0-9_])`, 'g');
  re.lastIndex = Math.max(0, from - 1);
  const m = re.exec(s);
  return m ? m.index + m[1].length : -1;
}

// Completion offers exactly the words the lexer reserves, so it can never drift from the language.
const KEYWORDS = [...LEXER_KEYWORDS];
const kindOf = (it) => ({ Fn: 3, Struct: 7, Enum: 13, Trait: 8, Const: 21 }[it.type] ?? 6);
const signatureOf = (a, it) => {
  if (it.type !== 'Fn') return it.type.toLowerCase();
  const sig = a.result.env.fns.get(it.name);
  return sig ? fnSignature(it.name, sig) : 'fn';
};
function showAny(t) { return typeof t === 'string' ? t : showType(t); }

function showType(t) { try { return ty.show(t); } catch { return null; } }

// Parameter labels of a signature. Checker signatures carry `{name, ty, isSelf}`; std
// signatures carry bare types, so both shapes render here.
function paramsOf(sig, { self = true } = {}) {
  return (sig.params ?? []).map((p, i) => {
    if (p && p.isSelf) return self ? (p.ty?.k === 'ref' ? (p.ty.mut ? '&mut self' : '&self') : 'self') : null;
    const t = p && typeof p === 'object' && 'ty' in p ? p.ty : p;
    const n = p && typeof p.name === 'string' ? p.name : `_${i}`;
    return `${n}: ${showType(t) ?? '?'}`;
  }).filter((s) => s !== null);
}

function retOf(sig) { return sig.ret && sig.ret.k !== 'unit' ? ` -> ${showType(sig.ret) ?? '?'}` : ''; }

function fnSignature(name, sig) { return `fn ${name}(${paramsOf(sig).join(', ')})${retOf(sig)}`; }

// A method reads with its receiver: `fn len(&self) -> int64`.
function methodSignature(name, sig) { return signatureLabel(name, sig); }
function signatureLabel(name, sig) { return `fn ${name}(${paramsOf(sig).join(', ')})${retOf(sig)}`; }

// A value read through a reference or an optional still has the members of what it holds.
function unwrapRef(t) { let b = t; while (b && (b.k === 'ref' || b.k === 'opt')) b = b.inner; return b ?? null; }

// The receiver of the placeholder member access in a probe: `p.` types `p`.
function probeMemberType(a, line) {
  for (const n of nodes(a.result.program)) {
    if ((n.type === 'Field' || n.type === 'OptionalField') && n.line - 1 === line && typeof n.name === 'string' && n.name.includes(PROBE)) return n.object?.ty ?? null;
  }
  return null;
}

// The package roots `ruu check` gets from the project lock. An editor session must not resolve
// or vendor packages, so a missing lock simply means no roots: the same file checked by hand
// would write the lock first.
const rootsCache = new Map();
function projectRoots(file) {
  const dir = dirname(file);
  if (rootsCache.has(dir)) return rootsCache.get(dir);
  let roots = null;
  try {
    const root = findProjectRoot(dir);
    const lock = root ? readLock(root) : null;
    if (lock) roots = Object.keys(lock.packages).sort().map((name) => ({ dir: join(root, 'deps', name), prefix: name, entry: lock.packages[name].entry }));
  } catch { roots = null; }
  rootsCache.set(dir, roots);
  return roots;
}

// Every AST node in `root`, depth first, without following resolved types.
function* nodes(root) {
  const seen = new Set();
  const stack = [root];
  while (stack.length) {
    const n = stack.pop();
    if (!n || typeof n !== 'object' || seen.has(n)) continue;
    seen.add(n);
    if (Array.isArray(n)) { for (let i = n.length - 1; i >= 0; i--) stack.push(n[i]); continue; }
    if (typeof n.type === 'string') yield n;
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' && v && typeof v === 'object' && v.k && !v.type) continue;
      if (v && typeof v === 'object') stack.push(v);
    }
  }
}

export class Analysis {
  constructor(path, text, readOther = (f) => readFileSync(f, 'utf8'), opts = {}) {
    this.path = path;
    this.text = text;
    this.readOther = readOther;
    // A direct Analysis of a project file resolves its packages the way the server does.
    this.roots = opts.roots ?? projectRoots(path) ?? [];
    this.failure = null;
    this.diagnostics = [];
    this.probes = new Map();
    try {
      const r = loadFile(path, {
        readFile: (f) => (f === path ? text : readOther(f)),
        exists: (f) => f === path || existsSync(f),
        roots: this.roots,
      });
      this.result = r;
      this.diagnostics = r.diagnostics;
      this.projectDiagnostics();
      this.capabilityDiagnostics();
    } catch (e) {
      this.result = null;
      this.failure = e;
    }
  }

  // `ruu check` also fails a file whose package uses a native its capability policy does not
  // grant. With no policy file the gate is off for every package, so there is nothing to add.
  // The gate reads the modules from disk: a native typed into an unsaved buffer is reported
  // once the file is saved, exactly as `ruu check` would see it.
  capabilityDiagnostics() {
    if (!this.result) return;
    try {
      const root = findProjectRoot(dirname(this.path)) ?? dirname(this.path);
      if (!existsSync(join(root, POLICY_FILE))) return;
      const policy = loadPolicy(root);
      for (const v of checkCapabilities(this.result.modules ?? new Map(), root, policy)) {
        this.diagnostics.push({
          severity: 'error', code: 'E-C001', line: v.line, col: v.col, file: v.file,
          message: `${v.pkg} uses ${v.native} and needs the '${v.cap}' capability, which it was not granted`,
        });
      }
    } catch { /* an unreadable policy is a project error, not a diagnostic about this file */ }
  }

  // Project-level problems `ruu check` stops on before it checks anything: a capability policy
  // or a lock file it cannot read. They have no line of their own, so they sit at the top of the
  // file; `ruu check` prints them as `ruu: <message>` and exits before reporting anything else.
  projectDiagnostics() {
    const root = findProjectRoot(dirname(this.path)) ?? dirname(this.path);
    const add = (message) => this.diagnostics.push({ severity: 'error', line: 0, col: 0, file: this.path, message: `ruu: ${message}` });
    try { if (existsSync(join(root, POLICY_FILE))) loadPolicy(root); } catch (e) { add(e.message); }
    try { readLock(root); } catch (e) { add(e.message); }
  }

  // The declarations of the loaded program: this file's and those of the modules it imports.
  items() {
    if (!this.result) return [];
    return this.result.program.items;
  }

  // The innermost function item that contains a 0-based line of this file.
  enclosingFn(line) {
    const own = [...nodes(this.result.program)].filter((n) => n.type === 'Fn' && (!n.file || n.file === this.path));
    let best = null;
    for (const f of own) if (f.line - 1 <= line && (!best || f.line > best.line)) best = f;
    return best;
  }

  // Walks one function in source order with a stack of scopes, and reports every local binder
  // (parameter, let, for variable, closure parameter, match-arm binding) with the uses that
  // resolve to it. This is exact scoping: a use is attached to the innermost binder in scope
  // where the walk reaches it, with no need for node end positions.
  scopes(fn) {
    const text = this.text;
    const binders = [];
    const uses = [];
    const stack = [new Map()];
    const bind = (name, line0, col0, type, kind) => {
      const b = { kind: 'local', name, line: line0, col: col0, type, what: kind, refs: [], file: this.path };
      binders.push(b);
      stack[stack.length - 1].set(name, b);
      return b;
    };
    const find = (name) => { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].has(name)) return stack[i].get(name); return null; };
    const enums = this.result.env.enums;
    const variantTypes = (scrutTy, path) => {
      let t = scrutTy;
      if (t && t.k === 'ref') t = t.inner;
      const info = t && t.k === 'named' ? enums?.get(t.name) : null;
      return info ? info.variants.get(path[path.length - 1]) ?? [] : [];
    };
    const pattern = (pat, type) => {
      if (!pat) return;
      if (pat.type === 'BindingPattern') bind(pat.name, pat.line - 1, pat.col - 1, type, 'pattern binding');
      else if (pat.type === 'VariantPattern') {
        const types = variantTypes(type, pat.path ?? []);
        (pat.elems ?? []).forEach((e, i) => pattern(e, types[i] ?? null));
      } else if (Array.isArray(pat.elems)) pat.elems.forEach((e) => pattern(e, null));
    };
    const walk = (n) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      switch (n.type) {
        case 'Block': case 'UnsafeBlock': case 'AtomicBlock': {
          stack.push(new Map());
          const body = n.stmts ? n : n.body;
          if (body && body.stmts) { body.stmts.forEach(walk); walk(body.tail); } else walk(n.body);
          stack.pop();
          return;
        }
        case 'Let': {
          walk(n.init);
          if (n.name) {
            const c = nameCol(text, n.line - 1, n.name, n.col - 1);
            bind(n.name, n.line - 1, c >= 0 ? c : n.col - 1, (n.init && n.init.ty && n.init.ty.k && n.init.ty) || null, n.mutable ? 'var' : 'let');
          }
          return;
        }
        case 'For': {
          walk(n.iter);
          stack.push(new Map());
          const c = nameCol(text, n.line - 1, n.name, n.col - 1);
          const it = n.iter && n.iter.ty;
          let et = null;
          if (it && (it.k === 'range' || it.k === 'array')) et = it.elem;
          else if (it && it.k === 'named') { const m = /^Vec<(.*)>$/.exec(it.name); if (m) et = m[1]; }
          bind(n.name, n.line - 1, c >= 0 ? c : n.col - 1, et, 'loop variable');
          walk(n.body);
          stack.pop();
          return;
        }
        case 'Closure': {
          stack.push(new Map());
          const ft = n.ty && n.ty.k === 'fn' ? n.ty : null;
          let from = n.col - 1;
          n.params.forEach((p, i) => {
            const c = nameCol(text, n.line - 1, p.name, from);
            if (c >= 0) from = c + p.name.length;
            bind(p.name, n.line - 1, c >= 0 ? c : n.col - 1, ft && ft.params[i] && ft.params[i].k !== 'err' ? ft.params[i] : null, 'closure parameter');
          });
          walk(n.body);
          stack.pop();
          return;
        }
        case 'Match': {
          walk(n.scrutinee);
          for (const arm of n.arms) {
            stack.push(new Map());
            pattern(arm.pattern, n.scrutinee.ty);
            walk(arm.guard);
            walk(arm.body);
            stack.pop();
          }
          return;
        }
        case 'Path': {
          if (n.segments && n.segments.length === 1) {
            const b = find(n.segments[0]);
            if (b) { b.refs.push({ line: n.line - 1, col: n.col - 1, file: this.path }); uses.push({ node: n, binder: b }); }
          }
          return;
        }
      }
      for (const [k, v] of Object.entries(n)) {
        if (k === 'ty' && v && typeof v === 'object' && v.k && !v.type) continue;
        if (k === 'file' || k === 'captures') continue;
        if (v && typeof v === 'object') walk(v);
      }
    };
    const sig = this.result.env.fns.get(fn.name);
    // A method's `self` is not in env.fns: its type is the impl block's target.
    const selfTy = (fn.params ?? []).some((p) => p.name === 'self') ? this.implTargetOf(fn) : null;
    (fn.params ?? []).forEach((p, i) => {
      const c = nameCol(text, fn.line - 1, p.name);
      const t = sig && sig.params[i] ? (sig.params[i].ty ?? sig.params[i]) : p.name === 'self' ? selfTy : null;
      bind(p.name, fn.line - 1, c >= 0 ? c : fn.col - 1, t, 'parameter');
    });
    walk(fn.body);
    return { binders, uses };
  }

  // The local binder at a position: either a use of it or its own declaration.
  localAt(line, col, w) {
    const fn = this.enclosingFn(line);
    if (!fn) return null;
    const { binders } = this.scopes(fn);
    for (const b of binders) {
      if (b.name !== w.word) continue;
      if (b.line === line && col >= b.col && col <= b.col + b.name.length) return b;
      if (b.refs.some((r) => r.line === line && w.start === r.col)) return b;
    }
    // A use inside an interpolated string hole has no node position of its own: take the
    // nearest earlier binder of that name that is still in scope on that line.
    const holes = binders.filter((b) => b.name === w.word && b.refs.some((r) => r.line === line));
    return holes.length ? holes[holes.length - 1] : null;
  }

  // The declaration a name refers to at (line, col): a local first, then a top-level item.
  lookup(line, col) {
    if (!this.result) return null;
    const w = wordAt(this.text, line, col);
    if (!w) return null;
    if (w.qualified === w.word) {
      const b = this.localAt(line, col, w);
      if (b) return b;
    }
    const wanted = w.qualified;
    for (const it of this.result.program.items) {
      if (!it.name || it.name !== wanted) continue;
      if (!['Fn', 'Struct', 'Enum', 'Trait', 'Const', 'TypeAlias'].includes(it.type)) continue;
      const file = it.file ?? this.path;
      const text = file === this.path ? this.text : safeRead(file);
      const base = wanted.split('::').pop();
      const c = text ? nameCol(text, it.line - 1, base, it.col - 1) : -1;
      return { kind: 'item', item: it, name: wanted, line: it.line - 1, col: c >= 0 ? c : it.col - 1, file };
    }
    return null;
  }

  references(line, col, includeDeclaration = true) {
    const f = this.lookup(line, col);
    if (!f) return null;
    const out = [];
    const uri = (file) => pathToFileURL(file).href;
    if (f.kind === 'local') {
      for (const r of f.refs) out.push({ uri: uri(f.file), range: range(r.line, r.col, r.col + f.name.length) });
      if (includeDeclaration) out.push({ uri: uri(f.file), range: range(f.line, f.col, f.col + f.name.length) });
      return out;
    }
    const name = f.name;
    const seen = new Set();
    const push = (file, l0, c0, len) => {
      const key = `${file}:${l0}:${c0}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ uri: uri(file), range: range(l0, c0, c0 + len) });
    };
    for (const n of nodes(this.result.program)) {
      const segs = n.type === 'Path' ? (n.resolvedSegs ?? n.segments) : n.type === 'StructLit' ? n.path : n.type === 'VariantPattern' ? n.path : null;
      const joined = Array.isArray(segs) ? segs.join('::') : n.type === 'NamedType' ? n.name : null;
      if (joined !== name || !n.line) continue;
      const file = n.file ?? this.path;
      const text = file === this.path ? this.text : safeRead(file) ?? '';
      const w = wordAt(text, n.line - 1, n.col - 1);
      if (!w) continue;
      const base = name.split('::').pop();
      const c = nameCol(text, n.line - 1, base, n.col - 1);
      if (c >= 0) push(file, n.line - 1, c, base.length);
    }
    if (includeDeclaration) push(f.file, f.line, f.col, name.split('::').pop().length);
    return out;
  }

  completion(line, col) {
    if (!this.result) return [];
    const s = lineOf(this.text, line).slice(0, col);
    const m = /([A-Za-z0-9_]+(?:::[A-Za-z0-9_]*)*)$/.exec(s);
    const prefix = m ? m[1] : '';
    const items = [];
    const seen = new Set();
    const add = (label, kind, detail) => { if (!seen.has(label)) { seen.add(label); items.push({ label, kind, detail }); } };
    // CompletionItemKind: 3 function, 5 field, 6 variable, 7 struct, 9 module, 13 enum,
    // 14 keyword, 20 enum member, 21 constant.
    if (/\.[A-Za-z0-9_]*$/.test(s)) {
      const typed = /([A-Za-z0-9_]*)$/.exec(s)[1];
      const dot = this.dotBefore(line, col);
      const p = dot >= 0 ? this.probeAt(line, col, PROBE) : null;
      let recv = p && p.result ? probeMemberType(p, line) : null;
      // A probe cannot repair every context (a `match` arm, for one). A plain local still has
      // a type from the checker's own scopes, which is enough to list its members.
      if (!recv) recv = this.localTypeAt(line, dot);
      if (p && recv) for (const mem of p.membersOf(recv)) add(mem.label, mem.kind, mem.detail);
      else {
        // The receiver could not be typed (a value the checker gave up on, or a buffer the
        // placeholder could not repair): every method in the program is still a useful list.
        for (const [k, v] of this.result.env.methods ?? []) for (const name of (v instanceof Map ? v.keys() : [])) add(name, 3, `method of ${k}`);
      }
      return items.filter((i) => i.label.startsWith(typed));
    }
    // Field names inside a struct literal: `P { | }` and `P { x: 1, | }`. Fields already
    // written are left out, so the list shrinks as the literal is filled in.
    const lit = /([A-Za-z_][A-Za-z0-9_]*(?:::[A-Za-z_][A-Za-z0-9_]*)*)\s*\{([^{}]*)$/.exec(s);
    if (lit) {
      const info = this.result.env.structs?.get(lit[1]);
      if (info) {
        const used = new Set([...lit[2].matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*:/g)].map((m) => m[1]));
        const typed = /([A-Za-z0-9_]*)$/.exec(s)[1];
        for (const [name, fieldTy] of info.fields) {
          if (name.startsWith('$') || used.has(name)) continue;
          add(name, 5, `field ${name}: ${showType(fieldTy) ?? '?'}`);
        }
        return items.filter((i) => i.label.startsWith(typed));
      }
    }
    if (prefix.includes('::')) {
      const cut = prefix.lastIndexOf('::') + 2;
      const head = prefix.slice(0, cut);
      const tail = prefix.slice(cut);
      const owner = head.slice(0, -2);
      for (const it of this.result.program.items) if (it.name && it.name.startsWith(head)) add(it.name.slice(head.length), kindOf(it), signatureOf(this, it));
      const en = this.result.env.enums.get(owner);
      if (en) for (const v of en.variants.keys()) add(v, 20, `${owner} variant`);
      // Associated functions: the methods of the type that do not take `self`.
      for (const [name, sig] of this.result.env.methods?.get(owner) ?? []) {
        if (sig?.params?.[0]?.isSelf) continue;
        add(name, 3, signatureLabel(name, sig));
      }
      // `string::` and the rest of the standard library: the names are the checker's own table.
      for (const key of Object.keys(STD)) if (key.startsWith(head)) add(key.slice(head.length), 3, signatureLabel(key.slice(head.length), STD[key]));
      return items.filter((i) => i.label.startsWith(tail));
    }
    const fn = this.enclosingFn(line);
    if (fn) {
      const { binders } = this.scopes(fn);
      for (const b of binders) if (b.line <= line) add(b.name, 6, b.type ? showAny(b.type) : b.what);
    }
    for (const it of this.result.program.items) if (it.name && !it.name.includes('::') && ['Fn', 'Struct', 'Enum', 'Trait', 'Const'].includes(it.type)) add(it.name, kindOf(it), signatureOf(this, it));
    for (const mod of this.result.modules?.values?.() ?? []) if (mod.key) add(mod.key.split('/').pop(), 9, 'module');
    for (const kw of KEYWORDS) add(kw, 14, 'keyword');
    const namespaces = new Set(['core', 'math', 'string', 'collections', 'io', 'os', 'time', 'json', 'binary', 'testing', 'crypto', 'filesystem']);
    for (const key of Object.keys(STD)) namespaces.add(key.split('::')[0]);
    for (const ns of [...namespaces].sort()) add(ns, 9, 'standard library');
    return items.filter((i) => i.label.startsWith(prefix));
  }

  // The buffer as it would parse if the statement being typed ended at (line, col): the rest of
  // that line is dropped, every bracket still open is closed and the statement is terminated.
  // Declarations above the cursor survive, which is all a completion or a signature needs.
  probeAt(line, col, insert) {
    const k = `${line}:${col}:${insert}`;
    if (this.probes.has(k)) return this.probes.get(k);
    let a = null;
    try {
      const lines = this.text.split('\n');
      const head = lines.slice(0, line).join('\n');
      const prefix = (lines[line] ?? '').slice(0, col) + insert;
      if (/^\s*\/\//.test(prefix)) throw new Error('inside a comment');
      const closers = [];
      for (const ch of `${head}\n${prefix}`) {
        if (ch === '(') closers.push(')');
        else if (ch === '[') closers.push(']');
        else if (ch === '{') closers.push('}');
        else if (ch === ')' || ch === ']' || ch === '}') closers.pop();
      }
      // Close the expression's own brackets, end the statement, then close the blocks around it.
      const closing = closers.reverse();
      let n = 0;
      while (n < closing.length && closing[n] !== '}') n++;
      const semi = /;\s*$/.test(prefix) ? '' : ';';
      const text = `${head ? `${head}\n` : ''}${prefix}${closing.slice(0, n).join('')}${semi}${closing.slice(n).join('')}`;
      a = new Analysis(this.path, text, this.readOther, { roots: this.roots });
    } catch { a = null; }
    this.probes.set(k, a);
    return a;
  }

  // The dot this member access at (line, col) follows, or -1.
  dotBefore(line, col) {
    const s = lineOf(this.text, line);
    let i = Math.min(col, s.length);
    while (i > 0 && WORD.test(s[i - 1])) i--;
    return s[i - 1] === '.' ? i - 1 : -1;
  }

  // The checked type of the expression a member access reads from: `q.` still types `q` once a
  // placeholder member is appended, and `f(x).` types the call.
  memberType(line, dot) {
    if (dot < 0) return null;
    const p = this.probeAt(line, dot + 1, PROBE);
    return p && p.result ? probeMemberType(p, line) : null;
  }

  receiverType(line, col) { return this.memberType(line, this.dotBefore(line, col)); }

  // The declared type of the local whose name ends at `dot` on `line`.
  localTypeAt(line, dot) {
    const s = lineOf(this.text, line);
    let a = Math.min(dot, s.length);
    let b = a;
    while (a > 0 && WORD.test(s[a - 1])) a--;
    if (a === b) return null;
    const name = s.slice(a, b);
    const fn = this.enclosingFn(line);
    if (!fn) return null;
    const { binders } = this.scopes(fn);
    let found = null;
    for (const x of binders) if (x.name === name && x.line <= line && x.type) found = x;
    return found ? found.type : null;
  }

  // The fields, variants and methods of a type, as completion items.
  membersOf(t) {
    const base = unwrapRef(t);
    const out = [];
    if (!base) return out;
    const env = this.result.env;
    if (base.k === 'named') {
      const st = env.structs?.get(base.name);
      if (st) for (const [name, fieldTy] of st.fields) {
        if (name.startsWith('$')) continue; // internal slots such as Vec's `$items`
        out.push({ label: name, kind: 5, detail: `field ${name}: ${showType(fieldTy) ?? '?'}` });
      }
      const en = env.enums?.get(base.name);
      if (en) for (const v of en.variants.keys()) out.push({ label: v, kind: 20, detail: `${base.name}::${v}` });
    }
    const tables = [env.methods?.get(base.name)];
    if (base.k === 'dyn') tables.push(env.traitSigs?.get(base.name));
    for (const table of tables) if (table instanceof Map) {
      for (const [name, sig] of table) out.push({ label: name, kind: 3, detail: methodSignature(name, sig) });
    }
    return out;
  }

  hover(line, col) {
    const w = wordAt(this.text, line, col);
    if (!w || !this.result) return null;
    const found = this.lookup(line, col);
    let text = null;
    // `self` is bound by the impl block, not by a `let`: its type is the impl's target.
    if (!found && w.word === 'self') {
      const t = this.selfTypeAt(line);
      if (t) text = `self: ${t}`;
    }
    if (found && found.kind === 'item') {
      const it = found.item;
      if (it.type === 'Fn') {
        const sig = this.result.env.fns.get(found.name);
        text = sig ? fnSignature(found.name, sig) : `fn ${found.name}`;
      } else text = `${it.type.toLowerCase()} ${found.name}`;
    } else if (found && found.kind === 'local') {
      text = `${found.what ?? 'let'} ${found.name}${found.type ? `: ${showAny(found.type)}` : ''}`;
    } else {
      // A member of a value: a field, a method or a variant, before the expression fallback.
      text = text ?? this.memberInfo(line, w);
      // An expression node that starts at the word: its checked type.
      if (!text) for (const n of nodes(this.result.program)) {
        if (n.line - 1 === line && n.col - 1 === w.start && n.ty && n.ty.k && !n.type.endsWith('Type')) {
          const t = showType(n.ty);
          if (t) { text = `${w.word}: ${t}`; break; }
        }
      }
    }
    if (!text) return null;
    return { contents: { kind: 'markdown', value: '```ruu\n' + text + '\n```' }, range: range(line, w.start, w.end) };
  }

  // The target of the impl block a method sits in, as a checked type.
  implTargetOf(fn) {
    for (const it of this.result.program.items) {
      if (it.type !== 'Impl' || it.file !== this.path) continue;
      if (!(it.methods ?? []).some((m) => m === fn || (m.line === fn.line && m.name === fn.name))) continue;
      const name = it.target?.name;
      if (!name) return null;
      return { k: 'named', kind: this.result.env.structs?.has(name) ? 'struct' : 'enum', name };
    }
    return null;
  }

  // The type `self` has on a line: the target of the impl block whose method it sits in.
  selfTypeAt(line) {
    const fn = this.enclosingFn(line);
    return fn ? this.implTargetOf(fn)?.name ?? null : null;
  }

  // What `value.member` names at (line, col): a field's type, a method's signature, or an
  // enum variant. Null when the word is not a member of anything.
  memberInfo(line, w) {
    const env = this.result.env;
    for (const n of nodes(this.result.program)) {
      if (n.line - 1 !== line) continue;
      const isCall = n.type === 'Call' && n.callee?.type === 'Field';
      const name = isCall ? n.callee.name : (n.type === 'Field' || n.type === 'OptionalField') ? n.name : null;
      if (name !== w.word) continue;
      const objTy = isCall ? n.callee.object?.ty : n.object?.ty;
      const base = unwrapRef(objTy);
      if (!base) continue;
      const sig = env.methods?.get(base.name)?.get(w.word) ?? (base.k === 'dyn' ? env.traitSigs?.get(base.name)?.get(w.word) : null);
      if (isCall || sig) { if (sig) return methodSignature(w.word, sig); }
      if (base.k === 'named') {
        const fieldTy = env.structs?.get(base.name)?.fields.get(w.word);
        if (fieldTy) return `field ${w.word}: ${showType(fieldTy) ?? '?'}`;
        if (env.enums?.get(base.name)?.variants.has(w.word)) return `${base.name}::${w.word}`;
      }
    }
    // A field of the struct declaration the word sits in.
    for (const it of this.result.program.items) {
      if (it.type !== 'Struct' || it.file !== this.path) continue;
      const f = (it.fields ?? []).find((x) => x.name === w.word && x.line - 1 === line);
      if (f) return `field ${w.word}: ${showType(env.structs?.get(it.name)?.fields.get(w.word)) ?? '?'}`;
    }
    return null;
  }

  // Signature help for the call the cursor sits inside: the unmatched '(' before it decides.
  signatureHelp(line, col) {
    if (!this.result) return null;
    const s = lineOf(this.text, line).slice(0, col);
    let depth = 0, open = -1;
    for (let i = s.length - 1; i >= 0; i--) {
      const ch = s[i];
      if (ch === ')' || ch === ']' || ch === '}') depth++;
      else if (ch === '(') { if (depth === 0) { open = i; break; } depth--; }
      else if (ch === '[' || ch === '{') { if (depth === 0) return null; depth--; }
    }
    if (open < 0) return null;
    const before = s.slice(0, open);
    const m = /([A-Za-z_][A-Za-z0-9_]*)$/.exec(before);
    if (!m) return null;
    const name = m[1];
    const start = m.index;
    // A call being typed does not parse: probe it with a placeholder argument. After a value
    // the placeholder needs a comma of its own (`2__ruu_probe` would be an invalid number).
    const prev = s.trimEnd().slice(-1);
    const a = this.probeAt(line, col, prev === '(' || prev === ',' || prev === '' ? PROBE : `, ${PROBE}`);
    if (!a || !a.result) return null;
    const env = a.result.env;
    let sig = null;
    if (before[start - 1] === '.') {
      const base = unwrapRef(a.memberType(line, start - 1));
      if (base) sig = env.methods?.get(base.name)?.get(name) ?? (base.k === 'dyn' ? env.traitSigs?.get(base.name)?.get(name) : null);
    } else if (before.slice(0, start).endsWith('::')) {
      const owner = /([A-Za-z_][A-Za-z0-9_]*)$/.exec(before.slice(0, start - 2))?.[1];
      if (owner) sig = env.methods?.get(owner)?.get(name) ?? env.fns?.get(`${owner}::${name}`) ?? STD[`${owner}::${name}`] ?? null;
    } else {
      sig = env.fns?.get(name) ?? STD[name] ?? null;
    }
    if (!sig) return null;
    let active = 0, d2 = 0;
    for (let i = open + 1; i < s.length; i++) {
      const ch = s[i];
      if (ch === '(' || ch === '[' || ch === '{') d2++;
      else if (ch === ')' || ch === ']' || ch === '}') d2--;
      else if (ch === ',' && d2 === 0) active++;
    }
    // A method's receiver is not one of the arguments an editor should highlight.
    const params = paramsOf(sig, { self: false });
    const label = `fn ${name}(${paramsOf(sig).join(', ')})${retOf(sig)}`;
    return {
      signatures: [{ label, parameters: params.map((p) => ({ label: p })) }],
      activeSignature: 0,
      activeParameter: Math.min(active, Math.max(0, params.length - 1)),
    };
  }

  // Rename is offered where a name resolves: a local binder or a top-level declaration.
  prepareRename(line, col) {
    const f = this.lookup(line, col);
    if (!f) return null;
    const base = f.name.split('::').pop();
    if (f.kind === 'local') return { range: range(f.line, f.col, f.col + base.length), placeholder: base };
    const w = wordAt(this.text, line, col);
    if (!w) return null;
    return { range: range(line, w.start, w.end), placeholder: base };
  }

  rename(line, col, newName) {
    if (typeof newName !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(newName) || KEYWORDS.includes(newName)) return null;
    const f = this.lookup(line, col);
    if (!f) return null;
    const base = f.name.split('::').pop();
    const changes = {};
    const push = (file, l0, c0) => { (changes[pathToFileURL(file).href] ??= []).push({ range: range(l0, c0, c0 + base.length), newText: newName }); };
    if (f.kind === 'local') {
      for (const r of f.refs) push(f.file, r.line, r.col);
      push(f.file, f.line, f.col);
    } else {
      for (const loc of this.references(line, col, true) ?? []) {
        (changes[loc.uri] ??= []).push({ range: loc.range, newText: newName });
      }
    }
    return { changes };
  }

  // Every occurrence of the symbol under the cursor in this file, for editor highlighting.
  documentHighlights(line, col) {
    const f = this.lookup(line, col);
    if (!f) return [];
    const uri = pathToFileURL(this.path).href;
    const out = [];
    const decl = (l0, c0, n) => ({ range: range(l0, c0, c0 + n), kind: 3 });
    const use = (l0, c0, n) => ({ range: range(l0, c0, c0 + n), kind: 1 });
    if (f.kind === 'local') {
      out.push(decl(f.line, f.col, f.name.length));
      for (const r of f.refs) out.push(use(r.line, r.col, f.name.length));
      return out;
    }
    const base = f.name.split('::').pop();
    for (const loc of this.references(line, col, true) ?? []) {
      if (loc.uri !== uri) continue;
      const isDecl = loc.range.start.line === f.line && loc.range.start.character === f.col;
      out.push(isDecl ? decl(f.line, f.col, base.length) : { range: loc.range, kind: 1 });
    }
    return out;
  }

  // Quick fixes the checker already names: a `did you mean 'x'?` hint becomes a replacement.
  codeActions(line, col) {
    const out = [];
    const uri = pathToFileURL(this.path).href;
    const lspDiags = toLspDiagnostics(this).get(this.path) ?? [];
    for (const d of this.diagnostics) {
      if ((d.file ?? this.path) !== this.path) continue;
      if (Math.max(0, (d.line ?? 1) - 1) !== line) continue;
      // The checker names the wrong word and the right one: `has no field 'nmae' (did you
      // mean 'name'?)`. The wrong word is what gets replaced; the diagnostic itself can point
      // at the whole expression instead (`P` for a struct literal), so it is not the target.
      const m = /'([A-Za-z_][A-Za-z0-9_]*)'[^']*did you mean '([A-Za-z_][A-Za-z0-9_]*)'/.exec(String(d.message));
      if (!m) continue;
      const [, bad, good] = m;
      if (bad === good) continue;
      const found = nameCol(this.text, line, bad);
      const w = found >= 0 ? { start: found, end: found + bad.length, word: bad } : wordAt(this.text, line, Math.max(0, (d.col ?? 1) - 1));
      if (!w || w.word === good) continue;
      const c0 = Math.max(0, (d.col ?? 1) - 1);
      const attached = lspDiags.filter((x) => x.code === d.code && x.range.start.line === line && x.range.start.character === c0);
      out.push({
        title: `Replace '${w.word}' with '${good}'`,
        kind: 'quickfix',
        ...(attached.length ? { diagnostics: attached } : {}),
        edit: { changes: { [uri]: [{ range: range(line, w.start, w.end), newText: good }] } },
      });
    }
    return out;
  }

  // Every declaration the loaded program can see, for `workspace/symbol`.
  workspaceSymbols(query = '') {
    if (!this.result) return [];
    const q = String(query ?? '').toLowerCase();
    const kinds = { Fn: 12, Struct: 23, Enum: 10, Trait: 11, Const: 14, TypeAlias: 5 };
    const out = [];
    // Items without a file come from the prelude: they are in scope everywhere, and listing
    // them as workspace symbols would bury the project's own declarations.
    const own = this.result.program.items.filter((it) => it.name && kinds[it.type] && it.file);
    own.sort((a, b) => (a.file === this.path ? 0 : 1) - (b.file === this.path ? 0 : 1));
    for (const it of own) {
      const base = it.name.split('::').pop();
      if (q && !it.name.toLowerCase().includes(q) && !base.toLowerCase().includes(q)) continue;
      const file = it.file;
      const text = file === this.path ? this.text : safeRead(file) ?? '';
      const line = Math.max(0, (it.line ?? 1) - 1);
      const c = Math.max(0, nameCol(text, line, base, (it.col ?? 1) - 1));
      out.push({ name: it.name, kind: kinds[it.type], location: { uri: pathToFileURL(file).href, range: range(line, c, c + base.length) } });
      if (out.length >= 200) break;
    }
    return out;
  }

  // Top-level declarations of this file, as LSP DocumentSymbols (flat list).
  documentSymbols() {
    if (!this.result) return [];
    // SymbolKind: 12 function, 23 struct, 10 enum, 11 interface, 14 constant.
    const kinds = { Fn: 12, Struct: 23, Enum: 10, Trait: 11, Const: 14 };
    const out = [];
    for (const it of this.result.program.items) {
      if (!it.name || it.name.includes('::') || !kinds[it.type]) continue;
      if (it.file !== this.path) continue;
      const line = Math.max(0, (it.line ?? 1) - 1);
      const col = nameCol(this.text, line, it.name);
      const c = col >= 0 ? col : 0;
      const r = range(line, c, c + it.name.length);
      out.push({ name: it.name, kind: kinds[it.type], range: r, selectionRange: r });
    }
    // Methods of this file's impl blocks, as `Type::method`.
    for (const it of this.result.program.items) {
      if (it.type !== 'Impl' || it.file !== this.path) continue;
      const owner = it.target?.name ?? '';
      for (const m of it.methods ?? []) {
        const line = Math.max(0, (m.line ?? 1) - 1);
        const c = Math.max(0, nameCol(this.text, line, m.name, (m.col ?? 1) - 1));
        const r = range(line, c, c + m.name.length);
        out.push({ name: owner ? `${owner}::${m.name}` : m.name, kind: 6, range: r, selectionRange: r });
      }
    }
    return out;
  }

  definition(line, col) {
    const f = this.lookup(line, col);
    if (!f) return null;
    const text = f.file === this.path ? this.text : safeRead(f.file);
    const w = text ? wordAt(text, f.line, f.col) : null;
    return { uri: pathToFileURL(f.file).href, range: range(f.line, f.col, w ? w.end : f.col + f.name.length) };
  }
}

function safeRead(f) { try { return readFileSync(f, 'utf8'); } catch { return null; } }
function range(line, a, b) { return { start: { line, character: a }, end: { line, character: b } }; }

// ---- diagnostics ----
export function toLspDiagnostics(a) {
  const byFile = new Map();
  const add = (file, d) => { if (!byFile.has(file)) byFile.set(file, []); byFile.get(file).push(d); };
  if (a.failure) {
    add(a.path, { range: range(0, 0, 1), severity: 1, source: 'ruu', message: `internal error: ${a.failure.message}` });
    return byFile;
  }
  for (const d of a.diagnostics) {
    const file = d.file ?? a.path;
    const text = file === a.path ? a.text : safeRead(file) ?? '';
    const line = Math.max(0, (d.line ?? 1) - 1), col = Math.max(0, (d.col ?? 1) - 1);
    const w = wordAt(text, line, col);
    const end = w ? Math.max(w.end, col + 1) : col + 1;
    add(file, {
      range: range(line, col, end),
      severity: d.severity === 'error' ? 1 : d.severity === 'warning' ? 2 : 3,
      code: d.code,
      source: 'ruu',
      message: String(d.message).replace(/^\d+:\d+: /, ''),
    });
  }
  return byFile;
}

// ---- JSON-RPC over stdio ----
export function runServer(input = process.stdin, output = process.stdout) {
  const docs = new Map(); // uri -> text
  const published = new Map(); // entry uri -> uris of other files we last sent errors for
  let buf = Buffer.alloc(0);
  let shutdown = false;

  const send = (msg) => {
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...msg }), 'utf8');
    output.write(`Content-Length: ${body.length}\r\n\r\n`);
    output.write(body);
  };
  const reply = (id, result) => send({ id, result });
  const fail = (id, code, message) => send({ id, error: { code, message } });

  const pathOf = (uri) => { try { return fileURLToPath(uri); } catch { return null; } };
  const overlay = (f) => { const u = pathToFileURL(f).href; return docs.has(u) ? docs.get(u) : readFileSync(f, 'utf8'); };
  const analyse = (uri) => {
    const path = pathOf(uri);
    if (!path || !docs.has(uri)) return null;
    return new Analysis(path, docs.get(uri), overlay, { roots: projectRoots(path) });
  };

  const publish = (uri) => {
    const a = analyse(uri);
    if (!a) return;
    const byFile = toLspDiagnostics(a);
    const mine = byFile.get(a.path) ?? [];
    send({ method: 'textDocument/publishDiagnostics', params: { uri, diagnostics: mine } });
    // Errors that belong to an imported file go to that file's own list. A file that had errors
    // in the last check of this document and has none now gets an empty list: otherwise the
    // editor keeps showing errors the checker no longer reports.
    const before = published.get(uri) ?? new Set();
    const now = new Set();
    for (const [file, list] of byFile) {
      if (file === a.path) continue;
      const other = pathToFileURL(file).href;
      now.add(other);
      send({ method: 'textDocument/publishDiagnostics', params: { uri: other, diagnostics: list } });
    }
    for (const other of before) if (!now.has(other)) send({ method: 'textDocument/publishDiagnostics', params: { uri: other, diagnostics: [] } });
    published.set(uri, now);
  };

  const handle = (m) => {
    const { id, method, params } = m;
    switch (method) {
      case 'initialize':
        return reply(id, {
          capabilities: {
            textDocumentSync: { openClose: true, change: 1 },
            hoverProvider: true,
            definitionProvider: true,
            referencesProvider: true,
            documentSymbolProvider: true,
            workspaceSymbolProvider: true,
            documentHighlightProvider: true,
            codeActionProvider: true,
            renameProvider: { prepareProvider: true },
            signatureHelpProvider: { triggerCharacters: ['(', ','] },
            completionProvider: { triggerCharacters: ['.', ':'] },
          },
          serverInfo: { name: 'ruu-lsp', version: '1' },
        });
      case 'initialized': case '$/cancelRequest': case 'workspace/didChangeConfiguration': return undefined;
      case 'shutdown': shutdown = true; return reply(id, null);
      case 'exit': process.exit(shutdown ? 0 : 1); return undefined;
      case 'textDocument/didOpen': {
        const d = params.textDocument;
        docs.set(d.uri, d.text);
        return publish(d.uri);
      }
      case 'textDocument/didChange': {
        const ch = params.contentChanges;
        if (ch && ch.length) docs.set(params.textDocument.uri, ch[ch.length - 1].text);
        return publish(params.textDocument.uri);
      }
      case 'textDocument/didSave':
        rootsCache.delete(dirname(pathOf(params.textDocument.uri) ?? '.'));
        return docs.has(params.textDocument.uri) ? publish(params.textDocument.uri) : undefined;
      case 'textDocument/didClose':
        docs.delete(params.textDocument.uri);
        published.delete(params.textDocument.uri);
        return send({ method: 'textDocument/publishDiagnostics', params: { uri: params.textDocument.uri, diagnostics: [] } });
      case 'textDocument/hover': {
        const a = analyse(params.textDocument.uri);
        return reply(id, a ? a.hover(params.position.line, params.position.character) : null);
      }
      case 'textDocument/references': {
        const a = analyse(params.textDocument.uri);
        return reply(id, a ? a.references(params.position.line, params.position.character, params.context?.includeDeclaration !== false) : null);
      }
      case 'textDocument/completion': {
        const a = analyse(params.textDocument.uri);
        return reply(id, a ? { isIncomplete: false, items: a.completion(params.position.line, params.position.character) } : null);
      }
      case 'textDocument/documentSymbol': {
        const a = analyse(params.textDocument.uri);
        return reply(id, a ? a.documentSymbols() : null);
      }
      case 'textDocument/signatureHelp': {
        const a = analyse(params.textDocument.uri);
        return reply(id, a ? a.signatureHelp(params.position.line, params.position.character) : null);
      }
      case 'textDocument/prepareRename': {
        const a = analyse(params.textDocument.uri);
        return reply(id, a ? a.prepareRename(params.position.line, params.position.character) : null);
      }
      case 'textDocument/rename': {
        const a = analyse(params.textDocument.uri);
        return reply(id, a ? a.rename(params.position.line, params.position.character, params.newName) : null);
      }
      case 'textDocument/documentHighlight': {
        const a = analyse(params.textDocument.uri);
        return reply(id, a ? a.documentHighlights(params.position.line, params.position.character) : null);
      }
      case 'textDocument/codeAction': {
        const a = analyse(params.textDocument.uri);
        return reply(id, a ? a.codeActions(params.position.line, params.position.character) : []);
      }
      case 'workspace/symbol': {
        const a = analyse(params.textDocument?.uri ?? [...docs.keys()][0]);
        return reply(id, a ? a.workspaceSymbols(params.query) : []);
      }
      case 'textDocument/definition': {
        const a = analyse(params.textDocument.uri);
        return reply(id, a ? a.definition(params.position.line, params.position.character) : null);
      }
      default:
        if (id !== undefined) return fail(id, -32601, `method not supported: ${method}`);
        return undefined;
    }
  };

  const drain = () => {
    for (;;) {
      const head = buf.indexOf('\r\n\r\n');
      if (head < 0) return;
      const m = /Content-Length: *(\d+)/i.exec(buf.subarray(0, head).toString('ascii'));
      if (!m) { buf = buf.subarray(head + 4); continue; }
      const len = Number(m[1]);
      if (buf.length < head + 4 + len) return;
      const body = buf.subarray(head + 4, head + 4 + len).toString('utf8');
      buf = buf.subarray(head + 4 + len);
      let msg;
      try { msg = JSON.parse(body); } catch { send({ id: null, error: { code: -32700, message: 'parse error' } }); continue; }
      try { handle(msg); } catch (e) { if (msg?.id !== undefined) fail(msg.id, -32603, String(e && e.message)); }
    }
  };
  input.on('data', (chunk) => { buf = Buffer.concat([buf, chunk]); drain(); });
  input.on('end', () => process.exit(shutdown ? 0 : 1));
}
