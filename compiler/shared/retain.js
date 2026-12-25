// WHO KEEPS A VALUE: one proof, two consumers.
//
// The question "does this callee keep the argument at parameter i" is asked by the emitter, which arms
// a free on the answer, and it must be asked by the checker too, which has to refuse a `borrowed`
// value handed to a callee that keeps it. Two answers to that question would drift, so the walk lives
// here and both sides call it.
//
// THE HOST IS THE ONLY THING THAT DIFFERS, and it is nine names: the type renderer and the four type
// predicates the walk reads, the two closed lists it consults, the key function, and the context
// helper. Everything else - the walk, its field mode, the pass-back proof, the escape summary and
// their memo - is here, unchanged, and a caller supplies the nine.
export function makeRetain(host) {
  const {
    KEEPS_NOTHING_STRING_BUILTINS, SUMMARY_DENY_REASONS, VEC_ELEM_SCALARS, VEC_METHODS,
    isVecTy, mentionsName, qkey, typeName, withCtx, nonRetainingCallee,
  } = host;
function nonRetainingBorrowParam(g, fnName, paramIdx, depth, seen, onlyField = null, decl) {
  return withCtx(g, fnName, () => nonRetainingBorrowParam0(g, fnName, paramIdx, depth, seen, onlyField, decl));
}
function nonRetainingBorrowParam0(g, fnName, paramIdx, depth, seen, onlyField = null, decl) {
  if (depth > 4) return false;
  // THE CALLER'S OWN VIEW OF THE DECLARATION, when it has one. The emitter has already resolved the
  // callee it is about to call, so looking the same name up again here is a second, weaker answer to a
  // question already answered: fnByName is keyed by the BARE name while fnTypes is keyed by Owner::name,
  // and a lookup done here can miss for reasons that have nothing to do with the callee. When the
  // caller passes what it holds, the proof answers about the callee it was asked about. `undefined`
  // means "I was given none" and the lookup below still runs for every other caller; `null` means
  // "I was given one and there is none".
  const fnDecl = decl !== undefined ? decl : g.fnByName?.get(fnName);
  // NO DECLARATION IS ITS OWN ANSWER. A miss used to return false, which is the same value the walk
  // returns when it read the body and found a store - so an absence wore the clothes of a judgement,
  // and every method in every program was silently refused as though its body had been walked. It is
  // counted under its own reason, so it appears in the gate's summary-deny line, and it returns null
  // rather than false so a caller can tell the two apart. Every caller arms a free only on `=== true`.
  if (!fnDecl) { summaryDeny(g, 'noDecl', `${fnName} @nonRetainingBorrowParam`); return null; }
  // A declaration that EXISTS but has no Ruu body - an extern, an async fn, a native - is a refusal,
  // not a miss, and its accounting stays where it was: the caller counts it. Only the absence has a
  // new answer, because only the absence was indistinguishable from a walked refusal.
  if (fnDecl.extern || fnDecl.isAsync || !fnDecl.body) return false;
  if ((fnDecl.requires ?? []).length || (fnDecl.ensures ?? []).length) return false;
  const sig = g.fnTypes?.get(fnName);
  // A METHOD'S PARAMETERS ARE THE RECEIVER'S AND THEN THE ARGUMENTS. fnTypes is keyed Owner::name and
  // its params[0] is `self`, while the caller counts arguments from zero, so the signature index is
  // the argument index plus one. fnDecl.params carries the same self first (declParams=self,s), so one
  // offset serves both. A plain function is unchanged.
  const compound = fnName.includes('::');
  const declIdx = compound ? paramIdx + 1 : paramIdx;
  const ptyRaw = sig?.params?.[declIdx]?.ty;
  // CLASSIFICATION LOOKS THROUGH THE REFERENCE; AUTHORISATION DOES NOT. A method's `s: string` arrives
  // in the signature as `ref string` - the callee borrows it - so the type test has to see the string
  // behind the ref, or every method is classified as not-a-string-parameter. That answers only "what
  // type is this". The question "may the caller free it" is answered by the walk below, which asks
  // whether the callee stores, returns or hands on the pointer; a callee that keeps nothing is the
  // only one that authorises a free. tests/method_arg_veto.test.js is what keeps the two apart.
  const pty = ptyRaw && ptyRaw.k === 'ref' ? ptyRaw.inner : ptyRaw;
  // A BY-VALUE STRING PARAMETER IS ASKED THE SAME QUESTION. The walk below is type-agnostic - it asks
  // whether the parameter is stored, returned or handed to something that could keep it - and the
  // `ref` gate in front of it was about which parameters the rule had been asked about, not about
  // what the walk can answer. A string parameter the callee only reads or copies keeps nothing, so a
  // temporary the caller built for that argument can be freed at the call site.
  const byValueString = !!pty && String(typeName(pty) ?? pty.name ?? '') === 'string';
  if (!byValueString && (!ptyRaw || ptyRaw.k !== 'ref' || !ptyRaw.inner || ptyRaw.inner.k !== 'named')) return false;
  // A struct parameter or a Vec parameter. The rest of this walk is type-agnostic: it asks whether
  // the parameter is stored, returned or handed to something that could keep it.
  const innerOk = byValueString || pty.kind === 'struct' || pty.name === 'Vec';
  if (!innerOk) return false;
  const pm = fnDecl.params[declIdx];
  if (!pm || !pm.name) return false;
  const key = fnName + ':' + paramIdx;
  // A call cycle assumes itself. The question is whether ANY path out of the callee stores or
  // returns the pointer, and a recursion is not a path out: it asks the same question again with
  // the same argument, so the answer cannot depend on it. Every other use in every body of the
  // cycle is still walked, so a store, a return or a hand-off deeper in the cycle still vetoes.
  // Field mode had this from the start; the plain mode refused, and that refusal is what kept
  // kitdraw::draw - which forwards `imgs` to a recursive draw_into - from clearing its borrow,
  // one 24-byte Vec block per redraw on the kitweb page.
  if (seen.has(key)) return true;
  seen.add(key);
  const isMut = byValueString ? false : !!ptyRaw.mut;
  const name = pm.name;
  let ok = true;
  // THE PASS-BACK ALIAS. `let t = idf(k)` binds a name to the parameter's own block: idf hands the
  // string straight back (passthroughArg with the string kind), so `t` and `k` are one allocation.
  // Every question this walk asks about `k` has to be asked about `t` too - a return, a store or a
  // hand-off of `t` keeps the block exactly as the same use of `k` would. Without this set the walk
  // sees a different name, finds no escape, and authorises a free of a block the callee kept.
  const alias = new Set();
  const handBack = new Set();
  const isP = (n) => n && n.type === 'Path' && n.segments && n.segments.length === 1
    && (n.segments[0] === name || alias.has(n.segments[0]));
  const rootsAtP = (t) => {
    let x = t;
    while (x && ['Index', 'Field', 'Paren'].includes(x.type)) x = x.object ?? x.expr;
    return isP(x);
  };
  const walk = (n) => {
    if (!ok || !n || typeof n !== 'object') return;
    // THE BINDING SITE OF A HAND-BACK. `let t = f(k)` where f returns its parameter: `t` is an alias
    // of `k`, and the call is marked so the hand-off branch lets it through. Only the init is walked;
    // the arguments are judged by the call branch, which skips the bare parameter itself.
    if (n.type === 'Let' && !n.pattern && typeof n.name === 'string' && n.init && n.init.type === 'Call'
      && Array.isArray(n.init.args) && n.init.args.some((a, i) => {
        const bare = a && a.type === 'Borrow' ? a.operand : a;
        return isP(bare) && passthroughArg(g, n.init, i, ['string']);
      })) {
      alias.add(n.name);
      handBack.add(n.init);
      walk(n.init);
      return;
    }
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    if (n.type === 'Assign' && rootsAtP(n.target)) {
      if (!isMut) { ok = false; return; }
      let x = n.target;
      while (x && x.type === 'Paren') x = x.expr;
      if (x && x.type === 'Index') { walk(n.value); return; }
      if (x && x.type === 'Field' && isP(x.object)) {
        let info = null;
        try { info = g.structInfo(pty.name); } catch { info = null; }
        const fty = info?.fields?.find((f) => f.name === x.name)?.ty;
        const rendered = String(typeName(fty) ?? fty?.name ?? '');
        const scalar = !!fty && ((fty.k === 'prim' && !/^(string|bytes)$/.test(rendered)) || fty.k === 'enum');
        if (!scalar && (onlyField === null || x.name === onlyField)) { ok = false; return; }
        walk(n.value); return;
      }
      ok = false; return;
    }
    if ((n.type === 'MethodCall' || n.type === 'Call') && n.object && rootsAtP(n.object) && VEC_METHODS.has(n.name)) {
      for (const a of n.args ?? []) walk(a);
      return;
    }
    if (n.type === 'Call' && n.callee && n.callee.type === 'Field' && rootsAtP(n.callee.object) && VEC_METHODS.has(n.callee.name)) {
      for (const a of n.args ?? []) walk(a);
      return;
    }
    // OPERATIONS THAT KEEP NOTHING OF A STRING ARGUMENT. len walks the bytes and returns a count;
    // print copies into stdout's buffer; a push into a Vec<string> copies the string into the
    // vector's slot, which is why the caller's block is orphaned rather than owned by the vector
    // (measured: the vector's drop frees its own copy). The list is closed on purpose - an operation
    // not named here still vetoes, so a callee this proof cannot answer for keeps its pin.
    if (byValueString) {
      const isPush = (n.type === 'MethodCall' && n.name === 'push')
        || (n.type === 'Call' && n.callee && n.callee.type === 'Field' && n.callee.name === 'push');
      if (isPush) {
        const recv = n.object ?? n.callee.object;
        // A `&mut Vec<string>` receiver renders with its reference, so the element test is made on the
        // type behind it: the push copies the string either way.
        const rt = String(typeName(recv?.ty) ?? recv?.ty?.name ?? '').replace(/^&(mut )?/, '');
        const args = n.args ?? [];
        // The receiver's type is often unresolved in this pass, so an empty render is not a refusal:
        // the pushed value is the by-value string parameter itself, and a Vec whose element is not a
        // string cannot be handed one.
        if ((rt === '' || /^Vec<string>$/.test(rt)) && args.length === 1 && isP(args[0])) return;
      }
      if (n.type === 'Call' && n.callee && n.callee.type === 'Path' && Array.isArray(n.callee.segments)
        && n.callee.segments.length === 1 && KEEPS_NOTHING_STRING_BUILTINS.has(n.callee.segments[0])
        && (n.args ?? []).some((a) => isP(a) || (a && a.type === 'Borrow' && isP(a.operand)))) return;
    }
    if (n.type === 'Call' && Array.isArray(n.args)) {
      const cp = n.callee;
      const cn = cp && cp.type === 'Path' && Array.isArray(cp.segments) ? qkey(g, cp.segments) : null;
      for (let i = 0; i < n.args.length; i++) {
        if (!ok) return;
        const a = n.args[i];
        const bare = a && a.type === 'Borrow' ? a.operand : a;
        if (isP(bare)) {
          // The whole borrow handed onward: only to a parameter this proof clears, recursively. The
          // ask goes through the summary so that one counter sees every forwarded-parameter site -
          // today the plain walk asks directly and the diagnostic is blind to all of them - and the
          // walk's depth and cycle set travel with it, so the answer is the same one it gave before.
          // A HAND-BACK IS NOT AN ESCAPE, when its result stays here. `let t = idf(k)` hands the
          // block to a callee that returns the same pointer and the binding takes it back: nothing
          // left the caller. It is allowed only at a binding site this walk then tracks as an alias
          // (handBack above), so a return, a store or a hand-off of `t` still vetoes, and
          // `return idf(k)` - which is not a binding site - still vetoes here.
          if (!(handBack.has(n) && passthroughArg(g, n, i, ['string']))) {
            if (!escapeSummary(g, n, i, onlyField, { depth, seen }).ok) { ok = false; return; }
          }
        } else if (onlyField !== null && a && a.type === 'Borrow' && a.operand && a.operand.type === 'Field' && isP(a.operand.object) && a.operand.name !== onlyField) {
          // a borrow of another field cannot touch the proven one
        } else if (onlyField !== null && a && a.type === 'Borrow' && a.operand && a.operand.type === 'Field' && isP(a.operand.object)) {
          if (!cn || !nonRetainingFieldBorrow(g, cn, i)) { ok = false; return; }
        } else if (a && a.type === 'Borrow' && mentionsName(name, a)) {
          // A borrow of a PART of the value - `&v[i]`, `&p.f` - hands out a pointer into the buffer
          // or into the block, which is as dangerous as the whole borrow and is cleared the same
          // way: only when the callee provably keeps nothing at that parameter. The walk is keyed
          // on the callee's parameter, so the element's own type is what the next step asks about.
          if (!rootsAtP(a.operand) || !cn || !nonRetainingBorrowParam(g, cn, i, depth + 1, seen, onlyField)) { ok = false; return; }
        }
        else walk(a);
      }
      return;
    }
    if ((n.type === 'Field' || n.type === 'Index') && rootsAtP(n)) return;
    if ((n.type === 'Borrow' || n.type === 'Closure') && mentionsName(name, n)) { ok = false; return; }
    // A COMPARISON IS A USE THAT KEEPS NOTHING. `m[i] == k` reads the parameter's bytes and returns a
    // bool: the block is exactly where it was, so a callee whose only mention of the parameter is a
    // comparison is not keeping it and the caller's temporary can be freed. The walk used to reach
    // the bare name through the generic recursion and veto it, which is why `find` - the first thing
    // every Map does with its key - leaked one block a call on main. Only the comparisons are here:
    // an arithmetic or a concat result is a NEW block whose ownership is a different question.
    if (n.type === 'Binary' && (n.op === '==' || n.op === '!=' || n.op === '<' || n.op === '>' || n.op === '<=' || n.op === '>=')) {
      for (const side of [n.left, n.right]) {
        if (isP(side)) continue;
        walk(side);
      }
      return;
    }
    if (isP(n)) { ok = false; return; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (v && typeof v === 'object') walk(v);
    }
  };
  walk(fnDecl.body);
  seen.delete(key);
  return ok;
}

// The memo for nonRetainingBorrowParam: whether (callee, param index) keeps nothing is a property
// of the callee, not of the call site, so it is computed once per function and param.
// A borrow of the proven field itself, handed to a callee: the callee's own parameter has to keep
// nothing and replace no aggregate field, which is the plain (whole-struct) proof on that parameter.
function nonRetainingFieldBorrow(g, fnName, i) {
  g._nonRetainCache ??= new Map();
  const ck = fnName + ':' + i;
  if (!g._nonRetainCache.has(ck)) g._nonRetainCache.set(ck, nonRetainingBorrowParam(g, fnName, i, 0, new Set()));
  return g._nonRetainCache.get(ck);
}

// Whole-struct borrow of a local whose ONE field is being returned: other fields may be replaced.
function borrowClearedForField(g, callNode, i, field) {
  const cp = callNode && callNode.callee;
  if (!cp || cp.type !== 'Path' || !Array.isArray(cp.segments)) return false;
  const key = qkey(g, cp.segments);
  if (!g.fnByName?.get(key)) return false;
  g._nonRetainCache ??= new Map();
  const ck = key + ':' + i + ':f:' + field;
  if (!g._nonRetainCache.has(ck)) g._nonRetainCache.set(ck, nonRetainingBorrowParam(g, key, i, 0, new Set(), field));
  return g._nonRetainCache.get(ck);
}

// A by-value aggregate argument is COPIED at the call site (maybeClone on the argument path clones
// every aggregate: shallow when the value is not aliased, deep when it is). The only shape that
// skips that copy is an $owned argument, which is the last use of a local and is moved instead.
// So passing `s` to `f(s)` hands the callee its own block and the caller keeps its own - the call is
// a READ of the local, not a transfer, and the local stays freeable at the end of its block.
// Proved behaviourally in tests/by_value_arg_copies.test.js: a callee that mutates its parameter
// leaves the caller's value alone for a local, a field read, an index read and an aggregate-alias
// binding.
//
// One rule learned while writing the rule above, and it applies to every free in this file: when two
// mechanisms could each explain a clean measurement, the clean measurement proves nothing about
// which one is doing the work - force each off in turn and compare against your model of the
// mechanism, and treat a result that stays clean when the model says it should not as the finding.
// That mismatch is how a second free arm for the same block was caught here before it shipped.
function byValueAggArg(g, callNode, i, site = null) {
  const cp = callNode && callNode.callee;
  if (!cp || cp.type !== 'Path' || !Array.isArray(cp.segments)) return false;
  const sig = g.fnTypes?.get(qkey(g, cp.segments));
  // NO SIGNATURE IS ITS OWN ANSWER. A callee this backend holds no signature for - a std native,
  // a builtin - is not a callee whose parameter is not an aggregate; the two used to return the
  // same false, so a proof that never had the information read exactly like a proof that looked
  // and said no. Counted under its own reason, and null rather than false so a caller can tell
  // them apart; every caller takes an ownership decision only on `=== true`.
  // THE NAME AND THE SITE. A census row that names only the callee cannot say which proof
  // declined, so every noSig row read as site-less while the noDecl rows named theirs - a split
  // that looked complete and was structurally not. The site is the caller's label, passed in
  // rather than looked up, because the caller is the only frame that knows which proof it is.
  if (!sig) { summaryDeny(g, 'noSig', site ? `${qkey(g, cp.segments)} @${site}` : qkey(g, cp.segments)); return null; }
  const t = sig.params?.[i]?.ty;
  if (!t) return false;
  if (t.k === 'named' && t.kind === 'struct') return true;
  if (t.k === 'array' || t.k === 'tuple') return true;
  return false;
}

// The same argument, but the callee hands it straight back: `fn keep(s: S) -> S { return s }`.
// The front end marks the argument $owned (the last use of the local, so the call site passes the
// block instead of copying it), but the callee never frees that parameter - passthroughParamReturn
// refuses a callee that drops it - and its return IS the parameter, so the block comes back
// unchanged. Nothing left the caller, and the scope-end free is safe. Without this, the $owned
// veto orphans the very block the callee returned, once per call.
// THE CALLEE THE COMPILER RESOLVED, not the one the source spells. A generic call's callee path is
// `idf` while the body the emitter builds is `idf<string>`, and fnByName holds only the instantiation:
// the summary asked for `idf`, found no body under that name, and answered "nothing to read" about a
// body it had already monomorphized. `target.fn` is the name the emitter uses, so it is the name the
// proof must use. Measured on the pair in tests/string_forward_generic: `fn via<T>(k: T) { let t =
// idf(k); }` leaked a block a call while its concrete twin was flat, for this reason alone.
function calleeKeyOf(g, callNode) {
  const t = callNode && callNode.target;
  if (t && typeof t.fn === 'string' && g.fnByName?.get(t.fn)) return t.fn;
  const cp = callNode && callNode.callee;
  if (!cp || cp.type !== 'Path' || !Array.isArray(cp.segments)) return null;
  return qkey(g, cp.segments);
}
function passthroughArg(g, callNode, i, kinds = ['struct', 'vec']) {
  const cp = callNode && callNode.callee;
  if (!cp || cp.type !== 'Path' || !Array.isArray(cp.segments)) return false;
  const key = calleeKeyOf(g, callNode) ?? qkey(g, cp.segments);
  const pt = passthroughParamReturn(g, declOrCount(g, key, 'passthroughParamReturn'), kinds);
  return !!pt && pt.index === i;
}

// STEP 1 OF THE RECEIVER DESIGN: the escape summary, recorded and counted but not yet consumed.
// The proof that an argument cannot leave a callee is a body walk (nonRetainingBorrowParam). It is
// asked today only for a free function named by a path. A method call and a call through a closure
// stored in a field are never asked at all, so both are assumed retaining and the value leaks. The
// summary is where that proof will be stored per callee, so every call shape can ask the same
// question of the same body - and so a caller can report WHY a site fell back to deny instead of
// denying silently. Nothing consumes it yet: borrowClearedAt returns exactly what it returned
// before this block existed, and the counter is a diagnostic, not a rule.
//
// Three ways a summary can fail to exist, and each must deny once a call shape starts consuming it:
//   noBody        no Ruu body to read (a builtin, a native) - the table is the only route
//   ambiguous     the bare name resolves to more than one module's body, so a summary would be a
//                 guess about which body is emitted
//   fieldCallable the callable is a value stored in a field - `(m.hash)(k)` - not a function name,
//                 so there is no body to key a summary to at all
//   noDecl        the callee was never found in fnByName, so the walk never ran at all: an absence,
//                 not a refusal. Counted separately so a program whose proofs never reached their
//                 subject is visible in the gate output instead of reading as "walked and refused".
//   noSig         the callee is not a user function this backend holds a signature for - a std
//                 native, a builtin - so the proof has no parameter table to ask about. Distinct
//                 from a refusal: the answer is "I have no information", not "it keeps nothing".
function summaryDeny(g, reason, subject) {
  (g._summaryDeny ??= { noBody: 0, ambiguous: 0, fieldCallable: 0, retains: 0, noDecl: 0, noSig: 0 })[reason] += 1;
  // THE SUBJECT OF THE DENY, when the caller knows it. A count says how often a proof declined; the
  // NAME says whether it declined about a std native - a correct absence a table could cover - or
  // about a user function, which would be a bug. Its own switch, so a shipping build pays nothing.
  if (subject != null && process.env.RUU_DBG_SUMMARY_SUBJECTS) {
    process.stderr.write(`summary-subject ${reason} ${subject}\n`);
  }
}
// One line, printed only when RUU_DBG_SUMMARY is set. A summary that denies everywhere and a
// summary that works look identical from the outside without this, and only a leak number would
// ever tell them apart.
// THE DECLARATION A CALLER IS ABOUT TO HAND A PROOF, counted at the lookup that missed it. The
// proofs receive the declaration and cannot name it, so the caller - which holds the name - records
// the subject. One count per miss, with the name attached, which is what turns "242 noDecl" into
// "these thirty names account for most of it".
function declOrCount(g, name, site) {
  const d = name == null ? undefined : g.fnByName?.get(name);
  if (!d) summaryDeny(g, 'noDecl', site ? `${name ?? '(none)'} @${site}` : (name ?? null));
  return d;
}
function summaryDenyLine(g) {
  const c = g._summaryDeny;
  return 'summary-deny ' + SUMMARY_DENY_REASONS.map((r) => r + '=' + (c?.[r] ?? 0)).join(' ');
}
// How many distinct module-qualified bodies carry this bare name. A bare name two modules both
// define is the case qkey guesses at; the summary must not inherit the guess.
function bareNameCount(g, bare) {
  if (!g._bareCount) {
    g._bareCount = new Map();
    for (const k of g.fnByName?.keys() ?? []) {
      const b = k.includes('::') ? k.slice(k.lastIndexOf('::') + 2) : k;
      g._bareCount.set(b, (g._bareCount.get(b) ?? 0) + 1);
    }
  }
  return g._bareCount.get(bare) ?? 0;
}
// What a call's callee expression is, as far as a summary key is concerned. A method call is its own
// node (MethodCall, with .object and .name) and is not one of these; a closure held in a field
// arrives as a Call whose callee is a Field, which is the shape that has no name to key on.
function calleeShape(callNode) {
  let c = callNode && callNode.callee;
  while (c && (c.type === 'Paren' || c.type === 'Group')) c = c.expr ?? c.expression ?? c.operand;
  if (!c) return 'none';
  if (c.type === 'Path' && Array.isArray(c.segments)) return 'path';
  if (c.type === 'Field') return 'field';
  return c.type;
}
// The summary for one (callee, slot). `ok` is today's answer from the existing walk, so a caller can
// be moved onto this function without changing what the compiler emits.
function escapeSummary(g, callNode, i, onlyField = null, ctx = null) {
  const shape = calleeShape(callNode);
  if (shape === 'field') { summaryDeny(g, 'fieldCallable'); return { ok: false, reason: 'fieldCallable' }; }
  if (shape !== 'path') { summaryDeny(g, 'noBody'); return { ok: false, reason: 'noBody' }; }
  const segs = callNode.callee.segments;
  const key = calleeKeyOf(g, callNode) ?? qkey(g, segs);
  // One count per site, from the resolver rather than from a second look at the name table: qkey
  // sets this when a bare name has two owners, and the site that asked is the one that denied.
  if (g._qkeyAmbiguous) {
    g._qkeyAmbiguous = false;
    summaryDeny(g, 'ambiguous');
    // The site, not just the count: a bare name with two owners means the old guess decided which
    // body was read, so every program that prints this line is a program whose compilation the guess
    // was silently in charge of. One pass over the corpus answers "which programs depended on it"
    // without building each of them twice.
    if (process.env.RUU_DBG_SUMMARY) process.stderr.write(`summary-ambiguous ${g._srcFile ?? '?'} ${g._ctx?.[g._ctx.length - 1] ?? '?'} ${key}\n`);
  }
  // A builtin has no Ruu body to read, so it can clear the veto only through the non-retaining
  // table, which states the emitter fact instead. The default stays deny: no row, no clearing.
  if (!g.fnByName?.get(key)) { summaryDeny(g, 'noBody'); return { ok: !!nonRetainingCallee(key), reason: 'noBody' }; }
  // Inside the walk the ask carries the walk's own depth and cycle set, so the predicate and its
  // limits are the same ones the direct recursive call used and the answer cannot move. A site asked
  // from the emitter has no context and goes through the cache at depth 0.
  if (ctx) {
    const ok = nonRetainingBorrowParam(g, key, i, ctx.depth + 1, ctx.seen, onlyField);
    // `null` is "there is no declaration to read", which is not the walk saying no: counting it as a
    // refusal here is what made an absence look like a judgement one level up from where it happened.
    if (ok === false) summaryDeny(g, 'retains');
    return { ok: !!ok, reason: ok === null ? 'noDecl' : (ok ? 'walk' : 'retains') };
  }
  g._nonRetainCache ??= new Map();
  const ck = key + ':' + i + (onlyField ? ':' + onlyField : '');
  if (!g._nonRetainCache.has(ck)) g._nonRetainCache.set(ck, nonRetainingBorrowParam(g, key, i, 0, new Set(), onlyField));
  const ok = g._nonRetainCache.get(ck);
  if (!ok) summaryDeny(g, 'retains');
  return { ok, reason: ok ? 'walk' : 'retains' };
}
function borrowClearedAt(g, callNode, i) {
  return escapeSummary(g, callNode, i).ok;
}
function passthroughParamReturn(g, fnDecl, kinds = ['struct', 'vec']) {
  // The declaration is handed in by the caller; a miss there is an absence, not a callee that
  // returns something other than a parameter. Counted under its own reason.
  if (!fnDecl) return null; // the caller counted it, with the name
  if (fnDecl.extern || fnDecl.isAsync || fnDecl.kind === 'method') return null;
  if (!fnDecl.body || fnDecl.body.type !== 'Block') return null;
  if ((fnDecl.requires ?? []).length || (fnDecl.ensures ?? []).length) return null;
  const sig = g.fnTypes?.get(fnDecl.name);
  if (!sig) { summaryDeny(g, 'noSig', fnDecl.name); return null; }
  const rets = [];
  const collect = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) collect(x); return; }
    if (n.type === 'Closure' || n.type === 'Fn') return;
    if (n.type === 'Return') { rets.push(n); return; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (v && typeof v === 'object') collect(v);
    }
  };
  collect(fnDecl.body);
  if (!rets.length) return null;
  let idx = -1, name = null;
  for (const r of rets) {
    const v = r.value;
    if (!v || v.type !== 'Path' || !Array.isArray(v.segments) || v.segments.length !== 1) return null;
    const pn = v.segments[0];
    const i = (fnDecl.params ?? []).findIndex((pm) => pm && pm.name === pn);
    if (i < 0) return null;
    if (idx === -1) { idx = i; name = pn; } else if (idx !== i) return null;
  }
  const pty = sig.params?.[idx]?.ty;
  if (!pty) return null;
  // Each aggregate keeps its own free emitter on the caller's side: a struct block is ruu_rt_free plus
  // its field blocks, a Vec is vec_free over the header and its buffer. Only a Vec of scalars is taken
  // here, because that is the shape whose whole value is one vec_free; a Vec of aggregates would need
  // the deep emitter and a proof this rule does not carry.
  let kind = null;
  if (pty.k === 'named' && pty.kind === 'struct') kind = 'struct';
  else if (isVecTy(pty)) {
    const el = g.vecElemOf(pty);
    if (!el || !VEC_ELEM_SCALARS.has(typeName(el))) return null;
    kind = 'vec';
  } else if (pty.k === 'prim' && String(pty.name) === 'string') kind = 'string';
  if (!kind || !kinds.includes(kind)) return null;
  if (sig.dropStructParams && sig.dropStructParams.has(idx)) return null;
  if (!paramOnlyRead(g, fnDecl, name)) return null;
  return { index: idx, kind, tyName: pty.name };
}

// The parameter may be read through a field or an index and returned, and nothing else. A borrow
// hands the block out for longer than the call, a closure can capture it, and any other use of the
// bare name (an argument, a literal field, an assignment) is a transfer this proof cannot follow.
function paramOnlyRead(g, fnDecl, name) {
  let ok = true;
  const seen = new Set();
  const isP = (n) => n && n.type === 'Path' && n.segments && n.segments.length === 1 && n.segments[0] === name;
  const walk = (n) => {
    if (!ok || !n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    if (n.type === 'Closure' || n.type === 'Fn') { ok = false; return; }
    if (n.type === 'Return') { if (!isP(n.value)) ok = false; return; }
    if (n.type === 'Borrow') { ok = false; return; }
    if (n.type === 'Field' && isP(n.object)) return;
    if (n.type === 'Index' && isP(n.object)) {
      for (const [k, v] of Object.entries(n)) {
        if (k === 'object' || k === 'ty' || k === 'resolved') continue;
        walk(v);
      }
      return;
    }
    if (isP(n)) { ok = false; return; }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc' || k === 'line' || k === 'col') continue;
      if (v && typeof v === 'object') walk(v);
    }
  };
  walk(fnDecl.body);
  return ok;
}
  return {
    nonRetainingBorrowParam,
    nonRetainingBorrowParam0,
    nonRetainingFieldBorrow,
    borrowClearedForField,
    byValueAggArg,
    calleeKeyOf,
    passthroughArg,
    summaryDeny,
    declOrCount,
    summaryDenyLine,
    bareNameCount,
    calleeShape,
    escapeSummary,
    borrowClearedAt,
    passthroughParamReturn,
    paramOnlyRead,
  };
}

// ---- THE PURE HELPERS THE WALK READS, here so a second consumer does not have to copy them --------
// These are type-level questions and literal tables, not the graph: a renderer, three predicates and
// two closed lists. They moved out of the backend with the walk because the checker needs the same
// answers, and a copy on each side is how two answers to one question start to differ.
export function typeName(t) {
  if (!t) return null;
  if (t.k === 'prim') return t.name;
  return null;
}

export function parseInstanceName(name) {
  const open = String(name).indexOf('<');
  if (open < 0) return { base: name, args: [] };
  const inner = String(name).slice(open + 1, -1);
  const args = [];
  let depth = 0, cur = '';
  for (const ch of inner) {
    if (ch === '<' || ch === '(') depth++;
    if (ch === '>' || ch === ')') depth--;
    if (ch === ',' && depth === 0) { args.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) args.push(cur.trim());
  return { base: String(name).slice(0, open), args };
}

export function mentionsName(name, node, opts = {}) {
  const skipNested = !!opts.skipNestedLoops;
  const seen = new Set();
  const walk = (n) => {
    if (n === null || n === undefined) return false;
    if (skipNested && n && typeof n === 'object' && !Array.isArray(n) && n !== node && (n.type === 'While' || n.type === 'Loop' || n.type === 'For')) return false;
    if (typeof n === 'string') return n === name;
    if (typeof n !== 'object' || seen.has(n)) return false;
    seen.add(n);
    if (Array.isArray(n)) return n.some(walk);
    for (const [k, v] of Object.entries(n)) {
      if (k === 'ty' || k === 'resolved' || k === 'loc') continue;
      if (walk(v)) return true;
    }
    return false;
  };
  return walk(node);
}

export function withCtx(g, name, f) {
  (g._ctx ??= []).push(name);
  try { return f(); } finally { g._ctx.pop(); }
}

export const VEC_METHODS = new Set(['push', 'len', 'is_empty', 'get', 'pop', 'contains_int', 'index_of_int']);

export const VEC_ELEM_SCALARS = new Set(['int8', 'int16', 'int32', 'int64', 'uint8', 'uint16', 'uint32', 'uint64', 'float32', 'float64', 'bool']);

export const isVecTy = (t) => !!t && t.k === 'named' && parseInstanceName(t.name).base === 'Vec';
