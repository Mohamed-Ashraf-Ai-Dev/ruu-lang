// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Textual dump of the Ruu IR. This is the view `ruu run --emit-ir` prints: readable
// enough to check by eye that a pass did what it claims, without a binary format.

const LITERALS = new Set(['IntLit', 'FloatLit', 'DecimalLit', 'StringLit', 'BoolLit', 'NoneLit']);

export function printIr(program) {
  const out = [];
  out.push('; ruu ir');
  for (const it of program.items) {
    if (it.type === 'Fn') out.push(fnText(it));
    else if (it.type === 'Const') out.push(`const ${it.name} = ${expr(it.value)}`);
    // A module `var` is a real item in the lowered program (the interpreter, the js backend and
    // the llvm backend all initialize it), so the dump has to show it too.
    else if (it.type === 'GlobalVar') out.push(`var ${it.name} = ${expr(it.value)}`);
  }
  return out.join('\n');
}

function fnText(f) {
  const params = f.params.map((p) => `${p.name}: ${typeText(p.ty)}`).join(', ');
  const head = f.kind === 'method' ? `${f.owner}::${f.name}` : f.name;
  const lines = [`fn ${head}(${params})`];
  for (const r of f.requires) lines.push(`  require ${expr(r)}`);
  for (const e of f.ensures) lines.push(`  ensure ${expr(e)}`);
  if (f.body) lines.push(...blockLines(f.body, '  '));
  return lines.join('\n');
}

function blockLines(b, pad) {
  if (b.type !== 'Block') return [`${pad}${expr(b)}`];
  const lines = [`${pad}{`];
  for (const s of b.stmts) lines.push(...stmtLines(s, `${pad}  `));
  if (b.tail) lines.push(`${pad}  => ${expr(b.tail)}`);
  lines.push(`${pad}}`);
  return lines;
}

function stmtLines(s, pad) {
  switch (s.type) {
    case 'Let': {
      const ann = s.ty ? `: ${s.ty.type === 'NamedType' ? s.ty.name : s.ty.type}` : '';
      const init = s.init ? ` = ${expr(s.init)}` : '';
      const name = s.pattern
        ? `(${(s.pattern.elems ?? []).map((e) => (e.type === 'BindingPattern' ? e.name : '_')).join(', ')})`
        : s.name;
      return [`${pad}${s.mutable ? 'var' : 'let'} ${name}${ann}${init}`];
    }
    case 'Return': return [`${pad}return${s.value ? ` ${expr(s.value)}` : ''}`];
    case 'Break': return [`${pad}break`];
    case 'Continue': return [`${pad}continue`];
    case 'ExprStmt': return [`${pad}${expr(s.expr)}`];
    case 'Assert': case 'Verify': return [`${pad}${s.type.toLowerCase()} ${expr(s.cond)}`];
    case 'While': return [`${pad}while ${expr(s.cond)}`, ...blockLines(s.body, pad)];
    case 'Loop': return [`${pad}loop`, ...blockLines(s.body, pad)];
    case 'For': return [`${pad}for ${s.name} in ${expr(s.iter)} [${s.iterKind ?? '?'}]`, ...blockLines(s.body, pad)];
    default: return [`${pad}${s.type}`];
  }
}

function expr(e) {
  if (!e || typeof e !== 'object') return String(e);
  switch (e.type) {
    case 'IntLit': return `${e.value}${suffix(e.ty)}`;
    case 'FloatLit': return `${e.value}${suffix(e.ty)}`;
    case 'DecimalLit': return `${e.value}d`;
    case 'StringLit': return JSON.stringify(e.value);
    case 'Interp': return `"${e.parts.map((p) => (p.kind === 'text' ? p.value : `{${expr(p.expr)}}`)).join('')}"`;
    case 'BoolLit': return String(e.value);
    case 'NoneLit': return 'none';
    case 'Path': return e.segments.join('::');
    case 'Field': return `${expr(e.object)}.${e.name}`;
    case 'Index': return `${expr(e.object)}[${expr(e.index)}]`;
    case 'Binary': return `(${expr(e.left)} ${e.op} ${expr(e.right)})`;
    case 'Unary': return `${e.op}${expr(e.operand)}`;
    case 'Cast': return `${expr(e.expr)} as ${typeText(e.ty)}`;
    case 'Assign': return `${expr(e.target)} ${e.op} ${expr(e.value)}`;
    case 'Borrow': return `&${e.mut ? 'mut ' : ''}${expr(e.operand)}`;
    case 'Call': {
      const target = e.target
        ? (e.target.fn ? `fn:${e.target.fn}` : e.target.native ? `native:${e.target.native}` : e.target.builtin ? `builtin:${e.target.builtin}` : `method:${e.target.owner}::${e.target.name}${e.target.dyn ? ' [dyn]' : ''}`)
        : 'value';
      const args = e.args.map(expr).join(', ');
      const self = e.callKind === 'method' ? `${expr(e.callee.object)}.` : '';
      return `${target}(${self}${args})`;
    }
    case 'StructLit': return `${e.path.join('::')} { ${e.fields.map((f) => `${f.name}: ${expr(f.value)}`).join(', ')} }`;
    case 'ArrayLit': return `[${e.elems.map(expr).join(', ')}]`;
    case 'TupleLit': return `(${e.elems.map(expr).join(', ')})`;
    case 'Range': return `${expr(e.lo)}${e.inclusive ? '..=' : '..'}${expr(e.hi)}`;
    case 'Closure': {
      const caps = (e.captures ?? []).map((c) => c.name).join(', ');
      return `closure(${e.params.map((p) => p.name).join(', ')})${caps ? ` [captures: ${caps}]` : ''} ${expr(e.body)}`;
    }
    case 'Try': return `${expr(e.operand)}?`;
    case 'OptRecv': return `${expr(e.origin)}?`;
    case 'OptionalField': return `${expr(e.object)}?.${e.name}`;
    case 'Block': return `{ ${e.stmts.length} stmt(s)${e.tail ? ` => ${expr(e.tail)}` : ''} }`;
    case 'If': return `if ${expr(e.cond)} ${expr(e.then)}${e.otherwise ? ` else ${expr(e.otherwise)}` : ''}`;
    case 'Match': return `match ${expr(e.scrutinee)} { ${e.arms.length} arm(s) }`;
    case 'UnsafeBlock': return `unsafe ${expr(e.body)}`;
    case 'AtomicBlock': return `atomic ${expr(e.body)}`;
    case 'Old': return `old(${expr(e.expr)})`;
    default: return e.type;
  }
}

function typeText(t) {
  if (!t) return '?';
  if (t.type) {
    // A type still in syntax form (function parameters keep theirs).
    switch (t.type) {
      case 'NamedType': return t.name + (t.args && t.args.length ? `<${t.args.map(typeText).join(', ')}>` : '');
      case 'RefType': return `&${t.mut ? 'mut ' : ''}${typeText(t.inner)}`;
      case 'OptionalType': return `?${typeText(t.inner)}`;
      case 'ArrayType': return `[${typeText(t.elem)}]`;
      case 'TupleType': return `(${t.elems.map(typeText).join(', ')})`;
      case 'FnType': return `fn(${t.params.map(typeText).join(', ')})`;
      case 'DynType': return `dyn ${t.name}`;
      default: return t.type;
    }
  }
  if (t.k === 'prim') return t.name;
  if (t.k === 'named') return t.name;
  if (t.k === 'unit') return '()';
  if (t.k === 'ref') return `&${t.mut ? 'mut ' : ''}${typeText(t.inner)}`;
  if (t.k === 'opt') return `?${typeText(t.inner)}`;
  if (t.k === 'array') return `[${typeText(t.elem)}]`;
  if (t.k === 'dyn') return `dyn ${t.name}`;
  if (t.type) return t.type === 'NamedType' ? t.name : t.type;
  return t.k ?? '?';
}

function suffix(t) {
  return t && t.k === 'prim' && t.name !== 'int32' ? `:${t.name}` : '';
}
