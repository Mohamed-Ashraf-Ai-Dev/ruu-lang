# Ownership claims

**What this page is.** One rule and an open register. The rule says where an ownership fact may come
from. The register lists every case where a change took it from somewhere else, what the break looked
like from outside, and the one line that would have prevented it. The register is not closed: a new
entry is expected, and an entry with a measured symptom is worth more than one without.

There are five entries so far, and they are five independent changes by different hands over two days.
Every one of them inferred an ownership fact from the syntax that wrote it instead of asking what the
value is. Five is no longer a coincidence, it is a habit, and this page exists to break it.

## The rule

**An ownership fact is a property of the value and of the callee. It is never a property of the syntax
that wrote it.**

Two questions answer every "may this be freed" decision in the backend:

* **the value** - where did these bytes come from? A block this frame allocated, a block the callee
  allocated and handed over, a literal in the program's own data, a borrow of somebody else's block.
* **the callee** - what does the function being called do with what it is given, and whose is what it
  returns?

Neither question is answered by the statement's shape. "A store happened" is not provenance. "A closure
was written at this argument" is not a callee property. "An assignment happened" is not a statement
about what the slot already held. Each of those reads as reasonable, each is cheap to write, and each
is a claim about the act rather than about the value - which is why they are all in the register below.

A veto is the safe direction. When the value's provenance or the callee's behaviour cannot be decided,
the free is not emitted and the shape leaks: a leak is a number, a wrong free is a crash, a dangling
pointer, or a wrong answer a long way from the site. Every entry below is what happens when the code
chose the other direction on a guess.

## The register

### 1. The string-field store flag, taken from the act of storing

`df5df416` - *llvm: a string field's ownership flag comes from the value, not from the store.*

**The claim.** The store arm keeps one flag per string field saying the field holds a heap block this
block owns, so a later store may free the copy it replaces. It set that flag to 1 after any store.

**The symptom.** A six-line program that stores two literals into one string field exits 134 in
`munmap_chunk(): invalid pointer`; the gate fixture `examples/leak/field_literal_store.ruu` exits 139 on
the store arm alone. A literal's bytes are the program's own data, so the second store freed memory the
program does not own.

**The line that would have prevented it.** Take the flag from the value rather than setting it in the
store: `store i32 ${valueFresh ? 1 : 0}`, the same freshness mark the own-flag beside it already uses
for the same question.

**Why nothing caught it.** 48 of 48 leak-gate rows were green over that crash, because no fixture stored
a literal into a string field twice. The fixture is now row 49, and it exits non-zero rather than
measuring when the flag goes back to being a claim about nothing.

### 2. The inline callback closure, marked owner because of where it was written

`f936cb9d` - *llvm: a host-handed callback string is freed by the closure that receives it.*

**The claim.** A closure written inline at a `fn(string) ...` parameter owns its string parameter,
because the host allocates that block in the program's heap and keeps nothing.

**The symptom.** `free(): invalid pointer` on llvm and wasm in `tests/stdruu/colls_iter2.ruu:139` and in
`stdruu colls_ext`; the interpreter and js pass. `iter::sorted_by(vec_of_strings, |a: string, b: string|
...)` hands its comparator a string the iterator BORROWS from the collection it is walking, and the
closure freed it. The closure's body is generated at the call, but the callee is a Ruu function, so the
premise of the claim was false.

**The line that would have prevented it.** Ask the same question of the callee that the binding path
(`closureOnlyAtCallbackArgs`) already asked: `decl.extern && decl.extern.abi === 'js'`. `6781ee05` adds
that test to the inline path and to the warning beside it.

**Why it survived a reading.** The binding path had the extern test and the inline path did not, four
lines apart in the same argument loop. One question, two callers, two different answers - the same shape
as entry 3.

### 3. The exit free that did not ask the flag

`2cd91499` - *llvm: one predicate for freeing an owned slot, asked by both paths that free one.*

**The claim.** The reassigned-string store path asked the ownership flag before freeing what it
replaced. The early-exit free path loaded the slot and called `ruu_rt_free` unconditionally.

**The symptom.** `fn f(p: string) -> int64 { var s: string = "abc"; s = p; return 1; }` called three
times aborts in `free(): invalid pointer` with no output at all; where the allocator does not catch it,
the callee frees the caller's block and the caller is left holding a dangling string.

**The line that would have prevented it.** One predicate, `emitOwnedSlotFree(slot, f, site)`, asked by
both paths that free a slot: a slot with no ownership flag owns what it holds on every path that
reaches it, and a slot with a flag owns it only when the flag says so. The emitted IR carries the site
name, so a reader can see which path decided.

### 4. The exit free for an assigned local, abandoned before it was committed

**Not a commit.** The attempt was built and measured: exit 134 on the stored-once control and exit 139
on two further shapes, all three the same `free(): invalid pointer`. It was thrown away before it was
committed, and the record of it is the message of `df5df416`, which names it as the rejected shape and
gives the reason.

**The claim it made.** That an assigned local owns what it held at the end of the block, because an
assignment had happened.

**The line that would have prevented it.** The same one as entry 3: the question is whether the slot
owns what it holds, and the answer comes from the value's provenance, not from the fact that something
was assigned.

**Why it is in the register.** It is the only entry that never reached a branch, and that is the point
of writing it down: the rule can catch a claim while it is being written, not only after a lane goes
red. An entry that says "this one was caught at the point of writing" is what a register of shipped
mistakes cannot show.

### 5. The element walk that accepted one initializer because a comment said so

`76d98ab3` - *llvm: a Vec::from([...]) literal's elements are the Vec's to free.*

**The claim.** `isFreshVecInit` accepted a `Vec::new()` initializer and nothing else, because its own
comment said a `Vec::from([...])` "would put the literal's elements into the outer Vec, and those it does
not own". The element-free proof was gated on that predicate, so a Vec built from an array literal was
dropped with a plain free and every element block leaked.

**The symptom.** 2.00 blocks / 32 B per iteration, and a control that proved it: the same two elements
pushed into a `Vec::new()` were flat while the `from()` version grew. A wider, correct predicate sat
unused elsewhere in the same file.

**The line that would have prevented it.** Ask what the initializer handed over instead of which
constructor wrote it: `from()` copies the slots, so the elements are the Vec's to free.

**Why it is entry 5.** The comment was wrong, it was never tested, and it carried the authority of a
design decision while being a guess. See the section on comments below.

## Before you write an ownership claim
Find the fact you are guessing at, and check whether the code already computes it. Three times in this
register the answer was that it did:

* the store already had a freshness mark beside the flag it was setting (`valueFresh`);
* the argument loop already had the callee's declaration and the extern test that reads it;
* the store path already had the predicate that answers "does this slot own what it holds".

In each case the mistake was not a missing fact. It was a second, cheaper answer to a question the file
had already answered - written in a different place, four lines away or one path away, where nothing
made the two answers meet. When you add a claim, look for the existing answer first, and if there are
two callers of one question, make them call one predicate.

## And when a comment explains why a narrow check is safe

Treat that comment as a claim, and give it the same proof the check gets. A comment is the one place in
the tree where a guess never has to fail: it is not compiled, not run, and not compared against
anything, so a wrong sentence in one can keep a wrong predicate alive for months with an air of
authority. Entry 5 is exactly that - a predicate narrowed to `Vec::new()` because a comment said
`Vec::from([...])` would not own the literal's elements, which was false, while a wider and correct
predicate sat unused elsewhere in the same file.

So when a comment gives a reason, ask what measurement would falsify it, and take that measurement. If
the reason cannot be measured, say so in the comment rather than letting it read as settled.
