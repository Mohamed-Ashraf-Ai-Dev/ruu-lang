// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A Language Server Protocol server for Ruu, over stdio (`ruu lsp`).
//
// Supported: text synchronisation (full documents), diagnostics, hover, go to definition,
// find references and completion.
// Each change re-runs the same loader and checker `ruu check` uses, with the editor's unsaved
// text standing in for the file on disk, so what the editor shows is what `ruu check` reports.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadFile } from '../interpreter/interpreter.js';
import * as ty from '../types/types.js';
import { KEYWORDS as LEXER_KEYWORDS } from '../lexer/tokens.js';

const WORD = /[A-Za-z0-9_]/;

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

function fnSignature(name, sig) {
  const params = sig.params.map((p, i) => `${p.name ?? `_${i}`}: ${showType(p.ty ?? p) ?? '?'}`);
  return `fn ${name}(${params.join(', ')})${sig.ret && sig.ret.k !== 'unit' ? ` -> ${showType(sig.ret)}` : ''}`;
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
  constructor(path, text, readOther = (f) => readFileSync(f, 'utf8')) {
    this.path = path;
    this.text = text;
    this.failure = null;
    this.diagnostics = [];
    try {
      const r = loadFile(path, {
        readFile: (f) => (f === path ? text : readOther(f)),
        exists: (f) => f === path || existsSync(f),
      });
      this.result = r;
      this.diagnostics = r.diagnostics;
    } catch (e) {
      this.result = null;
      this.failure = e;
    }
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
    (fn.params ?? []).forEach((p, i) => {
      const c = nameCol(text, fn.line - 1, p.name);
      bind(p.name, fn.line - 1, c >= 0 ? c : fn.col - 1, sig && sig.params[i] ? (sig.params[i].ty ?? sig.params[i]) : null, 'parameter');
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
    // CompletionItemKind: 3 function, 5 field, 6 variable, 7 class, 13 enum, 14 keyword, 20 enum member, 21 constant.
    if (/\.[A-Za-z0-9_]*$/.test(s)) {
      for (const [k, v] of this.result.env.methods ?? []) {
        for (const name of (v instanceof Map ? v.keys() : [])) add(name, 3, String(k));
      }
      const dp = /([A-Za-z0-9_]*)$/.exec(s)[1];
      return items.filter((i) => i.label.startsWith(dp));
    }
    if (prefix.includes('::')) {
      const head = prefix.slice(0, prefix.lastIndexOf('::') + 2);
      for (const it of this.result.program.items) if (it.name && it.name.startsWith(head)) add(it.name.slice(head.length), kindOf(it), signatureOf(this, it));
      const en = this.result.env.enums.get(head.slice(0, -2));
      if (en) for (const v of en.variants.keys()) add(v, 20, `${head.slice(0, -2)} variant`);
      return items.filter((i) => i.label.startsWith(prefix.slice(head.length)));
    }
    const fn = this.enclosingFn(line);
    if (fn) {
      const { binders } = this.scopes(fn);
      for (const b of binders) if (b.line <= line) add(b.name, 6, b.type ? showAny(b.type) : b.what);
    }
    for (const it of this.result.program.items) if (it.name && !it.name.includes('::') && ['Fn', 'Struct', 'Enum', 'Trait', 'Const'].includes(it.type)) add(it.name, kindOf(it), signatureOf(this, it));
    for (const mod of this.result.modules?.values?.() ?? []) if (mod.key) add(mod.key.split('/').pop(), 9, 'module');
    for (const kw of KEYWORDS) add(kw, 14, 'keyword');
    for (const ns of ['core', 'math', 'string', 'collections', 'io', 'os', 'time', 'json', 'binary', 'testing', 'crypto', 'filesystem']) add(ns, 9, 'standard library');
    return items.filter((i) => i.label.startsWith(prefix));
  }

  hover(line, col) {
    const w = wordAt(this.text, line, col);
    if (!w || !this.result) return null;
    const found = this.lookup(line, col);
    let text = null;
    if (found && found.kind === 'item') {
      const it = found.item;
      if (it.type === 'Fn') {
        const sig = this.result.env.fns.get(found.name);
        text = sig ? fnSignature(found.name, sig) : `fn ${found.name}`;
      } else text = `${it.type.toLowerCase()} ${found.name}`;
    } else if (found && found.kind === 'local') {
      text = `${found.what ?? 'let'} ${found.name}${found.type ? `: ${showAny(found.type)}` : ''}`;
    } else {
      // An expression node that starts at the word: its checked type.
      for (const n of nodes(this.result.program)) {
        if (n.line - 1 === line && n.col - 1 === w.start && n.ty && n.ty.k && !n.type.endsWith('Type')) {
          const t = showType(n.ty);
          if (t) { text = `${w.word}: ${t}`; break; }
        }
      }
    }
    if (!text) return null;
    return { contents: { kind: 'markdown', value: '```ruu\n' + text + '\n```' }, range: range(line, w.start, w.end) };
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
  const published = new Map(); // uri -> true when we last sent a non-empty list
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
    return new Analysis(path, docs.get(uri), overlay);
  };

  const publish = (uri) => {
    const a = analyse(uri);
    if (!a) return;
    const byFile = toLspDiagnostics(a);
    const mine = byFile.get(a.path) ?? [];
    send({ method: 'textDocument/publishDiagnostics', params: { uri, diagnostics: mine } });
    // Errors that belong to an imported file go to that file's own list.
    for (const [file, list] of byFile) {
      if (file === a.path) continue;
      send({ method: 'textDocument/publishDiagnostics', params: { uri: pathToFileURL(file).href, diagnostics: list } });
    }
  };

  const handle = (m) => {
    const { id, method, params } = m;
    switch (method) {
      case 'initialize':
        return reply(id, {
          capabilities: { textDocumentSync: { openClose: true, change: 1 }, hoverProvider: true, definitionProvider: true, referencesProvider: true, documentSymbolProvider: true, completionProvider: { triggerCharacters: ['.', ':'] } },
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
      case 'textDocument/didSave': return docs.has(params.textDocument.uri) ? publish(params.textDocument.uri) : undefined;
      case 'textDocument/didClose':
        docs.delete(params.textDocument.uri);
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
