// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A small CSS selector engine for the prerender DOM (compiler/site/fake_dom.js), so a page that
// calls query / query_all / closest / matches gives the same answer while prerendering as in the
// browser. Supported, and checked against Chrome in tests/site/selector.test.js:
//
//   type, *, #id, .class, [attr], [attr=v] [attr~=v] [attr|=v] [attr^=v] [attr$=v] [attr*=v]
//   (values bare or quoted), compounds like a.b#c[d], descendant, >, + and ~ combinators,
//   comma lists, :first-child :last-child :only-child :nth-child(n|odd|even|an+b) :empty
//   :not(a, b) with simple arguments.
//
// Anything else (pseudo-classes such as :hover, pseudo-elements, namespaces, escapes, attribute
// flags) raises a SelectorError naming the selector and the part that is not supported. The
// prerender turns it into a failed route: it never answers a selector it does not understand.
export class SelectorError extends Error {}

const IDENT = /^-?(?:[A-Za-z_]|[^\x00-\x7f])(?:[\w-]|[^\x00-\x7f])*/;
const bad = (sel, why) => { throw new SelectorError(`unsupported selector "${sel}": ${why}`); };

// ---- parsing ----
// A selector list is [complex]; a complex is { parts: [compound, comb, compound, ...] } with
// comb one of ' ', '>', '+', '~'; a compound is { tag, simples: [...] }.
export function parseSelector(sel) {
  if (typeof sel !== 'string' || sel.trim() === '') bad(String(sel), 'it is empty');
  const s = sel;
  let i = 0;
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const ident = (what) => {
    const m = IDENT.exec(s.slice(i));
    if (!m) bad(sel, `expected ${what} at position ${i}`);
    i += m[0].length;
    return m[0];
  };
  const quotedOrIdent = () => {
    if (s[i] === '"' || s[i] === "'") {
      const q = s[i++];
      let v = '';
      while (i < s.length && s[i] !== q) { if (s[i] === '\\') bad(sel, 'escapes inside strings'); v += s[i++]; }
      if (s[i] !== q) bad(sel, 'an unterminated string');
      i++;
      return v;
    }
    const m = /^[^\s\]"'\\]+/.exec(s.slice(i));
    if (!m) bad(sel, `expected a value at position ${i}`);
    i += m[0].length;
    return m[0];
  };
  const nth = (arg) => {
    const t = arg.trim().toLowerCase().replace(/\s+/g, '');
    if (t === 'odd') return [2, 1];
    if (t === 'even') return [2, 0];
    let m = /^([+-]?\d+)$/.exec(t);
    if (m) return [0, +m[1]];
    m = /^([+-]?\d*)n(?:([+-]\d+))?$/.exec(t);
    if (!m) bad(sel, `":nth-child(${arg})" is not an+b, odd or even`);
    const a = m[1] === '' || m[1] === '+' ? 1 : m[1] === '-' ? -1 : +m[1];
    return [a, m[2] ? +m[2] : 0];
  };
  const compound = (inNot) => {
    const c = { tag: null, simples: [] };
    let any = false;
    if (s[i] === '*') { i++; any = true; if (s[i] === '|') bad(sel, 'namespaces'); }
    else if (IDENT.test(s.slice(i))) { c.tag = ident('a type').toLowerCase(); any = true; if (s[i] === '|') bad(sel, 'namespaces'); }
    for (;;) {
      const ch = s[i];
      if (ch === '#') { i++; c.simples.push({ k: 'id', v: ident('an id') }); any = true; }
      else if (ch === '.') { i++; c.simples.push({ k: 'class', v: ident('a class name') }); any = true; }
      else if (ch === '[') {
        i++; ws();
        const name = ident('an attribute name').toLowerCase();
        if (s[i] === '|' && s[i + 1] !== '=') bad(sel, 'namespaces');
        ws();
        if (s[i] === ']') { i++; c.simples.push({ k: 'attr', name, op: null }); any = true; continue; }
        const m = /^([~|^$*]?=)/.exec(s.slice(i));
        if (!m) bad(sel, `expected ] or an operator at position ${i}`);
        i += m[0].length; ws();
        const v = quotedOrIdent(); ws();
        if (/[iIsS]/.test(s[i] ?? '') && s[i + 1] === ']') bad(sel, 'attribute flags (i, s)');
        if (s[i] !== ']') bad(sel, `expected ] at position ${i}`);
        i++;
        c.simples.push({ k: 'attr', name, op: m[0], v });
        any = true;
      } else if (ch === ':') {
        if (s[i + 1] === ':') bad(sel, 'pseudo-elements');
        i++;
        const name = ident('a pseudo-class name').toLowerCase();
        if (s[i] === '(') {
          i++;
          let depth = 1, j = i;
          while (j < s.length && depth) { if (s[j] === '(') depth++; else if (s[j] === ')') depth--; j++; }
          if (depth) bad(sel, 'an unclosed (');
          const arg = s.slice(i, j - 1);
          i = j;
          if (name === 'nth-child') c.simples.push({ k: 'nth', ab: nth(arg) });
          else if (name === 'not') {
            if (inNot) bad(sel, 'nested :not()');
            const list = parseList(arg);
            for (const cx of list) if (cx.parts.length > 1) bad(sel, ':not() with combinators');
            c.simples.push({ k: 'not', list });
          } else bad(sel, `:${name}()`);
        } else if (name === 'first-child') c.simples.push({ k: 'nth', ab: [0, 1] });
        else if (name === 'last-child') c.simples.push({ k: 'last' });
        else if (name === 'only-child') c.simples.push({ k: 'only' });
        else if (name === 'empty') c.simples.push({ k: 'empty' });
        else bad(sel, `:${name}`);
        any = true;
      } else break;
    }
    if (!any) bad(sel, `expected a selector at position ${i}`);
    return c;
  };
  const parseList = (text) => parseSelector(text);
  const complex = (inNot) => {
    const parts = [];
    ws();
    parts.push(compound(inNot));
    for (;;) {
      const before = i;
      ws();
      if (i >= s.length || s[i] === ',') break;
      let comb = ' ';
      if ('>+~'.includes(s[i])) { comb = s[i++]; ws(); }
      else if (i === before) bad(sel, `unexpected "${s[i]}" at position ${i}`);
      parts.push(comb, compound(inNot));
    }
    return { parts };
  };
  const list = [];
  for (;;) {
    list.push(complex(false));
    ws();
    if (i >= s.length) break;
    if (s[i] !== ',') bad(sel, `unexpected "${s[i]}" at position ${i}`);
    i++;
  }
  return list;
}
// ---- matching ----
const elChildren = (p) => (p ? p.childNodes.filter((c) => c.nodeType === 1) : []);
const attrOf = (e, name) => {
  for (const [k, v] of e.attrs) if (k.toLowerCase() === name) return v;
  return null;
};
const nthOk = (a, b, pos) => (a === 0 ? pos === b : (pos - b) / a >= 0 && Number.isInteger((pos - b) / a));

function simpleOk(e, sm) {
  switch (sm.k) {
    case 'id': return e.attrs.get('id') === sm.v;
    case 'class': return (e.attrs.get('class') ?? '').split(/\s+/).includes(sm.v);
    case 'attr': {
      const v = attrOf(e, sm.name);
      if (v === null) return false;
      switch (sm.op) {
        case null: return true;
        case '=': return v === sm.v;
        case '~=': return sm.v !== '' && !/\s/.test(sm.v) && v.split(/\s+/).includes(sm.v);
        case '|=': return v === sm.v || v.startsWith(sm.v + '-');
        case '^=': return sm.v !== '' && v.startsWith(sm.v);
        case '$=': return sm.v !== '' && v.endsWith(sm.v);
        case '*=': return sm.v !== '' && v.includes(sm.v);
        default: return false;
      }
    }
    case 'nth': { const sib = elChildren(e.parentNode); return nthOk(sm.ab[0], sm.ab[1], sib.indexOf(e) + 1); }
    case 'last': { const sib = elChildren(e.parentNode); return sib[sib.length - 1] === e; }
    case 'only': return elChildren(e.parentNode).length === 1;
    case 'empty': return e.childNodes.every((c) => c.nodeType === 3 && c.data === '');
    case 'not': return !sm.list.some((cx) => compoundOk(e, cx.parts[0]));
    default: return false;
  }
}
function compoundOk(e, c) {
  if (c.tag !== null && e.localName !== c.tag) return false;
  return c.simples.every((sm) => simpleOk(e, sm));
}
const parentEl = (e) => (e.parentNode && e.parentNode.nodeType === 1 ? e.parentNode : null);
const prevEl = (e) => { const sib = elChildren(e.parentNode); const i = sib.indexOf(e); return i > 0 ? sib[i - 1] : null; };

// Does `e` match the complex selector, read right to left.
function complexOk(e, parts, idx = parts.length - 1) {
  if (!compoundOk(e, parts[idx])) return false;
  if (idx === 0) return true;
  const comb = parts[idx - 1];
  if (comb === '>') { const p = parentEl(e); return !!p && complexOk(p, parts, idx - 2); }
  if (comb === ' ') { for (let p = parentEl(e); p; p = parentEl(p)) if (complexOk(p, parts, idx - 2)) return true; return false; }
  if (comb === '+') { const p = prevEl(e); return !!p && complexOk(p, parts, idx - 2); }
  if (comb === '~') { for (let p = prevEl(e); p; p = prevEl(p)) if (complexOk(p, parts, idx - 2)) return true; return false; }
  return false;
}

const cache = new Map();
const compile = (sel) => {
  let l = cache.get(sel);
  if (!l) { l = parseSelector(sel); if (cache.size > 500) cache.clear(); cache.set(sel, l); }
  return l;
};

export function matches(e, sel) {
  const l = compile(sel);
  return l.some((cx) => complexOk(e, cx.parts));
}

// Matching descendants of `root` (or of each root in a list), in document order.
export function queryAll(roots, sel) {
  const l = compile(sel);
  const out = [];
  const walk = (n) => {
    for (const c of n.childNodes) {
      if (c.nodeType !== 1) continue;
      if (l.some((cx) => complexOk(c, cx.parts))) out.push(c);
      walk(c);
    }
  };
  for (const r of Array.isArray(roots) ? roots : [roots]) walk(r);
  return out;
}

export function closest(e, sel) {
  const l = compile(sel);
  for (let n = e; n && n.nodeType === 1; n = n.parentNode) if (l.some((cx) => complexOk(n, cx.parts))) return n;
  return null;
}
