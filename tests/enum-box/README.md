# The enum box: one construction site, one clone site, twelve fixtures

Every enum construction in a Ruu program allocates a box, and on `de424013` nothing frees it. That is
one line of this file's table and it is the whole item: `let e: E = E::A;` in a loop reads
**2.00 blocks / 16.00 B per iteration**, and `let e: P = P::A(i)` reads **1.00 block / 16.00 B**, with
no call, no container and no callee involved. The five positions below are how the same two sites show
up in the shapes people write; they are not five reasons.

## How every number here was measured

Host x86_64, `--backend=llvm`, release, `--cap=args`, two sizes (n=2000 and n=4000), the slope is
`(4000 - 2000) / 2000`, and the counter is `tools/leak/mtrack_live.c` preloaded over the binary. Every
program printed `acc 2000` at n=2000 and `acc 4000` at n=4000, so a row that stopped iterating cannot
read as a clean one. The size histogram in the same runs names the block: the unit rows add 8-byte
blocks and the payload rows add 16-byte blocks, which is the box and nothing else.

    node bin/ruu.js build tests/enum-box/unit_field_init.ruu --backend=llvm --out=/tmp/eb1 --cap=args
    cc -shared -fPIC -O1 -o /tmp/mtrack.so tools/leak/mtrack_live.c -ldl
    LD_PRELOAD=/tmp/mtrack.so /tmp/eb1/program 2000
    LD_PRELOAD=/tmp/mtrack.so /tmp/eb1/program 4000

## The twelve rows on `de424013`

| fixture | n=2000 blocks / B | n=4000 blocks / B | before the box free | after it | `ruuh_clone_enum` calls |
| --- | --- | --- | --- | --- | --- |
| `unit_plain_local.ruu` | 4,007 / 36,226 | 8,007 / 68,226 | 2.00 blocks / 16.00 B | 1.00 / 8.00 | 1 |
| `unit_field_init.ruu` | 4,007 / 36,226 | 8,007 / 68,226 | 2.00 / 16.00 | 2.00 / 16.00 | 1 |
| `unit_call_arg.ruu` | 4,007 / 36,226 | 8,007 / 68,226 | 2.00 / 16.00 | 2.00 / 16.00 | 1 |
| `unit_vec_push.ruu` | 2,007 / 20,226 | 4,007 / 36,226 | 1.00 / 8.00 | 1.00 / 8.00 | 0 |
| `unit_return_let.ruu` | 4,007 / 36,226 | 8,007 / 68,226 | 2.00 / 16.00 | 1.00 / 8.00 | 1 |
| `unit_if_let.ruu` | 4,007 / 36,226 | 8,007 / 68,226 | 2.00 / 16.00 | 1.00 / 8.00 | 1 |
| `payload_plain_local.ruu` | 2,007 / 36,226 | 4,007 / 68,226 | 1.00 / 16.00 | 0.00 / 0.00 | 0 |
| `payload_field_init.ruu` | 2,007 / 36,226 | 4,007 / 68,226 | 1.00 / 16.00 | 1.00 / 16.00 | 0 |
| `payload_call_arg.ruu` | 2,007 / 36,226 | 4,007 / 68,226 | 1.00 / 16.00 | 1.00 / 16.00 | 0 |
| `payload_vec_push.ruu` | 2,007 / 36,226 | 4,007 / 68,226 | 1.00 / 16.00 | 1.00 / 16.00 | 0 |
| `payload_return_let.ruu` | 4,007 / 68,226 | 8,007 / 132,226 | 2.00 / 32.00 | 1.00 / 16.00 | 1 |
| `payload_if_let.ruu` | 4,007 / 68,226 | 8,007 / 132,226 | 2.00 / 32.00 | 1.00 / 16.00 | 1 |

The "after it" column is the box-free commit's reading: an enum local's box is freed at the end of its
block for any enum, not only a Result built by its constructor, and it moves the three binding rows and
both controls - `payload_plain_local` to 0.00 / 0.00, which is the line that says what the rule does.
The three rows that do not move are the ones that are not bindings: a field initialiser, a call argument
and a Vec push put the box somewhere a local does not own, and they need their own owners. They are
pinned at their before numbers so whoever writes those rules sees these rows move. A row moves in the
commit that moves it, and that commit says which row moved, from what to what, and on which fixture.

## The field that holds the box

A struct field whose literal value is a construction owns that box: the construction allocated it in this
block, nothing else can reference it, and the checker refuses any later read of a moved value. So the
struct's drop frees the variant's payload from the tag table and then the box. That moved both field rows
again - `unit_field_init` and `payload_field_init` are 0.00 / 0.00, flat at 7 blocks / 4,226 B at both
sizes - and the two rows in the table above show the reading before the field owner, not after it.

## The payload a variant owns

A box is not the whole value: a variant whose payload is a block owns that block, so the drop frees the
payload and then the box. `payload_string.ruu` is that shape - `let e: E = E::A(to_string(i))` in a loop -
and it read 1.00 block / 5.00 B per iteration with the box already freed; the 5 bytes are the string's
characters, which is how the payload is told apart from the box. With the payload drop it is flat at 7
blocks / 4,226 B at both sizes, and the row asserts the program's own answer (`acc 6890` at n=2000,
`acc 14890` at n=4000) because a free that reads best can be the one that corrupts.

## The two sites

**The construction.** `%t57 = call ptr @ruu_rt_alloc(i64 16)`, then the tag store and the payload
store. One place in the emitter, present in all twelve rows, and its box is freed by nothing on
`de424013` - that is the 1.00 block every row carries.

**The clone.** `ruuh_clone_enum$3aE(ptr ...)`, which fires at a binding or an argument and adds one
more box. Its call sites are in the IR: `%t59 = call ptr @ruuh_clone_enum$3aE(ptr %t57)` in the
call-argument row, `%t38 = call ptr @ruuh_clone_enum$3aE(ptr %t36)` in the struct-field row, and in the
return row `%t52 = call ptr @ruuf_mkP(i64 %t51); %t53 = call ptr @ruuh_clone_enum$3aP(ptr %t52)` - the
callee's result is cloned at the let. It is the site that separates the rows: position does not choose
a site, it chooses whether this one fires, and `Vec push` is the only position where it never does.

So the box leak is one site and one fix closes all twelve rows; the clone is a second site and a second
fix closes the seven rows that carry it.

## What is NOT a baseline for this

`0397fba2` ("a construction is fresh, so a unit variant is not cloned and its box is freed") is not an
ancestor of `de424013`, and its patch-id `256181f6` is not in main's history under another sha either.
`f2eefebe`, the enum box free that PR #203 carries, is not an ancestor of `de424013` either. Numbers
measured on either of those trees describe a branch, not main, and must not be quoted as a before for
main. Measured on `0397fba2`, the same twelve fixtures read: both plain-local controls flat at 7 blocks
/ 4,226 B at both sizes, all five unit positions 1.00 block / 8.00 B, all five payload positions
1.00 block / 16.00 B. That is what those two fixes deliver together; it is not where main is.
