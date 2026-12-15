# Ownership on the return path

**What this page is.** A decision page. It fixes the vocabulary and the decisions for one question that
three items keep arriving at from three directions: the reassigned local that is returned, the returned
struct whose fields nobody drops, and the value that leaves a container it was moved out of. It is not an
implementation and not a survey of the compiler; it names what the rule has to decide, what the code does
today at each decision, and what would prove a change.

## The question

When a value leaves a function, who frees what the leaving value does not carry?

The caller receives one block. Whatever else the frame held has no owner the moment the frame ends: the
local the value was read out of, the container whose field was moved into the return, the block a
reassigned local replaced. Today nothing names those, so they leak. The leak is not a missing free in one
place; it is a missing owner at an edge, and that is why three items describe it three ways.

## The three edges, as they are today

All three converge on `retValue` (`compiler/backend/llvm.js`, read at origin/main 8994fae2):

- `return e` reaches it directly.
- A block tail reaches it from `body()` (`llvm.js:7454`), which evaluates the tail and calls
  `retValue(v, block.tail)`. A tail is not a special case for ownership; it is a `return` written without
  the keyword.
- `?` on a `Result` reaches it from the `Try` case (`llvm.js:9790`). The `Err` arm calls `retValue(v, e)`
  on purpose, so that the leaving value runs the postconditions, the shield wipes and the exit frees
  rather than a bare `ret` skipping all three.

So the decision lives in one function, and the three callers differ only in what they hand it: a `Path`
(a name), a `Field` (a read out of a container), or an arbitrary expression whose value may be a
temporary with no name at all.

What `retValue` already decides, in this order: clone a `dyn` value; clone an `aliased` aggregate unless
`passthroughParamReturn` names exactly this parameter; coerce to the return type; wipe shields; check
ensures; `emitExitFrees(0)`; `ret`. The order is load-bearing. The exit frees run after the leaving value
is in a register, so any free that reaches the leaving value's own block hands the caller a freed block.
Every rule below has to survive that fact.

## The six decisions

### 1. What counts as leaving

**Decision.** One edge or three? The three sites above are one exit path today, so the rule is one rule
with three inputs, not three rules that must be kept in step by hand.

**Today.** They converge by construction, and `Try` says so in a comment. What differs is the shape of
the expression, and the proofs in this file are all shape-shaped (`Path`, `Field`, `Call`, `StructLit`).

**What the rule must say.** A value leaves when it reaches `retValue`, whatever brought it there. Any
proof that asks "is this a return" instead of "is this the leaving value" will disagree with the other
two edges eventually.

**What proves it.** The same program written three ways (a `return`, a tail, a `?`) has to produce the
same free list. That is a fixture with three arms, not three fixtures.

### 2. Whose is the value

**Decision.** Was the leaving value built in this frame, or read out of something that also continues to
exist?

**Today.** Two proofs answer it, both about a named local: `proveReturnedLocal` (a local bound once to a
proven-fresh value and never handed out) and `proveReturnedField` (a field of such a local, field
granular, where other fields may be replaced freely because only this one leaves). A temporary has
neither proof and does not need one: nothing else can name it. A value read out of a parameter or out of
a borrowed place is not this frame's to free at all.

**What the rule must say.** Only the first kind may be freed on the way out. The second kind is a copy at
best and an alias at worst, and the existing clone rules already make that distinction at the point of
the read rather than at the return.

**What proves it.** A fixture pair: the built value goes flat, the read-out value still answers correctly
and is not freed by the callee. The second is the control that can fail.

**Measured, so this decision is a record rather than a proposal (16 Dec).** `a_flat` is the built value
going flat: 6.00 blocks / 304.0 B a call before the call-site free, 3.00 / 152.0 after it, at n=200 and
n=400, host x86_64, LLVM, the tree's own counter, MALLOC_PERTURB_=170. `b_after_use` is the read-out
value answering correctly and not being freed by the callee: 3.00 / 152.0 before and after, acc 39,800
and 159,600 exact. The remaining 3.00 in `a_flat` is the clone, which the callee frees, and the two rows
are the same number with different causes: the allocation counts separate them (2,410 at n=400 for
`a_flat`, 1,210 for the moved-local control).

### 3. What the value carries

**Decision.** The free list is the type's owned fields, or the fields some assignment mentioned?

**Today.** Both exist. `ownedStructFieldFreesFromType` builds the list from the struct definition and is
what the callee's `dropStructParams` push uses; `ownedStructFieldFrees` builds it from a literal's own
field nodes, which is what the Let site uses when the proof came from a literal. The two disagree for a
field the body assigned after the literal was built, and that disagreement is where a partial free
happens: the block is freed and the field's block is orphaned, which reads as a clean row at one block
per call and as a leak at two.

**What the rule must say.** The list comes from wherever the blocks were allocated, and the commit says
which. A free list that is right for one return path and wrong for another is worse than none, because it
looks fixed.

**What proves it.** A fixture whose returned struct has a field assigned after the literal, measured at
two sizes. One size cannot tell a partial free from a complete one.

### 4. What the container keeps

**Decision.** When a field is moved out of a container and returned, what is left in the container?

**Today.** The container keeps its block, and the moved field's block becomes the caller's. Nothing
records that, so the container's block-end free frees the field slot it no longer owns (double free) or
the field is never freed at all (leak), depending on which list the container's free was built from.
`movedOutOf` exists for the Let site and removes the moved index from the free list; the return path does
not consult it.

**What the rule must say.** A move out of a container is a transfer recorded at the move, not inferred at
the free. The container's free list is the type's fields minus the ones this frame moved out, and the
moved field's owner is whoever received it.

**What proves it.** A fixture where the container is also freed at block end, with exactly one free of
the container's block and exactly one of the field's, and a read-back of both values.

**Answered from the IR on 16 Dec, and the answer was neither of the two this page allowed.** On the f1e
shape (`let o = Outer { inner: mkInner(i) }; return o.inner;`) the callee emits ZERO frees: no record
frees the container's block, and none frees the field's. But the field's block does not stay in the
container either. The return value IS that block: `%t43 = load ptr, ptr %t42` off the container's slot,
`ret ptr %t43`. So the correction here is not a list, it is the ownership split: the container's block
and the field's block have different owners the moment the field is moved out, and "what the container
keeps" is a question about the container's block only. The field's block leaves, and the caller owns it.

Measured on that shape at n=200 and n=400: 3.00 blocks / 40.0 B a call, and the 40 bytes are three
owners, by arithmetic on the IR (8 + 16 + 16): the container's block, 8 B, the only part a return-path
rule owns; a stranded call result at the field store, 16 B, which is a separate item and the same rule
one site over (`todo-01M9MSXNE61JCEDZDR4ADWYCMP`); and the returned field block, 16 B, the caller's to
free, which the caller does not. A free at the callee exit would be wrong here, because the value that
leaves is that block, so decision 6 applies to decision 4 directly. This page allowed two answers and
reality gave a third; the page was a hypothesis and this is the edit.

### 5. What a reassigned local means

**Decision.** `out = ops; return out;` Two owners, one name. Which value leaves?

**Today.** `markFreeLets` refuses a reassigned local a free at all: every Let rule there is gated on
`!assignsName(...)`. That is not a bug in the walk, it is the walk declining a question it cannot answer
with one name. The one rule that does reach a reassigned local is `st.varOwnFields`, which frees what
each assignment replaces, field by field, and never reaches the value the local holds at the return.

**What the rule must say.** The value `out` replaced is dead at the assignment and is freed there; the
value `out` holds at the return leaves. Those are two different owners at two different points in the
same block, and a rule that treats the name as one owner will either leak the replaced value or free the
returned one.

**What proves it.** A fixture that returns a reassigned local of a struct with array fields, where the
replaced value is also observable (a counter of frees, or a read-back through the caller), at two sizes.
`dict_operands` is this shape.

### 6. What must not happen

**Decision.** The leaving value must not be freed on its way out.

**Today.** Three separate things prevent it and none of them is named as one rule: the passthrough proof
in `retValue`, the `aliased` clone, and the `borrowedLocals` skip in `emitExitFrees`. Each is a local
answer to "not this block".

**What the rule must say.** `emitExitFrees` runs after the leaving value is in a register. Whatever the
rule adds must either remove the leaving value's own block from the exit free list or prove the leaving
value is a copy. A count cannot tell the difference between "freed once, correctly" and "freed once, then
handed to the caller".

**What proves it.** A read-back under a scribbling allocator, not a block count. The count proves a block
was freed; it says nothing about whether the caller can still read it.

## What it would close

- The reassigned local that is returned (`dict_operands`): decision 5, plus the exit-free question in 6.
- The returned struct whose fields nobody drops (`f1c`, `f1d`, `f1e`, branch `tests/callee-return-field`):
  decisions 2 and 3. Measured there at two sizes and not re-measured for this page: f1c 2.00 blocks /
  32.00 B a call, f1d 1.00 / 16.00, f1e 3.00 / 40.00, and with a string payload 3.00 / 37.00,
  2.00 / 21.00, 4.00 / 53.00.
- The value that leaves a container: decision 4, which is the one decision with no code today at all.

## What is settled now, and what it leaves open

The f1e question is answered: nothing frees the container's field block at the callee exit, and the
field block is not the container's to free because it leaves. What that leaves open is smaller and
sharper than the question it replaces:

- The container's own block has no owner at the exit on that shape. That is the part a return-path rule
  would own, and it is 8 bytes on f1e, which means a fixture for it has to count blocks rather than bytes
  to be believed.
- The stranded call result at a field store is not this page's rule. It is the same rule one site over
  (a clone was made and the original is named by nothing), with the same freshness proof and the same
  emission point relative to the consumer, so it belongs in the same commit as the call-site free rather
  than in a return-path rule.
