# Quantised weights in the graph

The stories260K graph reads F32, Q8_0, Q4_0 and F16 tensors, and the storage type is per tensor,
not per file. `llama-quantize` from llama.cpp b13171 turns the 1,185,376-byte F32 model into:

| file | bytes | tensors |
|---|---:|---|
| F32 | 1,185,376 | 48 F32 |
| Q8_0 | 379,168 | 32 Q8_0, 11 F32 (norms), 5 F16 |
| Q4_0 | 277,024 | 31 Q4_0, 1 Q8_0 (output.weight), 11 F32, 5 F16 |

Two things follow, and both bit at the first real model:

- **F16 is a storage type you need.** `blk.*.ffn_down.weight` has width 172, which is not a
  multiple of 32, so it cannot be blocked and stays at F16. A loader that assumes one type for the
  whole file fails at load time on a real model.
- **The type is per tensor.** In the Q4_0 file the output projection is still Q8_0, because the
  quantiser keeps it at higher precision by policy. Switching on the file's type rather than each
  tensor's type is wrong on the first model you quantise.

## What it measures

Same prompt, same greedy loop, same host (llvm backend, one core), 16 tokens:

| model | bytes | ms per token | generated text |
|---|---:|---:|---|
| F32 | 1,185,376 | 60 | `, there was a little girl named Lily. She loved to play` |
| Q8_0 | 379,168 | 24 | `, there was a little girl named Lily. She loved to play` |
| Q4_0 | 277,024 | 24 | `, there was a little girl named Lily. She loved to play` |

The text is identical, not similar: all sixteen tokens agree. The size falls 3.1x and 4.3x, and the
time per token falls 2.5x, because the dot products read 4 bits of weight where they used to read 32.

## Where the dequantisation happens, and why it is per tensor today

`gguf_quant::dot_row` and `matvec` decode one 32-value block at a time straight into the
accumulator, and `tests/gguf_quant.test.js` covers them. The graph does not use them yet, for a
measured reason:

| path | peak growth per forward, Q4_0 | per forward, F32 |
|---|---:|---:|
| block at a time inside the dot product | +50 MB | +185 MB |
| tensor decoded once per forward | +8 MB | +48 MB |

Both numbers are the same graph on the same model; the difference is the compiler's per-call
retention, which costs far more when a hot loop makes hundreds of small returning calls per
forward. Until that retention is fixed, the graph decodes one tensor at a time. That is not the
same as expanding the model to F32: the peak footprint is the model buffer plus one tensor (the
largest is 11,008 values, 88 KB as float64), which is why the Q4_0 run stays near 17 MB against a
277 KB model. The 4 GB problem is expanding the whole model at load, and nothing here does that.

## What this is not

Not an Android run, not a memory-stability claim over long generation, and not a claim about models
this graph cannot run: it is the stories260K reference graph with 64 hidden units and 5 layers. A
124M-parameter model needs a general Llama loader, which is a separate unit.
