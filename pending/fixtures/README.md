# Pending: the push-arm enumeration fixtures. EVIDENCE ONLY, NOT A RESULT

Four fixtures from the push-semantics enumeration, received as attachments on 2 Jan 2027 and stored
here unchanged. They have no row in `tools/leak/shapes.mjs` and no census line, they have not been
through a gate, and they are not evidence yet: the nested-struct survival needs a probe that could
have failed before it counts as one. They are fixtures awaiting a row.

| file | sha256 | bytes | what it establishes |
| --- | --- | --- | --- |
| `enum_push_str-097113f6.ruu` | `9b3f509f95410882a6a58783939081243ea9920fe082b92db209bb323d109e94` | 333 | element with a string field: the block walk fires, the fields walk reads zero, and it is clean under the mprotect shim and `MALLOC_CHECK_=3` |
| `enum_push_vec-29061f2a.ruu` | `17c01ab3cb121934d3458b61c2616726af078405bb18122bf961c949ffa03470` | 323 | element holding a Vec: it does not compile with a read after the push, `E0700 "'b.tag' was moved and cannot be used here"` - the finding, because a struct that owns a field is MOVED by the push, so the copy case only covers elements whose fields own nothing |
| `enum_push_nested-f3c3ac87.ruu` | `0ba5c4134851c57514b99ced11e05c124900280c043b536bdcd0928aa90b9fca` | 352 | element with a nested struct field: the fields walk FIRES and survives, the first time that walk has been exercised at all |
| `enum_push_optional-c1c26858.ruu` | `fad4849fb6325da15718743b16dadc1101137cc8467d951c86c7bb9732243506` | 402 | element with an optional field: nothing fires, and that is a leak and safe |

The sibling artefact is the arm itself, on `pending/push-arm-evidence`, whose subject says DO NOT LAND.

This branch is a ref, not a pull request. If either ever appears in a pull request, that is a
mistake: close it.
