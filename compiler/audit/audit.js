// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// `ruu audit`: the checks that are about safety rather than about types.
//
// The front end already refuses programs that break the type rules, and the ownership pass
// refuses the ones that would use a moved or aliased value. Audit adds the questions a
// reviewer would ask about a program that compiles:
//
//   E-A000  the program does not compile at all; its diagnostics are the findings
//   E-A100  an `unsafe` block: everything inside it is on the author to justify
//   E-A101  crypto::reveal outside an unsafe block
//   E-A102  a secret value handed to print/to_string, which writes it out in the clear
//   E-A103  a cast between integers that narrows, so a value may not survive it
//   E-A104  old() outside an ensures clause, where it has nothing to refer to
//   E-A105  assert/verify on a condition that is already a literal
//   E-A110  untrusted text from a source reaches a sink (warning)
//   E-A120  a handle from sql::/text::/img:: is never closed in the function that opened it (warning)
//
// Every finding carries a file, a line and a column, because a finding you cannot jump to
// is not worth printing. Nothing here is a guess: each rule looks at the checked program.

import { resolve } from 'node:path';
import { loadFile, CheckFailed } from '../interpreter/interpreter.js';

const INT = /^(u?)int(\d+)$/;

// Calls that inspect a value without taking ownership of it, for the E-A120 escape rule.
const NEUTRAL_CALLS = new Set(['to_string', 'print', 'assert', 'verify', 'io::print', 'io::print_line', 'io::eprint', 'io::eprint_line']);

const HANDLE_KINDS = {
  'sql::open': { close: 'sql::close', kind: 'a database connection' },
  'sql::prepare': { close: 'sql::finalize', kind: 'a statement' },
  'text::font_load': { close: 'text::font_free', kind: 'a font' },
  'text::shape': { close: 'text::run_free', kind: 'a shaped run' },
  'text::glyph_render': { close: 'text::bm_free', kind: 'a glyph bitmap' },
  'img::decode': { close: 'img::free', kind: 'an image' },
};

function bits(name) {
  const m = INT.exec(name ?? '');
  return m ? Number(m[2]) : null;
}

export function audit(file, ctx = {}) {
  let loaded;
  try {
    loaded = loadFile(file, ctx);
  } catch (e) {
    if (e instanceof CheckFailed) return e.diagnostics.map((d) => finding(d.severity, d.code, d.message, d, file));
    return [finding('error', 'E-A000', e.message, { line: e.line ?? 0, col: e.col ?? 0 }, file)];
  }

  const findings = loaded.diagnostics.map((d) => finding(d.severity, d.code, d.message, d, file));
  const walker = new Walker(file, findings);
  walker.program(loaded.program);
  findings.push(...taintFindings(loaded.program, file));
  return findings;
}

function finding(severity, code, message, at, file) {
  return {
    severity: severity === 'warning' ? 'warning' : severity === 'info' ? 'info' : 'error',
    code,
    message,
    line: at?.line ?? 0,
    col: at?.col ?? 0,
    // The program's own file keeps the path the user typed; only an imported file shows its resolved path.
    file: at?.file && resolve(at.file) !== resolve(file) ? at.file : file,
  };
}

class Walker {
  constructor(file, findings) {
    this.file = file;
    this.findings = findings;
    this.unsafe = 0;
    this.inEnsures = 0;
  }

  add(severity, code, message, node) {
    this.findings.push(finding(severity, code, message, node, this.file));
  }

  program(program) {
    for (const item of program.items ?? []) this.walk(item);
  }

  walk(node) {
    if (node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const x of node) this.walk(x); return; }

    switch (node.type) {
      case 'UnsafeBlock': {
        this.add('info', 'E-A100', "unsafe block: the checks this block bypasses are the author's responsibility", node);
        this.unsafe++;
        this.walk(node.body);
        this.unsafe--;
        return;
      }
      case 'Old': {
        if (!this.inEnsures) this.add('warning', 'E-A104', 'old() only means something inside an ensures clause', node);
        break;
      }
      case 'Assert': case 'Verify': {
        if (isConstant(node.cond)) this.add('warning', 'E-A105', `${node.type.toLowerCase()} on a constant condition is either always true or never reached`, node);
        break;
      }
      case 'Cast': {
        this.narrowing(node);
        break;
      }
      case 'Call': {
        this.call(node);
        break;
      }
      case 'Fn': {
        for (const r of node.requires ?? []) this.walk(r);
        this.inEnsures++;
        for (const e of node.ensures ?? []) this.walk(e);
        this.inEnsures--;
        if (node.body) {
          this.handleLeaks(node);
          this.walk(node.body);
        }
        return;
      }
    }

    for (const [k, v] of Object.entries(node)) {
      if (k === 'ty' || k === 'resolved' || k === 'resolvedSegs' || k === 'method' || k === 'target') continue;
      if (v && typeof v === 'object') this.walk(v);
    }
  }

  // E-A120: a handle returned by sql::open/prepare, text::font_load/shape/glyph_render or
  // img::decode that a function never closes, returns, stores or hands off leaks for the rest
  // of the run. Conservative on purpose: any use outside the owning native family (return,
  // struct literal, assignment, a call outside the family) counts as a handoff, and a shadowed
  // name drops the tracking. What remains is a handle this function alone is responsible for.
  handleLeaks(fn) {
    const bindings = new Map();
    const initCall = (e) => {
      while (e && e.type === 'Try') e = e.operand;
      return e && e.type === 'Call' ? calleeName(e) : null;
    };
    const scanDecls = (n) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { for (const x of n) scanDecls(x); return; }
      if (n.type === 'Let' && n.name && n.init) {
        const cn = initCall(n.init);
        if (cn && HANDLE_KINDS[cn]) {
          if (bindings.has(n.name)) bindings.get(n.name).escaped = true;
          else bindings.set(n.name, { close: HANDLE_KINDS[cn].close, family: cn.split('::')[0] + '::', kind: HANDLE_KINDS[cn].kind, src: cn, node: n, closed: false, escaped: false });
        }
      }
      if (n.type === 'Match') {
        const cn = initCall(n.scrutinee);
        if (cn && HANDLE_KINDS[cn]) {
          for (const arm of n.arms ?? []) {
            const pat = arm.pattern;
            const pname = pat && pat.type === 'VariantPattern' ? (pat.path ?? [])[(pat.path ?? []).length - 1] : null;
            if (pname === 'Ok') {
              for (const el of pat.elems ?? []) {
                if (el && el.type === 'BindingPattern' && el.name) {
                  if (bindings.has(el.name)) bindings.get(el.name).escaped = true;
                  else bindings.set(el.name, { close: HANDLE_KINDS[cn].close, family: cn.split('::')[0] + '::', kind: HANDLE_KINDS[cn].kind, src: cn, node: el, closed: false, escaped: false });
                }
              }
            }
          }
        }
      }
      for (const [k, v] of Object.entries(n)) {
        if (k === 'ty' || k === 'resolved' || k === 'resolvedSegs') continue;
        if (v && typeof v === 'object') scanDecls(v);
      }
    };
    scanDecls(fn.body);
    if (!bindings.size) return;
    const scanUses = (n, ctx) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { for (const x of n) scanUses(x, ctx); return; }
      if (n.type === 'Call') {
        const cn = calleeName(n);
        for (const a of n.args ?? []) scanUses(a, { call: cn });
        return;
      }
      if (n.type === 'Path' && (n.segments ?? []).length === 1 && bindings.has(n.segments[0])) {
        const b = bindings.get(n.segments[0]);
        if (ctx && ctx.call === b.close) b.closed = true;
        else if (ctx && ctx.call && (ctx.call.startsWith(b.family) || NEUTRAL_CALLS.has(ctx.call))) { /* used, but not closed or handed off */ }
        else b.escaped = true;
      }
      for (const [k, v] of Object.entries(n)) {
        if (k === 'ty' || k === 'resolved' || k === 'resolvedSegs') continue;
        if (v && typeof v === 'object') scanUses(v, null);
      }
    };
    scanUses(fn.body, null);
    for (const b of bindings.values()) {
      if (!b.closed && !b.escaped) {
        this.add('warning', 'E-A120', `${b.kind} from ${b.src} is never closed with ${b.close} in this function; the runtime frees it at process exit, but it leaks while the program runs`, b.node);
      }
    }
  }

  call(node) {
    const name = calleeName(node);
    if (name === 'crypto::reveal' && !this.unsafe) {
      this.add('error', 'E-A101', 'crypto::reveal turns a secret into plain bytes and is only allowed inside unsafe', node);
    }
    if ((name === 'print' || name === 'to_string') && node.args?.some(isSecret)) {
      this.add('error', 'E-A102', `${name} of a secret would write it out in the clear`, node);
    }
  }

  narrowing(node) {
    const from = node.expr?.ty, to = node.ty;
    const a = bits(from?.name), b = bits(to?.name);
    if (a !== null && b !== null && b < a) {
      this.add('warning', 'E-A103', `casting ${from.name} to ${to.name} narrows: a value that does not fit traps at run time`, node);
    }
  }
}

function calleeName(call) {
  const c = call.callee;
  if (!c) return null;
  if (c.type === 'Path') return (c.resolvedSegs ?? c.segments).join('::');
  return null;
}

function isSecret(arg) {
  return arg?.ty?.k === 'prim' && arg.ty.name === 'secret';
}

function isConstant(e) {
  if (!e || typeof e !== 'object') return false;
  if (['IntLit', 'FloatLit', 'BoolLit', 'StringLit', 'DecimalLit'].includes(e.type)) return true;
  if (e.type === 'Paren') return isConstant(e.expr);
  if (e.type === 'Unary') return isConstant(e.operand);
  if (e.type === 'Binary') return isConstant(e.left) && isConstant(e.right);
  return false;
}

// ---- untrusted data reaching a sink ----
//
// This is a taint check, not a proof. It follows untrusted text inside one function body:
// from a source (a read of a file, a line from the terminal, a parsed document, a revealed
// secret) through string operations, locals, fields and tuple/vector elements, to a sink
// (printing, writing a file, or using the text as a path). Findings are warnings, because
// printing text that came from a user is a normal thing for a program to do.
//
// What it does not do, and says so in docs/AUDIT.md:
//   * no flow between functions: a call is treated as passing its tainted arguments through
//     when it returns text, and a function that sanitises its input looks like a pass-through
//   * no aliasing through references, no taint on struct values as a whole, only on the
//     fields that were assigned tainted text
//   * a loop body is walked twice, which catches the common "collect in a loop" shape but is
//     not a fixed point
//   * numbers and booleans derived from untrusted text are not tainted, since they cannot
//     carry an injection payload
const SOURCES = new Map([
  ['fs::read_text', 'a file read'],
  ['fs::read_bytes', 'a file read'],
  ['fs::list_dir', 'a directory listing'],
  ['io::read_line', 'terminal input'],
  ['io::read_all', 'terminal input'],
  ['os::args', 'a program argument'],
  ['os::env', 'an environment variable'],
  ['json::parse', 'a parsed document'],
  ['crypto::reveal', 'a revealed secret'],
]);

// A sink that writes text somewhere, and the argument positions that are the text.
const TEXT_SINKS = new Map([
  ['print', 'print'],
  ['io::print', 'io::print'],
  ['io::print_line', 'io::print_line'],
  ['io::eprint', 'io::eprint'],
  ['io::eprint_line', 'io::eprint_line'],
  ['fs::write_text', 'a file write'],
  ['fs::append_text', 'a file write'],
  ['fs::write_bytes', 'a file write'],
]);

// Every fs:: function takes a path, and a path built from untrusted text is its own problem.
const FS_FNS = /^fs::/;

export function taintFindings(program, file) {
  const out = [];
  for (const item of program.items ?? []) {
    if (item.type !== 'Fn' || !item.body) continue;
    new TaintFn(item, file, out).run();
  }
  return out;
}

class TaintFn {
  constructor(fn, file, out) {
    this.fn = fn;
    this.file = file;
    this.out = out;
    this.env = new Map(); // name -> the source description that reached it
  }

  run() {
    this.stmts(this.fn.body.stmts ?? []);
    if (this.fn.body.tail) this.expr(this.fn.body.tail);
  }

  report(node, message) {
    this.out.push(finding('warning', 'E-A110', message, node, this.file));
  }

  stmts(list) {
    for (const s of list ?? []) this.stmt(s);
  }

  stmt(s) {
    if (!s || typeof s !== 'object') return;
    switch (s.type) {
      case 'Let': {
        const src = s.init ? this.expr(s.init) : null;
        if (!s.name) return; // `let (a, b) = ...`: the taint pass does not follow it yet
        if (src) this.env.set(s.name, src);
        else this.env.delete(s.name);
        // `var n = Note { body: line }`: the field is what carries the text.
        if (s.init && s.init.type === 'StructLit') {
          for (const f of s.init.fields ?? []) {
            const fsrc = this.expr(f.value);
            if (fsrc) this.setKey(`${s.name}.${f.name}`, fsrc);
          }
        }
        return;
      }
      case 'Assign': {
        const src = this.expr(s.value);
        this.place(s.target, src);
        return;
      }
      case 'ExprStmt': this.expr(s.expr); return;
      case 'Return': if (s.value) this.expr(s.value); return;
      case 'If': {
        this.expr(s.cond);
        const before = new Map(this.env);
        this.block(s.then);
        const afterThen = new Map(this.env);
        this.env = new Map(before);
        if (s.else) this.block(s.else);
        this.env = merge(afterThen, this.env);
        return;
      }
      case 'While': case 'Loop': case 'For': {
        const from = s.iter ? this.expr(s.iter) : null;
        if (s.cond) this.expr(s.cond);
        if (s.type === 'For') {
          if (from) this.env.set(s.name, from); else this.env.delete(s.name);
        }
        // Twice: the second pass sees what the first one put in the environment.
        this.block(s.body);
        this.block(s.body);
        return;
      }
      case 'UnsafeBlock': case 'AtomicBlock': this.block(s.body ?? s); return;
      case 'Break': case 'Continue': return;
      default: this.walk(s);
    }
  }

  block(b) {
    if (!b) return;
    if (b.type === 'Block') { this.stmts(b.stmts); if (b.tail) this.expr(b.tail); return; }
    this.stmt(b);
  }

  place(target, src) {
    if (!target) return;
    if (target.type === 'Path' && target.segments?.length === 1) {
      if (src) this.env.set(target.segments[0], src);
      else this.env.delete(target.segments[0]);
      return;
    }
    if (target.type === 'Field') {
      const base = this.nameOf(target.object);
      if (base) this.setKey(`${base}.${target.name}`, src);
      return;
    }
    if (target.type === 'Index') {
      const base = this.nameOf(target.object);
      if (base) this.setKey(`${base}[]`, src);
      return;
    }
    if (target.type === 'Unary') this.place(target.operand, src);
  }

  setKey(key, src) {
    if (src) this.env.set(key, src);
    else this.env.delete(key);
  }

  nameOf(e) {
    if (!e) return null;
    if (e.type === 'Path' && e.segments?.length === 1) return e.segments[0];
    if (e.type === 'Paren') return this.nameOf(e.expr);
    return null;
  }

  // The source description that reaches this expression, or null when it is clean.
  expr(e) {
    if (!e || typeof e !== 'object') return null;
    switch (e.type) {
      case 'StringLit': case 'IntLit': case 'FloatLit': case 'BoolLit': case 'DecimalLit':
      case 'NoneLit': case 'Closure': case 'Range':
        return null;
      case 'Paren': return this.expr(e.expr);
      case 'Path': {
        const name = this.nameOf(e);
        return name ? (this.env.get(name) ?? null) : null;
      }
      case 'Field': {
        this.expr(e.object);
        const base = this.nameOf(e.object);
        return base ? (this.env.get(`${base}.${e.name}`) ?? null) : null;
      }
      case 'Index': {
        const inner = this.expr(e.object);
        this.expr(e.index);
        const base = this.nameOf(e.object);
        return (base && this.env.get(`${base}[]`)) || inner;
      }
      case 'StructLit': {
        const base = this.nameOf(e);
        for (const f of e.fields ?? []) {
          const src = this.expr(f.value);
          if (src && base) this.setKey(`${base}.${f.name}`, src);
        }
        return null;
      }
      case 'TupleLit': return e.elems.map((x) => this.expr(x)).find(Boolean) ?? null;
      case 'ArrayLit': return (e.elems ?? []).map((x) => this.expr(x)).find(Boolean) ?? null;
      case 'VecLit': return (e.elems ?? []).map((x) => this.expr(x)).find(Boolean) ?? null;
      case 'Binary': {
        const l = this.expr(e.left);
        const r = this.expr(e.right);
        // Only text concatenation carries taint on; arithmetic produces a number.
        const isText = (t) => t && (t.k === 'prim' && (t.name === 'string' || t.name === 'bytes'));
        if (e.op === '+' && (isText(e.ty) || isText(e.left?.ty) || isText(e.right?.ty))) return l ?? r;
        return null;
      }
      case 'Unary': return this.expr(e.operand);
      case 'Cast': return null;
      case 'Borrow': return this.expr(e.operand);
      case 'Try': return this.expr(e.operand);
      case 'If': {
        this.expr(e.cond);
        return this.expr(e.then) ?? (e.else ? this.expr(e.else) : null);
      }
      case 'Match': {
        const from = this.expr(e.scrutinee);
        let src = null;
        for (const arm of e.arms ?? []) {
          // A binding in the pattern takes the taint of what is being matched.
          const names = [];
          patternNames(arm.pattern, names);
          const saved = new Map();
          for (const n of names) {
            saved.set(n, this.env.get(n) ?? null);
            if (from) this.env.set(n, from); else this.env.delete(n);
          }
          if (arm.guard) this.expr(arm.guard);
          src = this.expr(arm.body) ?? src;
          for (const [n, v] of saved) { if (v) this.env.set(n, v); else this.env.delete(n); }
        }
        return src;
      }
      case 'Block': {
        this.stmts(e.stmts ?? []);
        return e.tail ? this.expr(e.tail) : null;
      }
      case 'OptionalField': return this.expr(e.object);
      case 'OptRecv': return this.expr(e.origin);
      case 'Call': return this.call(e);
      default: this.walk(e);
        return null;
    }
  }

  call(e) {
    const name = calleeName(e) ?? methodName(e);
    const args = (e.args ?? []).map((a) => this.expr(a));
    const first = args.find(Boolean) ?? null;
    // `all.push(w)` puts the element into the vector, so the vector holds tainted text.
    if (name && /::push$/.test(name) && first) {
      const recv = this.nameOf(e.callee?.object);
      if (recv) this.setKey(`${recv}[]`, first);
    }
    if (name && SOURCES.has(name)) {
      const src = `${SOURCES.get(name)} (${name})`;
      return src;
    }
    if (name && TEXT_SINKS.has(name) && first) {
      this.report(e, `untrusted text from ${first} reaches ${TEXT_SINKS.get(name)}`);
    }
    if (name && FS_FNS.test(name)) {
      const pathSrc = args[0];
      if (pathSrc && !TEXT_SINKS.has(name)) {
        this.report(e.args?.[0] ?? e, `untrusted text from ${pathSrc} is used as a filesystem path in ${name}`);
      }
    }
    // Anything else passes taint through when it hands text back.
    const ret = e.ty;
    const textish = !ret || (ret.k === 'prim' && (ret.name === 'string' || ret.name === 'bytes')) || ret.k === 'named';
    if (name === 'core::clone' || name === 'string::trim') return first;
    return textish ? first : null;
  }

  walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach((x) => this.walk(x)); return; }
    for (const [k, v] of Object.entries(node)) {
      if (k === 'ty' || k === 'resolved' || k === 'resolvedSegs' || k === 'method' || k === 'target') continue;
      if (v && typeof v === 'object') {
        if (v.type) this.expr(v);
        else this.walk(v);
      }
    }
  }
}

// Names a pattern binds, at any depth.
function patternNames(p, out) {
  if (!p || typeof p !== 'object') return;
  if (Array.isArray(p)) { p.forEach((x) => patternNames(x, out)); return; }
  if (p.type === 'BindingPattern') { out.push(p.name); return; }
  for (const [k, v] of Object.entries(p)) {
    if (k === 'ty' || k === 'resolved') continue;
    if (v && typeof v === 'object') patternNames(v, out);
  }
}

function merge(a, b) {
  const out = new Map(a);
  for (const [k, v] of b) if (!out.has(k)) out.set(k, v);
  return out;
}

function methodName(call) {
  const m = call.method;
  return m ? `${m.owner}::${m.name}` : null;
}
