// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Ownership and borrowing analysis.
//
// This is a static pass over the checked program, run after type checking. It answers
// one question for every place in a function: is the value there still valid, and is
// anyone holding a reference that forbids this use?
//
// The model, stated plainly:
//
//   Copy types     values that are plain data and can be duplicated freely: the
//                  primitives, references, function values, and structs/enums whose
//                  fields are all Copy. Assigning one copies it.
//   move types     values that own a buffer: `Vec<T>`, and any struct, enum, tuple or
//                  array that contains one. Assigning one *moves* it and the source is
//                  dead until it is assigned again.
//   borrows        `&x` and `&mut x` borrow a place. A borrow created in an expression
//                  lives until the end of that statement. A borrow stored in a `let`
//                  lives until the last use of that binding in the block.
//
// What it reports: E0700 use after move, E0701 double move, E0702 read/write/move while
// borrowed (including borrowing a place mutably twice), E0703 returning a reference to a
// local, E0704 moving out of a borrowed place, E0705 assigning to a borrowed place,
// E0707 a reference that outlives the value it borrows.
//
// What it does not do: it does not infer reference origins across function calls, and it is
// flow-insensitive inside loops (the loop body is analysed once and its result merged). Those are
// honest limits of this pass, not claims. A closure that captures a binding is tracked: the capture
// is a borrow that lives as long as the closure does, so handing the closure out of the block that
// declared what it captured is E0707.

const BUILTIN_READERS = new Set(['print', 'to_string', 'len', 'div_round']);

// A parameter's type is still a syntax node here (the checker keeps resolved types on the
// signature), so a reference parameter is recognised from the node or from `&self`.
const isRefNode = (p) => !!p.ref || p.ty?.type === 'RefType' || p.ty?.k === 'ref';
const unopt = t => t?.k === 'opt' ? unopt(t.inner) : t;
const carriesRef = t => unopt(t)?.k === 'ref';
const carriesTuple = t => unopt(t)?.k === 'ref' ? carriesTuple(unopt(t).inner) : ['tuple', 'array', 'named'].includes(unopt(t)?.k);
// Every origin a value carries, including the ones inside its tuple parts.
const deepOrigins = (parts) => (parts ?? []).flatMap((p) => [...p.origins, ...deepOrigins(p.parts)]);

export function checkOwnership(program, env, opts = {}) {
  const o = new Ownership(env, opts.file ?? null);
  o.program(program);
  return o.diags;
}

// The statement kinds the ownership pass dispatches. A kind in neither this set nor the cases below
// stops the compiler instead of being skipped.
// The binding a path key names: `outer.inner.xs` roots at `outer`, `v[0].f` at `v`. state.moved is
// keyed by path string, so this is the only thing that ties a key back to a binding.
function rootName(key) {
  const cut = key.search(/[.[]/);
  return cut < 0 ? key : key.slice(0, cut);
}

const OWNERSHIP_STMT_KINDS = new Set(['Assert', 'Break', 'Continue', 'ExprStmt', 'For', 'Let', 'Loop', 'Return', 'Verify', 'While']);

export class Ownership {
  constructor(env, file) {
    this.env = env;
    this.file = file;
    this.diags = [];
    this.copyCache = new Map();
  }

  // A node kind this pass does not recognise is a hole, not a no-op. The pass would skip
  // whatever the node contains - a read, a move, a borrow - and nothing downstream would
  // notice until something freed a block that was still reachable. A format string was
  // exactly that hole until `Interp` was added: the pass had no case for it and silently
  // walked nothing inside it. Adding a kind to the parser must extend this pass, and the
  // way to make that happen is to fail here rather than continue.
  unhandledKind(where, e) {
    const file = e?.file ?? this.file;
    const name = typeof file === 'string' ? file : file?.path ?? file?.name ?? '<unknown file>';
    throw new Error(`ownership pass does not handle a '${e?.type}' expression in ${where} at ${name}:${e?.line ?? 0}:${e?.col ?? 0}; add a case for it, because anything inside it is skipped`);
  }

  report(code, message, n) {
    const file = n?.file ?? this.file;
    const line = n?.line ?? 0, col = n?.col ?? 0;
    // Loop bodies are analysed twice (once per the first two iterations); the second
    // pass must not report the same finding again.
    if (this.diags.some((d) => d.severity === 'error' && d.code === code && d.message === message && d.line === line && d.col === col && (d.file ?? null) === (file ?? null))) return;
    this.diags.push({ severity: 'error', code, message, line, col, ...(file ? { file } : {}) });
  }

  // ---- copy-ness ----
  isCopy(t, seen = new Set()) {
    if (!t) return true;
    if (this.copyCache.has(t)) return this.copyCache.get(t);
    const r = this.computeCopy(t, seen);
    if (!seen.size) this.copyCache.set(t, r);
    return r;
  }

  containsConcurrencyHandle(t,seen=new Set()) {
    if(!t)return false;
    if(['JoinInt64','SenderInt64','ReceiverInt64','AtomicInt64','MutexInt64','FutureInt64','TaskInt64','AtomicBool','SenderString','ReceiverString','SenderBytes','ReceiverBytes'].includes(t.name))return true;
    if(t.inner)return this.containsConcurrencyHandle(t.inner,seen);
    if(t.elem)return this.containsConcurrencyHandle(t.elem,seen);
    if(t.elems)return t.elems.some(x=>this.containsConcurrencyHandle(x,seen));
    if(t.k==='named'&&!seen.has(t.name)){
      seen.add(t.name);
      const fields=t.kind==='struct'?[...(this.env.structs.get(t.name)?.fields.values()??[])]:[...(this.env.enums.get(t.name)?.variants.values()??[])].flat();
      return fields.some(x=>this.containsConcurrencyHandle(x,seen));
    }
    return false;
  }

  computeCopy(t, seen) {
    switch (t.k) {
      case 'prim': return true;
      case 'unit': case 'never': case 'err': case 'ref': case 'fn': case 'range': return true;
      case 'opt': return this.isCopy(t.inner, seen);
      case 'tuple': return t.elems.every((x) => this.isCopy(x, seen));
      case 'array': return this.isCopy(t.elem, seen);
      case 'dyn': return false;
      case 'named': {
        if(['JoinInt64','SenderInt64','ReceiverInt64','AtomicInt64','MutexInt64','FutureInt64','TaskInt64','AtomicBool','SenderString','ReceiverString','SenderBytes','ReceiverBytes'].includes(t.name))return false;
        if (seen.has(t.name)) return true; // a cycle through a reference is fine
        seen.add(t.name);
        const info = this.env.instanceInfo?.get(t.name);
        if (info && info.base === 'Vec') return false; // owns a buffer
        if (t.kind === 'struct') {
          const s = this.env.structs.get(t.name);
          if (!s) return true;
          for (const [name, ft] of s.fields) {
            if (name === '$items') return false;
            if (!this.isCopy(ft, seen)) return false;
          }
          return true;
        }
        const e = this.env.enums.get(t.name);
        if (!e) return true;
        for (const fields of e.variants.values()) if (!fields.every((ft) => this.isCopy(ft, seen))) return false;
        return true;
      }
      // A type kind this function does not know has no copy answer, and `true` is not a safe
      // stand-in for one: a copy of a value that owns a block leaves two owners, and the second
      // free is the one that crashes. The kinds are a closed set today, so reaching this line
      // means a kind was added to the type system and nobody answered the question here.
      default:
        throw new Error(`ownership pass does not know whether a type of kind '${t?.k}' is a copy at ${this.file?.path ?? this.file ?? '<unknown file>'}: add a case for it, because a copy of an owner is a second owner`);
    }
  }

  // ---- driver ----
  program(program) {
    this.storingRefParams = computeStoringRefParams(program);
    this.returnedRefParams = computeReturnedRefParams(program);
    for (const it of program.items) {
      if(it.type==='GlobalVar')this.fn({params:[],body:{type:'Block',stmts:[{type:'Let',name:'$global_init',init:it.value}],tail:null}});
      else if (it.type === 'Fn') this.fn(it);
      else if (it.type === 'Impl') for (const m of it.methods) this.fn(m, it.targetTy ?? null);
    }
  }

  fn(f, selfType) {
    if (!f.body) return;
    this.fnNode = f;
    this.locals = new Map([...(this.env.globals??[])].map(([name,g])=>[name,{ty:g.ty,isGlobal:true}])); // name -> { ty, isRef, isParam }
    this.retType = this.retOf(f, selfType);
    if (selfType) {
      // `self` is a parameter of the method; record its type so field types resolve.
      const selfParam = f.params.find((p) => p.name === 'self');
      if (selfParam) this.locals.set('self', { ty: selfParam.ty ?? selfParam.tyResolved, isRef: isRefNode(selfParam), isParam: true, blockId: 0 });
    }
    for (const p of f.params) {
      if (p.name === 'self') continue;
      this.locals.set(p.name, { ty: p.ty ?? p.tyResolved, isRef: isRefNode(p), isParam: true, blockId: 0 });
    }
    this.state = { moved: new Map(), movedReason: new Map(), borrows: [], refs: new Map(), tuples: new Map(), targets:new Map(), dangling: new Map(), placeRefs: new Map(), danglingPlaces: new Map(), containerRefs: new Map() };
    // Bindings that name the referent of a reference parameter: the parameters themselves, and any
    // local that copied one. A method that writes through one of these stores into the caller.
    this.referentAliases = new Set();
    // Bindings that hold a borrow of THIS frame: a container built here that a borrow was pushed
    // into. It is legal while the frame lives and illegal the moment it is returned, because the
    // caller would hold a reference to a parameter that dies with the call.
    this.frameHolding = new Set();
    // WHICH BLOCK DECLARED EACH BINDING, so a store can ask whether the container outlives the place
    // it is given. Block 0 is the function body: parameters and globals are declared there. A block
    // gets a fresh id in block() and remembers its parent, so "is A inside B" is a walk up the chain.
    this.blockSeq = 0;
    this.blockParent = new Map();
    this.curBlock = 0;
    this.refValues = new WeakMap();
    // A block expression whose value is a reference to a value the block declared: `{ let b = ...; &b }`.
    this.danglingValues = new WeakMap();
    // The names each binding's closure captures. A capture is a borrow that lives as long as the
    // closure does, not as long as the statement that made it: `{ let b = ...; f = || b.len(); }`
    // hands the closure out of the block with `b` still inside it.
    this.closureBorrows = new Map();
    this.tupleValues = new WeakMap();
    this.targetValues = new WeakMap();
    this.block(f.body);
    if (f.body.tail) this.returnBorrow(f.body.tail);
  }

  retOf(f, selfType) {
    if (!f.ret) return null;
    // The checker stored resolved types on the signature, not on the node, so a
    // reference return type is recognised from its syntax.
    if (f.ret.type === 'RefType') return { k: 'ref' };
    if (f.ret.type === 'TupleType') return { k: 'tuple' };
    if (f.ret.type === 'ArrayType') return { k: 'array' };
    if (f.ret.type === 'NamedType') return { k: 'named' };
    if (f.ret.type === 'OptionalType') return { k: 'opt' };
    return null;
  }

  // ---- state helpers ----
  static overlaps(a, b) {
    return a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);
  }

  liveBorrows(place, mut) {
    return this.state.borrows.filter((b) => Ownership.overlaps(b.place, place) && (mut || b.mut));
  }

  // Is some ancestor of this place gone? `b.items` moved makes `b` partly dead, but
  // reading `b.n` is still fine, so only prefixes count here.
  // The names a closure value captures, when the value is a closure at all.
  closureCaptures(value) {
    let v = value;
    while (v && v.type === 'Paren') v = v.expr;
    if (!v || v.type !== 'Closure') return null;
    const names = (v.captures ?? []).map((c) => c.name);
    return names.length ? names : null;
  }

  rememberClosure(binding, value) {
    const names = this.closureCaptures(value);
    if (!binding || !names) return;
    this.closureBorrows.set(binding, new Set([...(this.closureBorrows.get(binding) ?? []), ...names]));
  }

  // Was this name declared by the block that is running now, rather than by an enclosing one?
  declaredInThisBlock(name) {
    const start = this.blockStarts?.[this.blockStarts.length - 1];
    const now = this.locals.get(name);
    return !!(now && start && start.get(name) !== now);
  }

  // A reference that arrives as a call's result can borrow a value this block declared: the call
  // returns one of its arguments, and the pass cannot follow origins through a call. The argument
  // is right there, so the borrow is visible even when the result is not.
  callBorrowsBlockLocal(value) {
    if (!value || value.type !== 'Call') return null;
    for (const arg of value.args ?? []) {
      if (!arg || arg.type !== 'Borrow') continue;
      const root = arg.operand?.type === 'Path' && arg.operand.segments.length === 1 ? arg.operand.segments[0] : null;
      if (root && this.declaredInThisBlock(root)) return root;
    }
    return null;
  }

  // The binding a receiver names when the receiver is a place reached through a reference
  // parameter: the parameter itself, a field or element of it, `*p`, or a local that copied it.
  paramReached(e) {
    let root = e;
    for (;;) {
      if (!root) return null;
      if (root.type === 'Paren') { root = root.expr; continue; }
      if (root.type === 'Field' || root.type === 'Index') { root = root.object; continue; }
      if (root.type === 'Unary' && root.op === '*') { root = root.operand; continue; }
      break;
    }
    if (root.type !== 'Path' || root.segments.length !== 1) return null;
    const binding = this.locals.get(root.segments[0]);
    if (!binding) return null;
    if (binding.isParam && binding.isRef) return root.segments[0];
    return this.referentAliases.has(binding) ? root.segments[0] : null;
  }

  // The binding object a place names, for a receiver this frame owns: `v` in `v.push(...)`, and the
  // same binding through a field or an element. Null when the place is not a plain local.
  paramRoot(e) {
    let root = e;
    for (;;) {
      if (!root) return null;
      if (root.type === 'Paren') { root = root.expr; continue; }
      if (root.type === 'Field' || root.type === 'Index') { root = root.object; continue; }
      if (root.type === 'Unary' && root.op === '*') { root = root.operand; continue; }
      break;
    }
    if (root.type !== 'Path' || root.segments.length !== 1) return null;
    const binding = this.locals.get(root.segments[0]);
    if (!binding || binding.isParam || binding.isGlobal) return null;
    return binding;
  }

  // Whether the block that declared `inner` is a STRICT descendant of the block that declared
  // `outer` - that is, whether the inner binding's block ends first. Block 0 is the function body and
  // has no parent, so the walk stops there.
  blockEndsInside(inner, outer) {
    if (inner == null || outer == null || inner === outer) return false;
    let cur = this.blockParent.get(inner);
    for (let i = 0; i < 256 && cur != null; i++) {
      if (cur === outer) return true;
      cur = this.blockParent.get(cur);
    }
    return false;
  }

  // The origin of a reference argument that borrows this frame - a local, a by-value parameter or a
  // temporary - or null when the argument is not a reference or points outside the frame.
  frameBorrow(arg) {
    const isRefArg = arg.type === 'Borrow' || arg.ty?.k === 'ref'
      || (arg.type === 'Path' && arg.segments.length === 1 && this.locals.get(arg.segments[0])?.isRef);
    if (!isRefArg) return null;
    // The argument has not been visited yet, so a borrow literal has no recorded origins here.
    const origins = arg.type === 'Borrow' ? this.borrowOrigins(arg.operand, arg) : this.argOrigins(arg);
    for (const origin of origins) {
      if (origin.temporary) return origin;
      const binding = origin.place ? this.locals.get(origin.place.split('.')[0]) : null;
      if (binding && !binding.isGlobal) return origin;
    }
    return null;
  }

  // The binding a place names, when that binding holds a reference that is dangling.
  danglingBinding(place) {
    const binding = this.locals.get(place.split('.')[0]);
    return binding && this.state.dangling.has(binding) ? binding : null;
  }

  // The place a dangling reference borrows, for this place or a field of it.
  danglingAncestor(place) {
    const binding = this.danglingBinding(place);
    if (binding) return this.state.dangling.get(binding);
    return this.deadPlace(place);
  }

  // A reference stored in a field and left pointing at a value that died. The record names the
  // place, so a read of that place (or something inside it) is refused and a read of a sibling
  // field is not; reading the whole value is refused too, because copying it copies the dead
  // reference out where nothing can see it any more.
  deadPlace(place) {
    for (const [dead, where] of this.state.danglingPlaces) {
      if (place === dead || place.startsWith(`${dead}.`)) return { ...where, via: dead };
    }
    for (const [dead, where] of this.state.danglingPlaces) {
      if (dead.startsWith(`${place}.`)) return { ...where, via: dead };
    }
    return null;
  }

  ancestorMoved(place) {
    for (const k of this.state.moved.keys()) if (place.startsWith(`${k}.`)) return true;
    return false;
  }

  readPlace(place, n, ty) {
    const dead = this.danglingAncestor(place);
    // A container marked dead by a store in THIS block is not dead yet: the block has not ended. The
    // loop body is walked twice, so without this the second walk reads the store's own block.
    if (dead && dead.blockNode && dead.blockNode === this.curBlockNode) {
      // the block has not ended here; fall through to the ordinary checks
    } else if (dead) {
      const owner = dead.place.split('.')[0];
      return this.report('E0707', dead.capture
        ? `'${place}' captures '${dead.place}', which died at the end of its block: a closure cannot outlive what it captures. Call it inside the block, or declare '${owner}' outside it`
        : dead.via && dead.via !== place
        ? `'${place}' holds '${dead.via}', which borrows '${dead.place}', and that died at the end of its block: copying this value copies the dead reference out. Read '${dead.via}' inside the block, or declare '${owner}' outside it`
        : `'${place}' borrows '${dead.place}', which died at the end of its block: a reference cannot outlive the value it borrows. Read it inside the block, or declare '${owner}' outside it`, n);
    }
    if (this.state.moved.has(place) || this.partiallyMoved(place) || this.ancestorMoved(place)) {
      return this.report('E0700', `'${place}' was moved and cannot be used here`, n);
    }
    const b = this.liveBorrows(place, false);
    if (b.length) this.report('E0702', `cannot read '${place}' while it is borrowed mutably`, n);
  }

  partiallyMoved(place) {
    for (const k of this.state.moved.keys()) if (k.startsWith(`${place}.`)) return true;
    return false;
  }

  writePlace(place, n) {
    const b = this.state.borrows.filter((x) => Ownership.overlaps(x.place, place));
    if (b.length) this.report('E0705', `cannot assign to '${place}' while it is borrowed`, n);
    // Rebinding the reference is how it comes back; writing through it is a use of a dead value.
    const ref = this.danglingBinding(place);
    if (ref && ref === this.locals.get(place)) this.state.dangling.delete(ref);
    else if (ref) {
      const dead = this.danglingAncestor(place);
      if (dead) this.report('E0707', dead.capture
        ? `'${place}' captures '${dead.place}', which died at the end of its block: a closure cannot outlive what it captures`
        : `'${place}' borrows '${dead.place}', which died at the end of its block: a reference cannot outlive the value it borrows`, n);
    }
    // Assigning a moved place brings it back to life.
    for (const k of [...this.state.moved.keys()]) {
      if (k === place || k.startsWith(`${place}.`)) this.state.moved.delete(k);
    }
  }

  movePlace(place, n) {
    if(this.locals.get(place.split('.')[0])?.isGlobal)return this.report('E0704','cannot move a non-Copy module var out; borrow it instead',n);
    const binding=this.locals.get(place.split('.')[0]);
    if(this.containsConcurrencyHandle(binding?.ty)&&this.loopBindings?.some(s=>s.has(binding)))return this.report('E0701','cannot consume an outer concurrency handle in a repeating loop; create or receive it inside the loop',n);
    if (this.state.moved.has(place)) {
      // NAME THE REASON, not only the rule. A reader who wrote `join(h); join(h);` needs to know
      // which of the two lines is the error and why, and the move that consumed the handle is the
      // answer: the first join takes the handle, so the second one is the one that cannot be written.
      const why = this.state.movedReason.get(place);
      const at = this.state.moved.get(place);
      const where = why && at?.line ? ` (consumed by ${why} on line ${at.line})` : '';
      return this.report('E0701', `'${place}' was already moved${where}`, n);
    }
    if (this.ancestorMoved(place)) return this.report('E0700', `'${place}' was moved and cannot be used here`, n);
    if (this.partiallyMoved(place)) return this.report('E0701', `'${place}' was already partially moved`, n);
    const b = this.state.borrows.filter((x) => Ownership.overlaps(x.place, place));
    if (b.length) return this.report('E0704', `cannot move '${place}' while it is borrowed`, n);
    this.state.moved.set(place, n);
    if (this.moveReason) this.state.movedReason.set(place, this.moveReason);
  }

  borrowPlace(place, mut, n) {
    if (this.state.moved.has(place) || this.partiallyMoved(place) || this.ancestorMoved(place)) {
      return this.report('E0700', `'${place}' was moved and cannot be borrowed`, n);
    }
    const live = this.state.borrows.filter((b) => Ownership.overlaps(b.place, place));
    if (live.length && (mut || live.some((b) => b.mut))) {
      const what = mut ? 'mutably' : 'again';
      const how = live[0].mut ? 'mutably' : 'shared';
      return this.report('E0702', `cannot borrow '${place}' ${what} while it is already borrowed ${how}`, n);
    }
    this.state.borrows.push({ place, mut, owner: null });
  }

  endStatement(index) {
    this.state.borrows = this.state.borrows.filter((b) => b.owner !== null && (this.lastUse.get(b.owner) ?? Infinity) > index);
  }

  // ---- places ----
  // The dotted path of a place rooted at a local, or null when it is not one.
  placeOf(e) {
    switch (e.type) {
      case 'Paren': return this.placeOf(e.expr);
      case 'OptRecv': return this.placeOf(e.origin);
      case 'Path': return e.segments.length === 1 && this.locals.has(e.segments[0]) ? { path: e.segments[0], ty: this.locals.get(e.segments[0]).ty } : null;
      case 'Field': {
        const base = this.placeOf(e.object);
        if (!base) return null;
        return { path: `${base.path}.${e.name}`, ty: e.ty };
      }
      case 'Index': {
        // An element place: `v[i]` borrows or writes overlap the whole
        // container `v`, like a Vec index borrow in Rust. A reallocation
        // (push/insert) while an element reference is live is a use-after-free.
        const base = this.placeOf(e.object);
        if (!base) return null;
        return { path: `${base.path}.[]`, ty: e.ty };
      }
      case 'Unary':
        if (e.op === '*') {
          // Through a reference: the place is only nameable when the reference is a local.
          const inner = e.operand;
          if (inner.type === 'Path' && inner.segments.length === 1 && this.locals.has(inner.segments[0])) {
            return { path: `*${inner.segments[0]}`, ty: e.ty, through: inner.segments[0] };
          }
        }
        return null;
      default: return null;
    }
  }

  // ---- blocks and statements ----
  block(b) {
    const savedBlock = this.curBlock;
    const savedBlockNode = this.curBlockNode;
    const blockId = ++this.blockSeq;
    this.blockParent.set(blockId, savedBlock);
    this.curBlock = blockId;
    this.curBlockNode = b;
    const savedLocals = this.locals;
    const outerMoved = new Map(this.state.moved);
    (this.blockStarts ??= []).push(savedLocals);
    this.locals = new Map(savedLocals);
    const savedLast = this.lastUse;
    this.lastUse = this.lastUses(b);
    b.stmts.forEach((s, i) => {
      this.stmt(s);
      this.endStatement(i);
    });
    if (b.tail) { this.expr(b.tail, true); this.refValues.set(b, this.origins(b.tail)); this.tupleValues.set(b, this.tupleParts(b.tail)); this.targetValues.set(b, this.targets(b.tail)); }
    // A move of a place this block DECLARED dies with the block, and a binding the block shadowed
    // gets its own moved state back: without both halves the inner binding's move poisoned the outer
    // one and the outer field's move on the next pass went through unnoticed.
    for (const [name, binding] of this.locals) {
      if (savedLocals.get(name) === binding) continue;
      for (const k of [...this.state.moved.keys()]) {
        if (rootName(k) !== name) continue;
        this.state.moved.delete(k);
        if (outerMoved.has(k)) this.state.moved.set(k, outerMoved.get(k));
      }
    }
    // A borrow owned by a binding this block declared dies with the block: nothing outside can
    // name that binding, so nothing outside can read through the borrow. Keeping it was a false
    // positive - `{ let r = &x; } x = 2;` refused the write - because a binding the block never
    // uses again has no last use, and its borrow then looked live to the end of the enclosing block.
    // The exception is a borrow the block's own value carries out (`let y = { let r = &x; r };`): it
    // is handed to whatever binds that value, which owns it from there. The comparison is by
    // binding, not by name, so a shadowing declaration ends its own borrow and leaves the outer
    // binding's alone.
    const escaping = b.tail ? [...this.origins(b.tail), ...deepOrigins(this.tupleParts(b.tail))] : [];
    this.state.borrows = this.state.borrows.filter((x) => {
      if (x.owner === null || savedLocals.get(x.owner) === x.ownerBinding) return true;
      if (escaping.some((o) => Ownership.overlaps(x.place, o.place))) { x.owner = null; x.ownerBinding = undefined; return true; }
      return false;
    });
    // A reference stored in a binding declared outside this block, pointing at a value declared
    // inside it, names a dead value the moment the block ends. The interpreter and the js backend
    // keep the memory, so the read looks fine there; the compiled backends free the value with the
    // block, so the same read is a use-after-free. The rule is the one E0703 already states for
    // `return`: a reference cannot outlive the value it borrows.
    const declaredHere = new Set();
    for (const [name, binding] of this.locals) if (savedLocals.get(name) !== binding) declaredHere.add(binding);
    const deadHere = (origins) => {
      for (const o of origins ?? []) {
        if (o.temporary) continue;
        const owner = this.locals.get(o.place.split('.')[0]);
        if (owner && declaredHere.has(owner)) return o.place;
      }
      return null;
    };
    for (const [refBinding, origins] of this.state.refs) {
      if (!origins || origins.size === 0 || declaredHere.has(refBinding)) continue;
      const dead = deadHere(origins);
      if (dead) this.state.dangling.set(refBinding, { place: dead, capture: false });
    }
    // A reference stored in a field is recorded per place, so the rule reaches `s.r = &x` and
    // `let s = S { r: &x }` without refusing a read through a sibling field that holds a live one.
    for (const [place, origins] of this.state.placeRefs) {
      if (!origins || origins.size === 0) continue;
      const root = this.locals.get(place.split('.')[0]);
      if (root && declaredHere.has(root)) continue;
      const dead = deadHere(origins);
      if (dead) this.state.danglingPlaces.set(place, { place: dead, capture: false });
    }
    // A CONTAINER STORE IS THE SAME RULE AS THE REFERENCE BINDING ABOVE, which is why it is here rather
    // than at the store: a container declared outside this block that was given a borrow of a place
    // declared inside it holds a dead reference the moment the block ends. The store site recorded the
    // pair; the refusal happens when the container is read, which is where the dead value is used.
    for (const [holder, rec] of (this.state.containerRefs ?? new Map())) {
      if (!rec || !rec.originBinding) continue;
      if (declaredHere.has(holder) || !declaredHere.has(rec.originBinding)) continue;
      // blockNode is the source block the store was in. A read in THAT block is not after it - and the
      // distinction is load-bearing rather than cosmetic: loopBody walks a loop body twice, so the
      // record from the first walk is visible while the second walk reads the same source lines.
      this.state.dangling.set(holder, { place: rec.place, capture: false, blockNode: b });
    }
    // A closure that captured a value this block declared and was handed to a binding outside it
    // carries that borrow out with it: calling it after the block reads a dead value.
    for (const [holder, names] of this.closureBorrows) {
      if (declaredHere.has(holder)) continue;
      for (const name of names) {
        const owner = this.locals.get(name);
        if (owner && declaredHere.has(owner)) { this.state.dangling.set(holder, { place: name, capture: true }); break; }
      }
    }
    // The block's own value can carry the reference out: `let r = { let b = ...; &b };` is the same
    // hole with the binding made one step later.
    if (b.tail) {
      const dead = deadHere(this.origins(b.tail));
      if (dead) this.danglingValues.set(b, dead);
    }
    this.lastUse = savedLast;
    this.locals = savedLocals;
    this.curBlock = savedBlock;
    this.curBlockNode = savedBlockNode;
    this.blockStarts.pop();
  }

  // Index of the last statement in this block that mentions each name.
  lastUses(b) {
    const at = new Map();
    const note = (name, i) => at.set(name, Math.max(at.get(name) ?? -1, i));
    const walk = (n, i) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) return n.forEach((x) => walk(x, i));
      if (n.type === 'Path' && n.segments.length === 1) note(n.segments[0], i);
      for (const [k, v] of Object.entries(n)) {
        if (k === 'ty' || k === 'resolved' || k === 'resolvedSegs' || k === 'captures') continue;
        // `k = value` stores into k; only reads keep k's stored borrows alive.
        if (k === 'target' && n.type === 'Assign' && n.op === '=' && n.target?.type === 'Path') continue;
        if (v && typeof v === 'object') walk(v, i);
      }
    };
    b.stmts.forEach((s, i) => walk(s, i));
    return at;
  }

  withChild(fn) {
    const saved = this.state;
    this.state = { moved: new Map(saved.moved), movedReason: new Map(saved.movedReason ?? []), borrows: [...saved.borrows], refs: new Map(saved.refs), tuples: new Map(saved.tuples), targets:new Map(saved.targets), dangling: new Map(saved.dangling), placeRefs: new Map(saved.placeRefs), danglingPlaces: new Map(saved.danglingPlaces), containerRefs: new Map(saved.containerRefs) };
    try { return fn(this.state); } finally {
      const mine = this.state;
      this.state = saved;
      this.mergeChild(mine, saved);
    }
  }

  mergeChild(mine, saved) {
    for (const [binding, targets] of mine.targets) {
      saved.targets.set(binding, new Set([...(saved.targets.get(binding) ?? []), ...targets]));
    }
    for (const [binding, origins] of mine.refs) {
      saved.refs.set(binding, new Set([...(saved.refs.get(binding) ?? []), ...origins]));
    }
    for (const [binding, parts] of mine.tuples) {
      saved.tuples.set(binding, this.mergeParts(saved.tuples.get(binding), parts));
    }
    // A reference left pointing into a block that ended on any path is dangling after the join.
    for (const [binding, place] of mine.dangling) if (!saved.dangling.has(binding)) saved.dangling.set(binding, place);
    for (const [holder, rec] of (mine.containerRefs ?? new Map())) if (!saved.containerRefs.has(holder)) saved.containerRefs.set(holder, rec);
    // The same for a reference stored in a field. The join unions the places: a store on one path
    // and a different store on the other leaves the field possibly pointing at either, and one
    // side alone is enough to make a read after the branch unsafe.
    for (const [place, origins] of mine.placeRefs) {
      saved.placeRefs.set(place, new Set([...(saved.placeRefs.get(place) ?? []), ...origins]));
    }
    for (const [place, dead] of mine.danglingPlaces) if (!saved.danglingPlaces.has(place)) saved.danglingPlaces.set(place, dead);
    // Anything moved or borrowed on one path stays moved or borrowed after the join.
    // A path that ends in `return` never reaches the join, so what it moved or borrowed
    // does not follow into the code after the branch.
    if (mine.diverged) return;
    for (const [k, v] of mine.moved) if (!saved.moved.has(k)) saved.moved.set(k, v);
    for (const b of mine.borrows) if (!saved.borrows.includes(b)) saved.borrows.push(b);
  }

  // Sibling branches (if/else, match arms) each start from the SAME pre-branch state;
  // only after all of them ran does the union of their effects join the parent. A move
  // in one branch must not be visible in its sibling: `if c { eat(v); } else { eat(v); }`
  // is fine, and only using v after the join is a move error.
  withBranches(fns) {
    const base = this.state;
    const states = [];
    const results = [];
    for (const fn of fns) {
      this.state = { moved: new Map(base.moved), movedReason: new Map(base.movedReason ?? []), borrows: [...base.borrows], refs: new Map(base.refs), tuples: new Map(base.tuples), targets: new Map(base.targets), dangling: new Map(base.dangling), placeRefs: new Map(base.placeRefs), danglingPlaces: new Map(base.danglingPlaces), containerRefs: new Map(base.containerRefs) };
      results.push(fn(this.state));
      states.push(this.state);
    }
    this.state = base;
    for (const mine of states) this.mergeChild(mine, base);
    return results;
  }

  inLoop(fn){
    (this.loopBindings??=[]).push(new Set(this.locals.values()));
    // Moves and borrows on a path that leaves through `break` or `continue` still
    // reach the loop exit, so they are merged after the body, not dropped with the
    // diverged branch.
    (this.loopBreaks??=[]).push([]);
    try{return fn();}finally{this.loopBreaks.pop();this.loopBindings.pop();}
  }

  // A loop body is analysed twice: the second pass starts from the state the first
  // iteration left behind, so moving an outer variable in the body is caught as
  // already-moved on the next iteration.
  loopBody(fn) {
    // The bindings that exist at the loop's entry: a borrow owned by one of these can outlive the
    // body (the loop may run again and the binding is still nameable), and one owned by a binding
    // the body declared cannot.
    const entry = new Map(this.locals);
    this.inLoop(() => {
      const breaks = this.loopBreaks[this.loopBreaks.length - 1];
      this.withChild(fn);
      this.withChild(fn);
      for (const snap of breaks) {
        for (const [k, v] of snap.moved) if (!this.state.moved.has(k)) this.state.moved.set(k, v);
        for (const b of snap.borrows) {
          // `while c { let r = &x; if d { break; } }` does not leave x borrowed after the loop:
          // the borrow left the body through break, but the binding that owns it did not.
          if (b.owner !== null && entry.get(b.owner) !== b.ownerBinding) continue;
          if (!this.state.borrows.includes(b)) this.state.borrows.push(b);
        }
      }
    });
  }

  stmt(s) {
    switch (s.type) {
      case 'Let': {
        if (s.init) this.expr(s.init, true);
        const t = s.init?.ty ?? null;
        if (s.pattern) {
          for (const [i, pat] of (s.pattern.elems ?? []).entries()) {
            if (pat.type !== 'BindingPattern') continue;
            const et = t && t.k === 'tuple' ? t.elems[i] : null;
            const binding = { ty: et, isRef: et?.k === 'ref', isParam: false, blockId: this.curBlock };
            this.locals.set(pat.name, binding);
            const part = this.tupleParts(s.init)?.[i];
            if (carriesRef(et)) this.state.refs.set(binding, part?.origins ?? new Set());
            if (carriesTuple(et)) this.state.tuples.set(binding, part?.parts);
            this.state.moved.delete(pat.name);
          }
          break;
        }
        const binding = { ty: t, isRef: t?.k === 'ref', isParam: false, blockId: this.curBlock };
        this.locals.set(s.name, binding);
        // `let w = out` on a reference parameter names the same referent, so a value stored through
        // `w` outlives the call exactly as one stored through `out` does. Remember the alias; the
        // receiver check in call() asks for it.
        if (s.init?.type === 'Path' && s.init.segments.length === 1) {
          const src = this.locals.get(s.init.segments[0]);
          if (src && (src.isParam && src.isRef || this.referentAliases.has(src))) this.referentAliases.add(binding);
        }
        // A declaration starts clean. The moved state of a binding this one HIDES is not its own, and
        // keeping it refused a legal program: `let outer = make(); { let outer = make(); eat(outer.x) }`
        // reported "outer.x was already moved" on the inner binding, because both bindings share one
        // key. The outer binding's own state is restored when the block ends (see block()).
        for (const k of [...this.state.moved.keys()]) {
          if (rootName(k) === s.name) this.state.moved.delete(k);
        }
        // `let r = &x` keeps x borrowed until r's last use. Marked after the binding exists, so the
        // borrow records the binding itself: a shadowing declaration is then a different owner, and
        // the end of the block can tell which borrows die with it.
        if (s.init?.type === 'Borrow') this.markBorrowOwner(s.init, s.name);
        if (binding.isRef) this.state.targets.set(binding, this.targets(s.init));
        if (carriesRef(t)) this.state.refs.set(binding, this.origins(s.init));
        if (carriesRef(t) && this.danglingValues.has(s.init)) this.state.dangling.set(binding, { place: this.danglingValues.get(s.init), capture: false });
        this.rememberClosure(binding, s.init);
        const borrowedHere = carriesRef(t) ? this.callBorrowsBlockLocal(s.init) : null;
        if (borrowedHere) this.state.refs.set(binding, new Set([...(this.state.refs.get(binding) ?? []), { place: borrowedHere, node: s.init }]));
        if (carriesTuple(t)) this.state.tuples.set(binding, this.tupleParts(s.init));
        if (this.holdsRef(t)) this.recordPlaceRefs(s.name, s.init, t);
        // A reference copied into a new binding still borrows what it borrowed: `let b = &w; let r = b;`
        // leaves the borrow of w live until r's last use, exactly as `let r = &w;` does, and a block in
        // the way (`let r = { b };`) is the same copy with two braces around it. Without this the copy
        // drops the origin and a `&mut w` goes through while r still reads the place.
        const copySrc = s.init?.type === 'Path' ? s.init
          : (s.init?.type === 'Block' && s.init.tail?.type === 'Path' ? s.init.tail : null);
        if (copySrc && (copySrc.segments ?? []).length === 1) {
          const src = this.locals.get(copySrc.segments[0]);
          const inner = src && src.isRef ? this.state.refs.get(src) : null;
          if (inner) this.state.refs.set(binding, new Set([...(this.state.refs.get(binding) ?? []), ...inner]));
        }
        // A read that carries a reference into a new binding keeps the borrow alive until the new
        // binding's last use, the same way a copied reference does. `let r = o?.r` on an optional
        // holding a struct with a reference field was the hole: the read carried the origin (see the
        // OptionalField case) but nothing owned the borrow, so `&mut w` went through while `r` still
        // pointed into w. Borrows the initialiser creates itself (`&w`, a call's result) are owned by
        // ownBorrows below and are not pushed twice here.
        const createsOwnBorrow = ['Borrow', 'Call', 'Try', 'Await'].includes(s.init?.type);
        if (carriesRef(t) && !createsOwnBorrow) {
          for (const o of this.state.refs.get(binding) ?? []) {
            if (o.place) this.state.borrows.push({ place: o.place, mut: false, owner: s.name, ownerBinding: binding });
          }
        }
        this.ownBorrows(s.name, this.storedOrigins(binding));
        this.state.moved.delete(s.name);
        break;
      }
      case 'Return': {
        if (s.value) {
          this.expr(s.value, true);
          this.returnBorrow(s.value);
          // A container this frame built that holds a borrow of the frame cannot leave it: the caller
          // would hold a reference to a parameter that dies with the call. Reading it in the same
          // frame stays legal, which is why the refusal is here and not at the store.
          this.returnFrameContainer(s.value);
          this.returnRefThroughCall(s.value);
        }
        this.state.borrows = [];
        this.state.diverged = true;
        break;
      }
      case 'ExprStmt': this.expr(s.expr, true); break;
      case 'Break': case 'Continue': {
        // The path leaves the body here: it must not join the statements after a
        // branch (`if c { take(v); break; } use(v);` is fine), but what it moved or
        // borrowed still reaches the loop exit, so it is kept for the loop's merge.
        const breaks = this.loopBreaks?.[this.loopBreaks.length - 1];
        if (breaks) breaks.push({ moved: new Map(this.state.moved), movedReason: new Map(this.state.movedReason), borrows: [...this.state.borrows] });
        this.state.diverged = true;
        break;
      }
      case 'While':
        this.expr(s.cond, false);
        this.loopBody(() => this.block(s.body));
        break;
      case 'Loop': this.loopBody(() => this.block(s.body)); break;
      case 'For': {
        this.expr(s.iter, false);
        this.loopBody(() => {
          this.locals.set(s.name, { ty: this.elemTypeOf(s.iter.ty), isParam: false });
          // The loop variable is bound fresh every iteration, so a move of it in one
          // iteration must not carry into the next.
          this.state.moved.delete(s.name);
          this.block(s.body);
        });
        break;
      }
      case 'Assert': case 'Verify':
        this.expr(s.cond, false);
        if (s.message) this.expr(s.message, false);
        break;
    }
    // A kind with no case here is not a no-op: everything inside it goes unchecked, and
    // the next node kind added to the parser would join it in silence. Fail loudly instead.
    if (!OWNERSHIP_STMT_KINDS.has(s.type)) {
      const at = s.file ?? this.file;
      const name = typeof at === 'string' ? at : at?.path ?? at?.name ?? '<unknown file>';
      throw new Error(`the ownership pass does not handle a '${s.type}' statement at ${name}:${s.line ?? 0}:${s.col ?? 0}; add a case for it, because anything inside it is skipped`);
    }
  }

  elemTypeOf(t) {
    if (!t) return null;
    if (t.k === 'array') return t.elem;
    if (t.k === 'range') return t.elem;
    if (t.k === 'ref') return this.elemTypeOf(t.inner);
    return null;
  }

  // A `let r = &x;` keeps x borrowed until r is last used.
  markBorrowOwner(e, name) {
    const b = this.state.borrows[this.state.borrows.length - 1];
    if (b && b.owner === null) { b.owner = name; b.ownerBinding = this.locals.get(name); }
  }

  // The origins a reference argument lends to a call's result: a reference local carries
  // its recorded origins, anything else carries whatever the expression produced.
  argOrigins(a) {
    if (a.type === 'Path' && a.segments.length === 1) {
      const binding = this.locals.get(a.segments[0]);
      if (binding?.isRef) return this.state.refs.get(binding) ?? new Set();
    }
    return this.origins(a);
  }

  // Every origin place a binding's stored value borrows, directly or through tuple parts.
  storedOrigins(binding) {
    const all = (parts) => (parts ?? []).flatMap((part) => [...part.origins, ...all(part.parts)]);
    return [...(this.state.refs.get(binding) ?? []), ...all(this.state.tuples.get(binding))];
  }

  // Whether a stored value can hold a reference anywhere inside it. `carriesRef` answers for a
  // reference itself; a struct or tuple of references carries one without being one.
  structFields(ty) {
    const t = unopt(ty);
    if (!t || (t.k !== 'named' && t.k !== 'struct')) return null;
    return this.env.structs.get(t.name)?.fields ?? null;
  }

  holdsRef(ty, depth = 0) {
    const t = unopt(ty);
    if (!t || depth > 8) return false;
    if (t.k === 'ref') return true;
    const fields = this.structFields(t);
    if (fields) return [...fields.values()].some((f) => this.holdsRef(f, depth + 1));
    if (t.k === 'tuple') return (t.elems ?? []).some((e) => this.holdsRef(e, depth + 1));
    if (t.k === 'array') return this.holdsRef(t.elem, depth + 1);
    if (t.k === 'opt') return this.holdsRef(t.inner, depth + 1);
    return false;
  }

  // Record where each reference inside a stored value points, per place, so the block-exit sweep
  // can tell which ones will outlive the value they borrow. `s.r = &x` records `s.r`; a whole-value
  // store records one entry per field that holds a reference. A top-level reference binding is
  // already recorded in state.refs by name, so it is not recorded here twice.
  recordPlaceRefs(root, value, ty) {
    const t = unopt(ty);
    if (!t) return;
    if (t.k === 'ref') {
      if (!root.includes('.')) return;
      this.state.placeRefs.set(root, this.origins(value));
      return;
    }
    const fields = this.structFields(t);
    if (!fields) return;
    const lit = value && value.type === 'StructLit' ? value : null;
    for (const [name, ft] of fields) {
      if (!this.holdsRef(ft)) continue;
      const fv = lit?.fields.find((f) => f.name === name)?.value ?? null;
      if (this.structFields(ft)) this.recordPlaceRefs(`${root}.${name}`, fv, ft);
      else this.state.placeRefs.set(`${root}.${name}`, fv ? this.origins(fv) : this.origins(value));
    }
  }

  // A binding that stores a borrow keeps the borrowed place alive until the binding's
  // last use - not only `let r = &x`, but any value that carries a borrow: a reference
  // a call returned, or a tuple with a reference inside.
  ownBorrows(name, origins) {
    const places = [...origins].map((o) => o.place);
    for (const b of this.state.borrows) {
      if (b.owner === null && places.some((p) => Ownership.overlaps(b.place, p))) {
        b.owner = name;
        b.ownerBinding = this.locals.get(name);
      }
    }
  }

  // Origins are snapshots keyed by the lexical binding, not names or initializer ASTs.
  // A later assignment or a shadowing declaration cannot rewrite an earlier alias.
  origins(e) { return e ? this.refValues.get(e) ?? new Set() : new Set(); }

  targets(e) {
    if (!e) return new Set();
    if (e.type === 'Path' && e.segments.length === 1) return this.state.targets.get(this.locals.get(e.segments[0])) ?? new Set();
    if (e.type === 'Borrow' && e.operand.type === 'Path' && e.operand.segments.length === 1) {
      const binding=this.locals.get(e.operand.segments[0]);
      return binding?.isRef ? this.state.targets.get(binding) ?? new Set() : new Set(binding?[binding]:[]);
    }
    if (e.type === 'Paren' || e.type === 'Cast') return this.targets(e.expr);
    return this.targetValues.get(e) ?? new Set();
  }

  tupleParts(e) {
    if (!e) return undefined;
    if (e.type === 'Path' && e.segments.length === 1) {
      const binding=this.locals.get(e.segments[0]);
      const targets=this.state.targets.get(binding);
      if (targets?.size) return [...targets].reduce((parts,target)=>this.mergeParts(parts,this.state.tuples.get(target)),undefined);
      return this.state.tuples.get(binding);
    }
    if (e.type === 'Paren') return this.tupleParts(e.expr);
    if (e.type === 'Borrow') return this.tupleParts(e.operand);
    if (e.type === 'Unary' && e.op === '*') return this.tupleParts(e.operand);
    if (e.type === 'Field' || e.type === 'OptionalField') return this.tupleParts(e.object)?.[this.fieldIndex(e)]?.parts;
    if (e.type === 'Index') return this.indexPart(e)?.parts;
    return this.tupleValues.get(e);
  }

  fieldIndex(e) {
    let t = unopt(e.object.ty);
    if (t?.k === 'ref') t = unopt(t.inner);
    if (t?.k === 'named') return [...(this.env.structs.get(t.name)?.fields.keys() ?? [])].indexOf(e.name);
    return Number(e.name);
  }

  enumPayload(t, name) {
    t = unopt(t);
    const variants = this.env.enums.get(t?.name)?.variants;
    if (!variants) return null;
    let offset = 0;
    for (const [variant, fields] of variants) {
      if (variant === name) return {offset, fields, size:[...variants.values()].reduce((n, fs) => n + fs.length, 0)};
      offset += fields.length;
    }
    return null;
  }

  bindPattern(p, t, value) {
    if (p.type === 'BindingPattern') {
      const binding = {ty:t, isRef:t?.k === 'ref', isParam:false, patternOrigin:true};
      this.locals.set(p.name, binding);
      this.state.moved.delete(p.name);
      this.state.refs.set(binding, value?.origins ?? new Set());
      this.state.tuples.set(binding, value?.parts);
    } else if (p.type === 'OptionalPattern') {
      this.bindPattern(p.elems[0], t?.inner, value);
    } else if (p.type === 'VariantPattern') {
      const payload = this.enumPayload(t, p.path.at(-1));
      p.elems.forEach((sp, i) => this.bindPattern(sp, payload?.fields[i], value?.parts?.[(payload?.offset ?? 0) + i]));
    } else if (p.type === 'TuplePattern') {
      p.elems.forEach((sp, i) => this.bindPattern(sp, t?.elems?.[i], value?.parts?.[i]));
    } else if (p.type === 'OrPattern') {
      // Checker requires the same bindings in each alternative. Join their origins.
      for (const alt of p.alts) {
        const saved = new Map(this.locals);
        this.bindPattern(alt, t, value);
        for (const [name, binding] of this.locals) {
          const prior = saved.get(name);
          if (prior && prior !== binding) {
            this.state.refs.set(binding, new Set([...(this.state.refs.get(prior) ?? []), ...(this.state.refs.get(binding) ?? [])]));
            this.state.tuples.set(binding, this.mergeParts(this.state.tuples.get(prior), this.state.tuples.get(binding)));
          }
        }
      }
    }
  }

  constantIndex(e) {
    while (e?.type === 'Paren' || e?.type === 'Cast') e = e.expr ?? e.operand;
    return e?.type === 'IntLit' ? Number(e.value) : null;
  }

  indexPart(e) {
    const parts = this.tupleParts(e.object);
    const index = this.constantIndex(e.index);
    if (index !== null) return parts?.[index];
    return parts?.reduce((a, b) => ({
      origins: new Set([...(a?.origins ?? []), ...b.origins]),
      parts: this.mergeParts(a?.parts, b.parts),
    }), undefined);
  }

  mergeParts(a, b) {
    if (!a) return b;
    if (!b) return a;
    return a.map((part, i) => ({
      origins: new Set([...part.origins, ...(b[i]?.origins ?? [])]),
      parts: this.mergeParts(part.parts, b[i]?.parts),
    }));
  }

  borrowOrigins(e, at) {
    if (e.type === 'Paren') return this.borrowOrigins(e.expr, at);
    if (e.type === 'Field' || e.type === 'Index') return this.borrowOrigins(e.object, at);
    if (e.type === 'Unary' && e.op === '*') {
      const operand=e.operand;
      if (operand.type === 'Path' && operand.segments.length === 1) return this.state.refs.get(this.locals.get(operand.segments[0])) ?? new Set();
      return this.origins(operand);
    }
    if (e.type === 'Path' && e.segments.length === 1) {
      const binding = this.locals.get(e.segments[0]);
      if (binding?.isRef) return this.state.refs.get(binding) ?? new Set();
      if (binding) return new Set([{place:e.segments[0], node:at, isParam:binding.isParam}]);
    }
    return new Set([{place:'<temporary>', node:at, temporary:true}]);
  }

  // `var v: Vec<&P> = Vec::new(); v.push(&p); return v;` - the callee's own container carrying a
  // borrow of a parameter out of the frame. Accepted until now, and on llvm the caller's read of it
  // segfaulted (exit 139) while the interpreter printed a value.
  // A RETURN VALUE THAT IS AN AGGREGATE BUILT BY A CALLEE CAN CARRY A REFERENCE OUT OF THIS FRAME.
  // `return make(&p)` with `fn make(p: &P) -> Holder` returns a struct whose field points at the
  // parameter this call owns: at 2b926aaf0 that compiled and llvm printed an address (measured
  // `read 140150935909952`) where the interpreter printed `read 7`. The return-site rule already
  // refuses a borrow written into the aggregate HERE (`return Holder { p: &p }`); what it could not
  // see was the same reference coming back out of a callee, which is what returnedRefParams says.
  returnRefThroughCall(e) {
    const seen = new Set();
    const walk = (n) => {
      if (!n || typeof n !== 'object' || seen.has(n)) return;
      seen.add(n);
      if (Array.isArray(n)) { for (const x of n) walk(x); return; }
      if (n.type === 'Call' && n.callee?.type === 'Path' && Array.isArray(n.args)) {
        const cs = n.callee.resolvedSegs ?? n.callee.segments;
        const key = Array.isArray(cs) ? cs.join('::') : cs;
        const set = this.returnedRefParams?.get(key) ?? (Array.isArray(cs) && cs.length === 1 ? this.returnedRefParams?.get(cs[0]) : null);
        if (set && set.size) {
          for (const j of set) {
            const a = n.args[j];
            if (!a) continue;
            const origin = this.frameBorrow(a);
            if (!origin || !origin.place) continue;
            const root = this.locals.get(origin.place.split('.')[0]);
            if (!root || root.isGlobal || root.isRef) continue;
            const pname = (this.curFn?.params ?? [])[j]?.name ?? `#${j}`;
            this.report('E0703',
              `cannot return what '${key}' builds from '${origin.place}': its parameter '${pname}' holds a reference into a place this call owns, so the aggregate would outlive the frame that owns that place`,
              a);
          }
        }
      }
      for (const [k, v] of Object.entries(n)) {
        if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
        if (v && typeof v === 'object') walk(v);
      }
    };
    walk(e);
  }

  returnFrameContainer(e) {
    let root = e;
    for (;;) {
      if (!root) return;
      if (root.type === 'Paren') { root = root.expr; continue; }
      if (root.type === 'Field' || root.type === 'Index') {
        // An ELEMENT of the container returned as a reference is the same escape as the container
        // itself. A projection that yields a value - `return v[0].n` - reads and returns an int64,
        // which is legal on both backends and is the shape the by-value clone fix exists to make
        // cheap, so the element walk only runs when the function returns a reference.
        if (!this.retType || this.retType.k !== 'ref') return;
        root = root.object;
        continue;
      }
      break;
    }
    if (root.type !== 'Path' || root.segments.length !== 1) return;
    const binding = this.locals.get(root.segments[0]);
    if (!binding || !this.frameHolding.has(binding)) return;
    this.report('E0703',
      `cannot return '${root.segments[0]}': it holds a borrow of a value this call owns, so it would outlive the frame that owns that value`,
      e);
  }

  returnBorrow(value) {
    if (!this.retType) return;
    const all = parts => (parts ?? []).flatMap(p => [...p.origins, ...all(p.parts)]);
    for (const origin of new Set([...this.origins(value), ...all(this.tupleParts(value))])) {
      this.report('E0703', origin.temporary
        ? 'cannot return a reference to a temporary value; it dies when this function returns'
        : origin.isParam
        ? `cannot return a reference to '${origin.place}', which belongs to this call`
        : `cannot return a reference to the local '${origin.place}'; it dies when this function returns`, origin.node);
    }
  }

  // ---- expressions ----
  // `move` is true where the value is consumed (initialiser, argument, field, return).
  expr(e, move) {
    if (!e || typeof e !== 'object') return;
    this.exprInner(e, move);
    let origins = this.origins(e);
    switch (e.type) {
      case 'Path': {
        const local = e.segments.length === 1 ? this.locals.get(e.segments[0]) : null;
        origins = this.state.refs.get(local) ?? new Set();
        break;
      }
      case 'Unary':
        if (e.op === '*' && e.ty?.k === 'ref') origins = this.origins(e.operand);
        break;
      case 'Cast':
        origins = this.origins(e.expr);
        this.tupleValues.set(e, this.tupleParts(e.expr));
        break;
      case 'Try':
        origins = this.origins(e.operand);
        this.tupleValues.set(e, this.tupleParts(e.operand));
        break;
      case 'Binary':
        if (e.op === '??') {
          origins = new Set([...this.origins(e.left), ...this.origins(e.right)]);
          this.tupleValues.set(e, this.mergeParts(this.tupleParts(e.left), this.tupleParts(e.right)));
        }
        break;
      case 'Paren': origins = this.origins(e.expr); this.tupleValues.set(e, this.tupleParts(e.expr)); break;
      // The eight kinds this visitor once skipped, accounted for in one place so nobody has to
      // re-derive it (tests/ownership_origin_accounting.test.js asserts what can be asserted):
      //   Block       - load-bearing and proven: emptying this case lets the block-tail program in
      //                 tests/ownership_origin_positions.test.js build, so that test goes red.
      //   Closure     - empty BY DESIGN, not by omission: a capture shares storage instead of
      //                 borrowing it. See the comment at its case below.
      //   Assign      - an assignment expression is unit-typed (E0202), so it cannot carry a borrow.
      //   Range       - carries its bounds by value, so there is no borrow to carry.
      //   Await       - the async gate refuses a reference parameter or result (E0800), so a borrow
      //                 can never cross an await.
      //   Old         - old() is valid only inside an ensure clause (E0305) and stands for a value at
      //                 entry, so a borrow written there has no region after the clause.
      //   OptionalField, OptRecv - load-bearing and proven: a `?.` read carries what the field
      //                 carries, and the binding that receives it owns the borrow. Emptying this
      //                 case lets `let r = o?.r` drop the borrow, and the optional read test in
      //                 tests/ownership_origin_accounting.test.js goes red.
      // An assignment used as a value carries what was assigned to it.
      case 'Assign': origins = this.origins(e.value); this.tupleValues.set(e, this.tupleParts(e.value)); break;
      // A block used as a value carries what its tail carries.
      case 'Block': origins = e.tail ? this.origins(e.tail) : new Set(); this.tupleValues.set(e, e.tail ? this.tupleParts(e.tail) : undefined); break;
      // A range carries its bounds by value and nothing else.
      case 'Range': origins = new Set(); break;
      // A closure's captures are tracked where it is bound (closureCaptures), not here; the
      // closure value itself carries no reference of its own.
      // Empty on purpose, and it is not an omission. A capture shares storage, it does not borrow it:
      // the captured local lives in a cell on the heap, the closure holds that cell, and the local
      // reads and writes the same cell, so a write to a captured local is legal and visible to the
      // closure and nothing here has an origin to carry. Do not "fix" this by pushing the captures'
      // places into the set: that refuses legal programs (the closure that escapes the frame, and any
      // write to a captured local). tests/closure_capture_shared_cell.test.js pins all of it, and
      // tests/closure_capture.test.js and tests/closure_capture_scope.test.js pin the rest.
      case 'Closure': origins = new Set(); break;
      // The remaining kinds carry what their operand carries.
      case 'Await': origins = this.origins(e.operand); this.tupleValues.set(e, this.tupleParts(e.operand)); break;
      case 'Old': origins = this.origins(e.expr ?? e.operand); break;
      // A `?.` read is a field read on the value inside the optional, so it carries what that
      // field carries. `let o: ?H = H { r: &w }; let r = o?.r;` used to lose the borrow here and
      // let a `&mut w` through while `r` still pointed into w (tests/ownership_origin_accounting
      // .test.js pins both directions). The object's own origins stay in the set: reading a field
      // through a reference borrows the referent as well as the field.
      case 'OptionalField': {
        const part = this.tupleParts(e.object)?.[this.fieldIndex(e)];
        origins = new Set([...this.origins(e.object), ...(part?.origins ?? [])]);
        this.tupleValues.set(e, part?.parts);
        break;
      }
      case 'OptRecv': origins = this.origins(e.origin); this.tupleValues.set(e, this.tupleParts(e.origin)); break;
      case 'Call': {
        const path = e.callee.resolvedSegs ?? e.callee.segments;
        const payload = path && this.enumPayload(e.ty, path.at(-1));
        if (payload) {
          const parts = Array.from({length:payload.size}, () => ({origins:new Set(), parts:undefined}));
          e.args.forEach((arg, i) => { parts[payload.offset + i] = {origins:this.origins(arg), parts:this.tupleParts(arg)}; });
          this.tupleValues.set(e, parts);
        }
        // A call that returns a reference may be returning a borrow of any reference
        // argument (this pass does not know which): the result carries every argument's
        // origins, so storing it keeps the borrowed places alive.
        if (unopt(e.ty)?.k === 'ref') origins = new Set(e.args.flatMap((a) => [...this.argOrigins(a)]));
        break;
      }
      // A named argument is its value: the checker rewrites every call it accepts into a positional
      // one, so this case is reached only by a program the checker already refused - and a refused
      // program still has to report its error, not crash the pass that runs after the checker.
      case 'NamedArg': {
        origins = this.origins(e.value);
        break;
      }
      case 'StructLit': {
        const fields = this.env.structs.get(e.ty?.name)?.fields;
        if (fields) this.tupleValues.set(e, [...fields.keys()].map(name => {
          const value = e.fields.find(f => f.name === name)?.value;
          return {origins:this.origins(value), parts:this.tupleParts(value)};
        }));
        break;
      }
      case 'TupleLit': case 'ArrayLit': this.tupleValues.set(e, e.elems.map(x => ({origins: this.origins(x), parts: this.tupleParts(x)}))); break;
      case 'Field': case 'Index': {
        const part = e.type === 'Index' ? this.indexPart(e) : this.tupleParts(e.object)?.[this.fieldIndex(e)];
        if (part) { origins = part.origins; this.tupleValues.set(e, part.parts); }
        break;
      }
      case 'Borrow': {
        origins = this.borrowOrigins(e.operand, e);
        this.tupleValues.set(e, this.tupleParts(e.operand));
        break;
      }
      case 'If': origins = new Set([...this.origins(e.then), ...this.origins(e.otherwise)]); this.tupleValues.set(e, this.mergeParts(this.tupleParts(e.then), this.tupleParts(e.otherwise))); break;
      case 'Match': origins = new Set(e.arms.flatMap(a => [...this.origins(a.body)])); this.tupleValues.set(e, e.arms.reduce((parts, a) => this.mergeParts(parts, this.tupleParts(a.body)), undefined)); break;
      case 'UnsafeBlock': case 'AtomicBlock': origins = this.origins(e.body); this.tupleValues.set(e, this.tupleParts(e.body)); break;
      case 'Interp': for (const p of e.parts ?? []) if (p.kind === 'expr' && p.expr) this.origins(p.expr); break;
    }
    if (!ORIGIN_KINDS.has(e.type) && !OWNED_LITERAL_KINDS.has(e.type)) this.unhandledKind('a reference origin', e);
    if (e.type === 'If') this.targetValues.set(e,new Set([...this.targets(e.then),...this.targets(e.otherwise)]));
    if (e.type === 'Match') this.targetValues.set(e,new Set(e.arms.flatMap(a=>[...this.targets(a.body)])));
    this.refValues.set(e, origins);
  }

  exprInner(e, move) {
    switch (e.type) {
      case 'Await': return this.expr(e.operand,true);
      case 'Paren': return this.expr(e.expr, move);
      case 'Path': {
        if (e.segments.length !== 1 || !this.locals.has(e.segments[0])) return;
        const p = { path: e.segments[0], ty: e.ty };
        // Pattern bindings were not move-tracked by this pass. Recording their
        // reference origins must not silently introduce a different move policy.
        if (move && (!this.locals.get(e.segments[0]).patternOrigin || this.containsConcurrencyHandle(p.ty)) && !this.isCopy(p.ty)) return this.movePlace(p.path, e);
        return this.readPlace(p.path, e, p.ty);
      }
      case 'Field': {
        const p = this.placeOf(e);
        if (!p) { this.expr(e.object, false); return; }
        // The object is not read on its own: `b.n` touches b.n, not all of b.
        // Through a borrow the field cannot be moved: the borrow's owner still holds the struct and
        // reads it after the call returns. Both backends copy the field at the binding, so this is
        // a copy and the struct keeps its own value. An owned local with no borrow in the path is
        // still a move, which is the cheap case and the one the free rules already cover.
        const root = this.locals.get(p.path.split('.')[0]);
        const viaRef = !!root && (root.isRef || (!!root.ty && (isRefNode(root.ty) || root.ty.k === 'ref')));
        if (move && !this.isCopy(e.ty) && !viaRef) return this.movePlace(p.path, e);
        return this.readPlace(p.path, e, e.ty);
      }
      case 'Index': {
        this.expr(e.object, false);
        this.expr(e.index, false);
        const p = this.placeOf(e);
        if (!p) return;
        // An element belongs to its container, so reading one out copies it and never moves it:
        // both backends copy the element at the binding, all the way down, so `let w = v[0]` owns
        // its own buffer and writing through `w` leaves `v` alone. That copy is what a value
        // binding of a buffer-owning element costs; `&v[i]` borrows and costs nothing, and
        // `remove(i)` is how to take an element out for real. Refusing the read here (E0704, for
        // two hours today) rejected `let first: ?Row = rows[0]` in stdruu/sqlite, which both
        // backends had run correctly; the duplication that rule was aimed at is the one `get`
        // hands out, and that is copied where it is made.
        return this.readPlace(p.path, e, e.ty);
      }
      case 'Borrow': {
        const p = this.placeOf(e.operand);
        if (p) this.borrowPlace(p.path, e.mut, e);
        else this.expr(e.operand, false);
        return;
      }
      case 'Unary':
        if (e.op === '*') {
          const p = this.placeOf(e);
          if (p && move && !this.isCopy(e.ty)) return this.report('E0704', `cannot move out of '${p.path}'; copy it or borrow instead`, e);
          if (p) this.readPlace(p.path, e, e.ty);
          return this.expr(e.operand, false);
        }
        return this.expr(e.operand, false);
      case 'Assign': {
        this.expr(e.value, true);
        const p = this.placeOf(e.target);
        if (e.op === '=' && ['Field','Index'].includes(e.target.type)) {
          const path = [];
          let root = e.target;
          while (['Field','Index','Paren'].includes(root.type)) {
            if (root.type === 'Paren') { root = root.expr; continue; }
            path.unshift(root.type === 'Field' ? this.fieldIndex(root) : this.constantIndex(root.index));
            root = root.object;
          }
          if (root.type === 'Path' && root.segments.length === 1 && path.every(x => x === null || Number.isInteger(x))) {
            const binding = this.locals.get(root.segments[0]);
            const replace = (parts, depth) => parts?.map((part, i) => {
              const dynamic = path[depth] === null;
              if (!dynamic && i !== path[depth]) return part;
              const next = depth + 1 === path.length
                ? {origins:this.origins(e.value), parts:this.tupleParts(e.value)}
                : {...part, parts:replace(part.parts, depth + 1)};
              // A dynamic write might leave any given element untouched.
              return dynamic ? {origins:new Set([...part.origins, ...next.origins]), parts:this.mergeParts(part.parts,next.parts)} : next;
            });
            const targets=this.state.targets.get(binding);
            if (targets?.size) {
              for(const target of targets) {
                const old=this.state.tuples.get(target), next=replace(old,0);
                this.state.tuples.set(target,targets.size===1?next:this.mergeParts(old,next));
              }
            } else this.state.tuples.set(binding, replace(this.state.tuples.get(binding), 0));
          }
        }
        if (e.op === '=' && e.target.type === 'Path' && e.target.segments.length === 1) {
          const binding = this.locals.get(e.target.segments[0]);
          if (binding?.isRef) this.state.targets.set(binding,this.targets(e.value));
          if (carriesRef(binding?.ty)) this.state.refs.set(binding, this.origins(e.value));
          if (carriesRef(binding?.ty) && this.danglingValues.has(e.value)) this.state.dangling.set(binding, { place: this.danglingValues.get(e.value), capture: false });
          this.rememberClosure(binding, e.value);
          const borrowedHere = carriesRef(binding?.ty) ? this.callBorrowsBlockLocal(e.value) : null;
          if (borrowedHere) this.state.refs.set(binding, new Set([...(this.state.refs.get(binding) ?? []), { place: borrowedHere, node: e.value }]));
          if (carriesTuple(binding?.ty)) this.state.tuples.set(binding, this.tupleParts(e.value));
          if (this.holdsRef(binding?.ty)) this.recordPlaceRefs(e.target.segments[0], e.value, binding.ty);
          if (binding) this.ownBorrows(e.target.segments[0], this.storedOrigins(binding));
        }
        if (p && !p.path.startsWith('*')) {
          // Storing a reference into memory reached through another reference hands the borrow to
          // whoever owns that memory, which is outside this function: `fn stash(h: &mut Holder,
          // r: &Vec<int32>) { h.r = r; }` lets a caller keep a reference to a value that dies at the
          // end of the caller's block. No lifetime annotations means this pass cannot see far enough
          // to allow it, so it is refused and the message says what to do instead.
          const rootBinding = this.locals.get(p.path.split('.')[0]);
          if (carriesRef(p.ty) && p.path.includes('.') && rootBinding?.isRef && rootBinding?.isParam) {
            return this.report('E0707', `cannot store a reference in '${p.path}': it is reached through a reference, so the borrow would outlive this call; store the value itself, or take ownership of it`, e.target);
          }
          // Assigning into a value that was moved away is a write into nothing. The read was caught
          // and the write was not, which is the kind of hole that becomes visible after a refactor.
          // Assigning to the moved place itself is still fine: that is how a moved value comes back.
          if (this.ancestorMoved(p.path)) {
            return this.report('E0700', `cannot assign to '${p.path}': the value it belongs to was moved`, e.target);
          }
          if (e.op !== '=') this.readPlace(p.path, e.target, p.ty);
          if (e.op === '=' && this.holdsRef(p.ty)) {
            // Rebinding the field is how it comes back: `s.r = &g` after a dead `s.r` is fine.
            this.state.danglingPlaces.delete(p.path);
            this.recordPlaceRefs(p.path, e.value, p.ty);
          }
          this.writePlace(p.path, e.target);
        } else {
          this.expr(e.target, false);
        }
        return;
      }
      case 'Binary':
        this.expr(e.left, e.op==='??'&&this.containsConcurrencyHandle(e.left.ty));
        this.expr(e.right, e.op==='??'&&this.containsConcurrencyHandle(e.right.ty));
        return;
      case 'Try': return this.expr(e.expr??e.operand,this.containsConcurrencyHandle((e.expr??e.operand)?.ty));
      case 'Cast': return this.expr(e.expr,this.containsConcurrencyHandle(e.expr?.ty));
      case 'Old': return this.expr(e.expr ?? e.operand, false);
      case 'OptionalField': return this.expr(e.object, false);
      case 'OptRecv': return this.expr(e.origin, move);
      case 'TupleLit': case 'ArrayLit':
        for (const x of e.elems) this.expr(x, true);
        return;
      case 'StructLit':
        for (const f of e.fields) this.expr(f.value, true);
        return;
      case 'Block': return this.withChild(() => this.block(e));
      case 'UnsafeBlock': case 'AtomicBlock': return this.withChild(() => this.block(e.body));
      case 'If':
        this.expr(e.cond, false);
        this.withBranches([() => this.block(e.then), ...(e.otherwise ? [() => (e.otherwise.type === 'If' ? this.expr(e.otherwise, move) : this.block(e.otherwise))] : [])]);
        return;
      case 'Match': {
        this.expr(e.scrutinee, this.containsConcurrencyHandle(e.scrutinee.ty));
        this.withBranches(e.arms.map((arm) => () => {
          const savedLocals = this.locals;
          this.locals = new Map(savedLocals);
          try {
            const beforeMoved = new Map(this.state.moved);
            this.bindPattern(arm.pattern, e.scrutinee.ty, {origins:this.origins(e.scrutinee), parts:this.tupleParts(e.scrutinee)});
            if (arm.guard) this.expr(arm.guard, false);
            this.expr(arm.body, move);
            for (const [name, binding] of this.locals) {
              if (savedLocals.get(name) === binding) continue;
              for (const key of this.state.moved.keys()) {
                if (key === name || key.startsWith(name + '.')) this.state.moved.delete(key);
              }
              for (const [key, node] of beforeMoved) {
                if (key === name || key.startsWith(name + '.')) this.state.moved.set(key, node);
              }
            }
          } finally { this.locals = savedLocals; }
        }));
        return;
      }
      case 'Range':
        this.expr(e.lo, false);
        this.expr(e.hi, false);
        return;
      case 'Closure':
        // The body runs later; look at it without letting its moves escape.
        this.withChild(() => this.expr(e.body, false));
        return;
      case 'Interp':
        // A hole in a format string is an expression that reads whatever it names.
        // It was never walked here, so a moved value stayed readable through
        // `print("{np.len()}")` while `print(np.len())` was refused.
        for (const p of e.parts ?? []) if (p.kind === 'expr' && p.expr) this.expr(p.expr, false);
        return;
      case 'NamedArg':
        // The checker rewrites every call it accepts into a positional one, so a NamedArg is
        // reached only in a program the checker already refused. Its value is still a read, and
        // the pass runs anyway: the refusal must be reported, not replaced by a crash.
        this.expr(e.value, false);
        return;
      case 'Call': return this.call(e);
    }
    if (!READ_KINDS.has(e.type) && !OWNED_LITERAL_KINDS.has(e.type)) this.unhandledKind('a read or a move', e);
  }

  // ARGUMENT POSITIONS WHOSE PARAMETER IS A WINDOW - a len-less array, `[int64]`. The callee borrows
  // that value for the length of the call: it reads the caller's buffer and neither owns nor frees
  // it, so passing one must not move the argument. Without this a Vec handed to a window function
  // was moved, and the second call in the same function was E0701 'already moved'.
  windowArgs(e) {
    const c = e.callee;
    if (!c || c.type !== 'Path' || !Array.isArray(c.segments)) return null;
    const segs = c.resolvedSegs ?? c.segments;
    const sig = this.env?.fns?.get(segs.join('::')) ?? (segs.length > 1 ? null : this.env?.fns?.get(segs[0]));
    const params = sig?.params;
    if (!Array.isArray(params) || !params.length) return null;
    const offset = params[0] && params[0].name === 'self' ? 1 : 0;
    const win = new Set();
    for (let i = offset; i < params.length; i++) {
      const t = params[i]?.ty;
      if (t && t.k === 'array' && (t.len === null || t.len === undefined)) win.add(i - offset);
    }
    return win.size ? win : null;
  }

  call(e) {
    const c = e.callee;
    if (c.type === 'Path' && c.segments.length === 1 && BUILTIN_READERS.has(c.segments[0]) && !this.env.fns.has(c.segments[0])) {
      for (const a of e.args) this.expr(a, false); // formatting builtins read, never consume
      return;
    }
    if (c.type === 'Field') {
      const mode = e.method?.mode ?? 'ref';
      // A method that writes through a reference parameter stores its argument in memory the
      // caller still owns, so an argument that borrows this frame dies before the value is read:
      // `out.push(&p)` on `fn keep(p: P, out: &mut Vec<&P>)`. The two refusals the pass already
      // states for this - returning a reference to a local, and a module var holding one - are the
      // same rule about a different destination; this is the container route.
      const reached = this.paramReached(c.object);
      if (mode === 'refmut' && reached) {
        for (const a of e.args) {
          const origin = this.frameBorrow(a);
          if (origin) this.report('E0703', `cannot store a borrow of '${origin.place}' through '${reached}': the borrow belongs to this call and the place it is stored in outlives the call`, a);
        }
      }
      // The same store into a container THIS frame owns. Legal while the frame lives - the container
      // dies with it - and illegal the moment the container is returned, which is what returnSite()
      // refuses. Recorded here because this is the only place that knows a borrow went in.
      if (mode === 'refmut' && !reached) {
        const holder = this.paramRoot(c.object);
        if (holder) {
          for (const a of e.args) {
            if (this.frameBorrow(a)) { this.frameHolding.add(holder); break; }
          }
        }
        // A CONTAINER THIS FRAME OWNS CAN STILL OUTLIVE THE PLACE IT IS GIVEN, when that place is a
        // local declared in a block that ends before the container does:
        //   var out: Vec<&P> = Vec::new();
        //   while (...) { let q = P { n: i }; out.push(&q); }   // out holds &q, q dies each iteration
        // The container does die with the frame, which is why the frame-ownership rule above lets the
        // store through; q dies one BLOCK earlier, which is the part nothing asked about. llvm and wasm
        // then print the last iteration's value for every element, with no diagnostic.
        // THE OPERAND MUST BE A BARE PATH, and that is a condition rather than tidying: a borrow of a
        // FIELD of the same local copies (`out.push(&w.p)` with w a loop-body struct prints the right
        // values on llvm), and a borrow of a temporary is not a path at all - tests/traits.test.js:164
        // pushes `&Rect { w: 1.0, h: 2.0 }` into a local container and reads it back, and must stay
        // accepted. Widening this to fields or temporaries is a regression, not a tidy-up.
        // RECORDED, NOT REFUSED HERE, because the pass already has this rule and states it where the
        // dead value is used: at the end of a block it marks a binding declared OUTSIDE the block whose
        // borrow came from a place declared INSIDE it, and readPlace refuses the read with E0707 ("a
        // reference cannot outlive the value it borrows"). A reference BINDING has always joined that
        // record; a CONTAINER STORE was the one thing that did not, so
        //   var out: Vec<&P> = Vec::new();
        //   while (...) { let q = P { n: i }; out.push(&q); }   // out holds &q, q dies each iteration
        // was accepted, and llvm and wasm printed the last iteration's value for every element with no
        // diagnostic. Joining the existing record is the whole fix; nothing new is analysed.
        // THE OPERAND MUST BE A BARE PATH, and that is a condition rather than tidying: a borrow of a
        // FIELD of the same local copies (`out.push(&w.p)` with w a loop-body struct prints the right
        // values on llvm, at one extra block per iteration), and a borrow of a temporary is not a path
        // at all - tests/traits.test.js:164 pushes `&Rect { w: 1.0, h: 2.0 }` into a local container and
        // reads it back, and must stay accepted. Widening this to fields or temporaries is a regression.
        const holderPlace = this.placeOf(c.object)?.path;
        const holderBinding = holderPlace ? this.locals.get(holderPlace.split('.')[0]) : null;
        if (holderBinding) {
          for (const a of e.args) {
            const bare = a && a.type === 'Borrow' ? a.operand : null;
            if (bare && bare.type === 'Path' && bare.segments?.length === 1) {
              const origin = this.locals.get(bare.segments[0]);
              if (!origin || origin.isParam || origin.isGlobal || origin === holderBinding) continue;
              this.state.containerRefs.set(holderBinding, { place: bare.segments[0], originBinding: origin });
              continue;
            }
            // AN ALIAS CARRIES THE BORROW JUST AS WELL, and the record already knows where it points:
            //   { let q = P { n: 7 }; let b = &q; out.push(b); }   // accepted, printed "read 7"
            // The argument is a Path, not a Borrow, so the arm above skipped it and the store was
            // never recorded - while `out.push(&q)` in the same block was refused. Nothing new is
            // needed to see it: state.refs is keyed by the BINDING (this.locals.get(name) is the same
            // object), so the alias resolves to its origin place here, in this pass, with no help from
            // the shadowing work and no dependence on how deep the alias chain is - `let c = b;` puts
            // b's origins on c for the same reason.
            // A PLACE INSIDE A LOCAL IS NOT THIS RULE'S CASE, exactly as for the direct form above: a
            // borrow of a FIELD copies (`out.push(&w.p)` prints the right values), so an origin with a
            // field in it is skipped rather than refused.
            if (a && a.type === 'Path' && a.segments?.length === 1) {
              const alias = this.locals.get(a.segments[0]);
              if (!alias || !alias.isRef || alias === holderBinding) continue;
              for (const o of this.state.refs.get(alias) ?? []) {
                if (!o.place || o.temporary || o.place.includes('.')) continue;
                // A BORROW OF A FIELD OR AN ELEMENT IS A COPY, exactly as the direct form above is:
                // the block was materialised when the reference was taken, so the container holds a
                // pointer to that block and not into the frame. Measured: `let b = &w.p; out.push(b);`
                // prints `field 7` after the frame is reused, on main and on this tree, so the origin's
                // own node is consulted and a field or index operand is skipped rather than refused.
                const op = o.node && o.node.type === 'Borrow' ? o.node.operand : null;
                if (op && (op.type === 'Field' || op.type === 'Index')) continue;
                const origin = this.locals.get(o.place);
                if (!origin || origin.isParam || origin.isGlobal || origin === holderBinding) continue;
                this.state.containerRefs.set(holderBinding, { place: o.place, originBinding: origin });
              }
            }
          }
        }
      }
      if (mode === 'value') this.expr(c.object, true);
      else {
        this.expr(c.object, false);
        if (mode === 'refmut') {
          const receiver = this.placeOf(c.object);
          // A mutable method writes its receiver just as a field assignment does.
          // References already own their borrow; direct places must not overlap
          // another live borrow while the method runs.
          if (receiver && !isRefNode(c.object.ty) && c.object.ty?.k !== 'ref') this.writePlace(receiver.path, c.object);
        }
      }
      const mwin = this.windowArgs(e);
      e.args.forEach((a, i) => this.expr(a, !(mwin && mwin.has(i))));
      return;
    }
    this.expr(c, false);
    const win = this.windowArgs(e);
    // A TRANSFER COPIES, so the payload is not consumed: the worker gets its own block (a structured
    // clone on the hosted backends, ruu_rt_vec_clone on llvm) and the parent's Vec is still the
    // parent's afterwards. Consuming it here would make the design's own fixture - the worker mutates
    // its copy and the parent's Vec is unchanged - impossible to write at all.
    const segs = c.type === 'Path' ? (c.resolvedSegs ?? c.segments) : null;
    const transferred = !!segs && (segs.join('::') === 'concurrent::spawn_vec_int64' || segs.join('::') === 'concurrent::spawn_owned');
    // A JOIN CONSUMES ITS HANDLE, and the move carries that fact so the diagnostic can name it.
    const joinHandle = !!segs && segs.join('::') === 'concurrent::join_int64';
    e.args.forEach((a, i) => {
      if (joinHandle && i === 0) this.moveReason = 'the join';
      this.expr(a, !((win && win.has(i)) || (transferred && i === 1)));
      this.moveReason = null;
    });
    // A callee that stores its reference parameter outlives this frame, so a reference to a value
    // THIS call owns may not be handed to it. The fact is per callee and computed to a fixed point,
    // so a chain of any depth is refused at the first hand-off, which is where the borrow is made.
    // This is the half the store-site rule above cannot see: there the store is in THIS function,
    // here it is in a callee and only the callee's summary says so.
    if (c.type === 'Path' && Array.isArray(e.args)) {
      const segs = c.resolvedSegs ?? c.segments;
      const stored = this.storingRefParams?.get(segs.join('::')) ?? (segs.length === 1 ? this.storingRefParams?.get(segs[0]) : null);
      if (stored && stored.size) {
        e.args.forEach((a, j) => {
          if (!stored.has(j)) return;
          const bare = a && a.type === 'Borrow' ? a.operand : a;
          const named = bare && bare.type === 'Path' && bare.segments?.length === 1 ? bare.segments[0] : null;
          if (named) {
            const b = this.locals.get(named);
            if (b && b.isParam && !b.isRef) {
              this.report('E0703',
                `cannot hand a reference to '${named}' to '${segs.join('::')}', which stores it in a container: it is a parameter this call owns, so it dies when the call returns and the container would hold a dead reference`,
                a);
              return;
            }
          }
          // THE BORROW CAN TRAVEL THROUGH A LOCAL FIRST, AND THE PLACE IT BORROWS CAN BE ANY PLACE
          // THIS FRAME OWNS. `let b: &P = &p; stash(b, out);` hands the helper a path to a local, so
          // the test above - which asks whether the ARGUMENT names a parameter - never sees the
          // parameter. And `let q = P { n: 7 }; stash(&q, out);` borrows a frame LOCAL, which the
          // parameter test never sees either: measured ACCEPTED at 87963937f, and the caller's read
          // of it printed `read 1` on llvm where the interpreter printed `read 7` - a wrong answer,
          // not a leak. frameBorrow resolves a local back to the place it borrows, which is the
          // question this rule is actually asking: does the reference the callee stores point into a
          // value THIS call owns and drops?
          //
          // THE DESTINATION MUST OUTLIVE THIS FRAME, or there is nothing to refuse. `let v =
          // Vec::new(); stash(&q, &mut v);` stores a borrow of a frame local in a container this
          // frame owns, and both die together - legal, and it must stay legal. That is the
          // Field-branch rule's shape: paramReached names the destination that escapes, paramRoot
          // the one that dies here. So the refusal needs both halves.
          // The stored set names the REFERENCE parameters, not the container, so the container is
          // whichever OTHER argument is a reference parameter of this frame - the one destination
          // that outlives the call. `let v = Vec::new(); stash(&q, &mut v)` has none, and stays
          // legal.
          const escapes = e.args.some((x, k) => k !== j && !!this.paramReached(x));
          if (!escapes) return;
          const origin = this.frameBorrow(a);
          if (!origin || !origin.place) return;
          const root = this.locals.get(origin.place.split('.')[0]);
          if (!root || root.isGlobal || root.isRef) return;
          this.report('E0703',
            `cannot hand a reference to '${origin.place}' to '${segs.join('::')}', which stores it in a container: it borrows a place this call owns, so it dies when the call returns and the container would hold a dead reference`,
            a);
        });
      }
    }
  }
}

// Whether a type is a copy type, by the same rule the ownership pass applies (see the
// model at the top of this file). Exported so the IR's copy elision asks one place.
// WHICH REFERENCE PARAMETERS A FUNCTION STORES, to a fixed point. A reference handed to a callee that
// pushes it into a container outlives the frame that borrowed it, so the caller has to know the
// answer for its callee before it can refuse anything - and a callee may itself hand the reference on.
// The answer therefore grows until it stops growing, the way markDropParams computes which struct
// parameters a function frees.
//
// A local bound from a reference parameter carries that parameter's provenance: `let b = p` makes `b`
// the parameter, so a store of `b` into a container is a store of the parameter and must be reported
// as one. Without that the summary says "this function stores a local", which is true and useless:
// nothing in it names a parameter, so no caller can be refused. The map is iterated because a chain
// of bindings is as easy to write as one (`let b = p; let c = b;`).
function paramIndexOf(a, names) {
  let x = a && a.type === 'Borrow' ? a.operand : a;
  while (x && x.type === 'Paren') x = x.expr;
  if (!x || x.type !== 'Path' || x.segments?.length !== 1) return -1;
  return names.indexOf(x.segments[0]);
}

function computeStoringRefParams(program) {
  const fns = new Map();
  for (const it of program.items) {
    if (it.type === 'Fn' && it.body) fns.set(it.name, it);
    else if (it.type === 'Impl') {
      for (const m of it.methods) {
        if (!m.body) continue;
        const owner = it.targetTy?.name ?? it.target;
        fns.set(owner ? `${owner}::${m.name}` : m.name, m);
      }
    }
  }
  const stores = new Map([...fns.keys()].map((k) => [k, new Set()]));
  // WHICH PARAMETERS A FUNCTION RETURNS, the same way `stores` records which ones it stores. A callee
  // that hands a parameter back through a local - `fn g(p: &P) -> &P { let b: &P = p; return b; }` - is
  // a passthrough of that parameter, and a caller that stores `g(p)` in a container is storing `p`.
  // Without this the shape is invisible to BOTH analyses: the front end saw a Call it could not read,
  // and the emitter's walk only follows a bare parameter name. Measured 16 Dec on f5672ba4: that
  // program printed 139726168249872 where the source says 41, exit 0.
  const returns = new Map([...fns.keys()].map((k) => [k, new Set()]));
  for (let changed = true; changed;) {
    changed = false;
    for (const [key, f] of fns) {
      const names = (f.params ?? []).map((p) => p.name);
      const refParam = (i) => i >= 0 && names[i] !== 'self' && isRefNode(f.params[i]);
      const set = stores.get(key);
      const mark = (i) => { if (refParam(i) && !set.has(i)) { set.add(i); changed = true; } };
      const prov = new Map();
      const provOf = (n) => {
        if (!n) return -1;
        const direct = paramIndexOf(n, names);
        if (direct >= 0) return direct;
        if (n.type === 'Path' && Array.isArray(n.segments) && n.segments.length === 1) {
          const k = prov.get(n.segments[0]);
          return k === undefined ? -1 : k;
        }
        // A CALL THAT RETURNS A PARAMETER IS THAT PARAMETER. `g(p)` where `g` returns its parameter 0
        // carries p's provenance, which is how a borrow that goes out through a return comes back in.
        // Only a callee whose returned set is exactly one index is read: a function returning one of
        // two parameters does not say which, and guessing would be the permissive direction.
        if (n.type === 'Call' && n.callee?.type === 'Path' && Array.isArray(n.args)) {
          const cs = n.callee.resolvedSegs ?? n.callee.segments;
          const rk = returns.get(Array.isArray(cs) ? cs.join('::') : cs)
            ?? (Array.isArray(cs) && cs.length === 1 ? returns.get(cs[0]) : null);
          if (rk && rk.size === 1) {
            const [j] = [...rk];
            if (n.args[j]) return provOf(n.args[j]);
          }
        }
        return -1;
      };
      for (let again = true; again;) {
        again = false;
        const seenBind = new Set();
        const scan = (n) => {
          if (!n || typeof n !== 'object' || seenBind.has(n)) return;
          seenBind.add(n);
          if (Array.isArray(n)) { for (const x of n) scan(x); return; }
          if (n.type === 'Let' && typeof n.name === 'string' && n.init) {
            const k = provOf(n.init);
            if (k >= 0 && prov.get(n.name) !== k) { prov.set(n.name, k); again = true; }
          }
          for (const [bk, v] of Object.entries(n)) {
            if (bk === 'ty' || bk === 'resolved' || bk === 'loc' || bk === 'line' || bk === 'col') continue;
            if (v && typeof v === 'object') scan(v);
          }
        };
        scan(f.body);
      }
      // Which parameters this body RETURNS, read after the local-provenance map has stopped growing so
      // that `return b` resolves to the parameter `b` came from.
      {
        const rset = returns.get(key);
        const rets = [];
        const seenR = new Set();
        const walkR = (n) => {
          if (!n || typeof n !== 'object' || seenR.has(n)) return;
          seenR.add(n);
          if (Array.isArray(n)) { for (const x of n) walkR(x); return; }
          if (n.type === 'Closure' || n.type === 'Fn') return;
          if (n.type === 'Return') { rets.push(n.value ?? null); return; }
          for (const [rk2, v2] of Object.entries(n)) {
            if (rk2 === 'ty' || rk2 === 'resolved' || rk2 === 'loc' || rk2 === 'line' || rk2 === 'col') continue;
            if (v2 && typeof v2 === 'object') walkR(v2);
          }
        };
        walkR(f.body);
        if (f.body.tail) rets.push(f.body.tail);
        for (const r of rets) {
          const k = provOf(r);
          if (k >= 0 && !rset.has(k)) { rset.add(k); changed = true; }
        }
      }
      const seen = new Set();
      const visit = (n) => {
        if (!n || typeof n !== 'object' || seen.has(n)) return;
        seen.add(n);
        if (Array.isArray(n)) { for (const x of n) visit(x); return; }
        const mname = n.name ?? (n.callee && n.callee.type === 'Field' ? n.callee.name : null);
        if (mname && STORING_METHODS.has(mname) && Array.isArray(n.args)) for (const a of n.args) mark(provOf(a));
        if (n.type === 'Call' && n.callee?.type === 'Path' && Array.isArray(n.args)) {
          const segs = n.callee.resolvedSegs ?? n.callee.segments;
          const callee = stores.get(segs.join('::')) ?? (segs.length === 1 ? stores.get(segs[0]) : null);
          if (callee && callee.size) n.args.forEach((a, j) => { if (callee.has(j)) mark(provOf(a)); });
        }
        for (const [k, v] of Object.entries(n)) {
          if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
          if (v && typeof v === 'object') visit(v);
        }
      };
      visit(f.body);
    }
  }
  return stores;
}

// WHICH PARAMETERS' REFERENCES A FUNCTION HANDS BACK INSIDE ITS RETURN VALUE, to a fixed point.
// This is the set-valued sibling of computeStoringRefParams, and it exists because that one's
// `returns` map is single-indexed: it answers "this function returns parameter 3", while an
// aggregate can carry several parameters' references at once and the map has no way to say so.
// Extending it would have been the wrong shape, not just the wrong size.
//
// The set is built from the references the returned value CONTAINS: a bare reference parameter,
// a local bound from one, a field of an aggregate literal, an element of a tuple, and a call to a
// function already in the set (its argument at that index). A reference the function creates into
// its own frame - `return Holder { p: &q }` - is not this map's business: the return-site rule
// already refuses it by name.
function computeReturnedRefParams(program) {
  const fns = new Map();
  for (const it of program.items) {
    if (it.type === 'Fn' && it.body) fns.set(it.name, it);
    else if (it.type === 'Impl') {
      for (const m of it.methods) {
        if (!m.body) continue;
        const owner = it.targetTy?.name ?? it.target;
        fns.set(owner ? `${owner}::${m.name}` : m.name, m);
      }
    }
  }
  const out = new Map([...fns.keys()].map((k) => [k, new Set()]));
  const returnsOf = (n) => {
    const rets = [];
    const seen = new Set();
    const walk = (x) => {
      if (!x || typeof x !== 'object' || seen.has(x)) return;
      seen.add(x);
      if (Array.isArray(x)) { for (const y of x) walk(y); return; }
      if (x.type === 'Closure' || x.type === 'Fn') return;
      if (x.type === 'Return') { rets.push(x.value ?? null); return; }
      for (const [k, v] of Object.entries(x)) {
        if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
        if (v && typeof v === 'object') walk(v);
      }
    };
    walk(n.body);
    if (n.body.tail) rets.push(n.body.tail);
    return rets;
  };
  for (let changed = true; changed;) {
    changed = false;
    for (const [key, f] of fns) {
      const names = (f.params ?? []).map((p) => p.name);
      const indexOfParam = (nm) => (nm === 'self' ? -1 : names.indexOf(nm));
      const prov = new Map();
      const addAll = (set, from) => { for (const i of from) set.add(i); };
      const refsIn = (n) => {
        const acc = new Set();
        if (!n || typeof n !== 'object') return acc;
        switch (n.type) {
          case 'Path': {
            if (Array.isArray(n.segments) && n.segments.length === 1) {
              const i = indexOfParam(n.segments[0]);
              if (i >= 0) acc.add(i);
              else { const p = prov.get(n.segments[0]); if (p) addAll(acc, p); }
            }
            return acc;
          }
          case 'Paren': return refsIn(n.expr);
          case 'Cast': return refsIn(n.expr ?? n.value);
          case 'StructLit': { for (const fld of n.fields ?? []) addAll(acc, refsIn(fld.value)); return acc; }
          case 'TupleLit': { for (const el of n.elems ?? []) addAll(acc, refsIn(el)); return acc; }
          case 'Call': {
            if (n.callee?.type !== 'Path' || !Array.isArray(n.args)) return acc;
            const cs = n.callee.resolvedSegs ?? n.callee.segments;
            const ck = Array.isArray(cs) ? cs.join('::') : cs;
            const set = out.get(ck) ?? (Array.isArray(cs) && cs.length === 1 ? out.get(cs[0]) : null);
            if (set && set.size) for (const j of set) if (n.args[j]) addAll(acc, refsIn(n.args[j]));
            return acc;
          }
          default: return acc;
        }
      };
      for (let again = true; again;) {
        again = false;
        const seenB = new Set();
        const scan = (n) => {
          if (!n || typeof n !== 'object' || seenB.has(n)) return;
          seenB.add(n);
          if (Array.isArray(n)) { for (const x of n) scan(x); return; }
          if (n.type === 'Let' && typeof n.name === 'string' && n.init) {
            const r = refsIn(n.init);
            if (r.size) {
              const cur = prov.get(n.name) ?? new Set();
              const before = cur.size;
              addAll(cur, r);
              prov.set(n.name, cur);
              if (cur.size !== before) again = true;
            }
          }
          for (const [k, v] of Object.entries(n)) {
            if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
            if (v && typeof v === 'object') scan(v);
          }
        };
        scan(f.body);
      }
      const set = out.get(key);
      for (const r of returnsOf(f)) {
        for (const i of refsIn(r)) if (!set.has(i)) { set.add(i); changed = true; }
      }
    }
  }
  return out;
}

// Container methods that STORE the argument they are given.
const STORING_METHODS = new Set(['push', 'insert', 'append']);

// The expression kinds each visitor dispatches. A kind in neither set and not a literal stops
// the compiler in unhandledKind instead of being skipped silently.
const READ_KINDS = new Set(['ArrayLit', 'Assign', 'AtomicBlock', 'Await', 'Binary', 'Block', 'Borrow', 'Call', 'Cast', 'Closure', 'Field', 'If', 'Index', 'Interp', 'Match', 'Old', 'OptRecv', 'OptionalField', 'Paren', 'Path', 'Range', 'StructLit', 'Try', 'TupleLit', 'Unary', 'UnsafeBlock']);
const ORIGIN_KINDS = new Set(['ArrayLit', 'Assign', 'Await', 'Block', 'Closure', 'Old', 'OptRecv', 'OptionalField', 'Range', 'AtomicBlock', 'Binary', 'Borrow', 'Call', 'Cast', 'Field', 'If', 'Index', 'Interp', 'Match', 'Paren', 'Path', 'StructLit', 'Try', 'TupleLit', 'Unary', 'UnsafeBlock']);

// Expression kinds that carry no place: nothing inside them can be moved or borrowed.
const OWNED_LITERAL_KINDS = new Set(['IntLit', 'FloatLit', 'DecimalLit', 'StringLit', 'BoolLit', 'NoneLit']);

const copyCheckers = new WeakMap();
function checkerFor(env) {
  let checker = env && typeof env === 'object' ? copyCheckers.get(env) : undefined;
  if (!checker) {
    checker = new Ownership(env ?? {}, null);
    if (env && typeof env === 'object') copyCheckers.set(env, checker);
  }
  return checker;
}
export function isCopyType(ty, env) {
  if (!ty) return true;
  return checkerFor(env).isCopy(ty);
}

// Whether a type contains a concurrency handle (sender, receiver, atomic, mutex, join
// handle, task, future). Cloning one of those is refcounted (cloneSender/cloneAtomic),
// not a plain data copy, so copy elision (compiler/ir/takes.js) must never replace it
// with a take. Same one-place rule as isCopyType.
export function hasConcurrencyHandle(ty, env) {
  if (!ty) return false;
  return checkerFor(env).containsConcurrencyHandle(ty);
}
