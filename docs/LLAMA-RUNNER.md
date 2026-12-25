# The runner: weights decoded once, keys and values kept

`llama::logits` runs the whole prefix again for every token: it decodes all 48 tensors and does
every matrix product over the entire sequence each time. `llama::prepare` + `llama::step` do the
same arithmetic once, keep the small tensors decoded and the keys and values of every layer, and
add one token at a time.

The two produce identical logits: `examples/llama-runner` compares them element by element and the
test asserts the maximum absolute difference is exactly 0, on interp, js, llvm and wasm.

## Measured, stories260K, host llvm, one core

| | per token | 128 tokens | peak RSS |
|---|---:|---:|---:|
| whole-prefix forward | 55 ms | ~7 s | 406 MB at 8 tokens, 1.47 GB at 32 |
| runner, F32 model | 0.81 ms | 104 ms | 59 MB |
| runner, Q4_0 model | 0.81 ms | 104 ms | 26 MB |

Three things are worth separating:

- **The cost stops growing with the prefix.** The forward re-reads the whole prefix per token, so
  token 128 costs more than token 8; the runner's per-token block is 6 ms for the first 8, 21 ms for
  the next 24, 104 ms for the next 96 - flat at about 0.8 ms each.
- **Half of the old cost was re-decoding weights the run already had**: decoding all 48 tensors
  takes 55 ms and one whole-prefix forward takes 53 ms, measured separately.
- **The cache has a price, and it is small**: keys and values are 340,480 bytes at 128 tokens on
  this model (12,800 at the prompt, 94,720 at 32 tokens), reported by `llama::kv_bytes` so the
  trade is a number rather than a surprise.

## What is held

Only tensors at or below 262,144 values are decoded and kept (norms, and on this model every
tensor); anything larger is never materialised and goes through the block-at-a-time product in
`gguf_quant`. That is why the runner's peak on the Q4_0 model is 26 MB: the model buffer plus one
tensor's worth of scratch plus the cache.

## What this does not fix

The arithmetic is still a scalar loop at about 320M MAC/s on this host. A token of a transformer
costs roughly twice its parameter count in MACs, so on a phone core (say a third of this host) the
same code gives about 3 tokens/s at 15M parameters, 1.5 at 33M, and under half a token a second at
124M. The cache and the one-time decode remove the waste; the wall behind them is the matmul.

## The models, and where they came from

Every number in this document was measured on one of these files. They are downloaded, not built,
so the bytes are recorded here: a measurement without the file it was taken on cannot be repeated.

| file | bytes | sha256 | where it came from |
| --- | --- | --- | --- |
| `stories260K.gguf` | 1,185,376 | `270cba1bd5109f42d03350f60406024560464db173c0e387d91f0426d3bd256d` | https://huggingface.co/ggml-org/models/resolve/main/tinyllamas/stories260K.gguf |
| `stories15M-q4_0.gguf` | 19,077,344 | `66967fbece6dbe97886593fdbb73589584927e29119ec31f08090732d1861739` | https://huggingface.co/ggml-org/models-moved/resolve/main/tinyllamas/stories15M-q4_0.gguf |
| `stories110M` Q4_0 | 82,566,880 | `b440c8fbe99b3e3fa85617cde7b0e1b0cb575faf874794321e717d1dc5805b51` | https://huggingface.co/chanwit/stories110M/resolve/main/ggml-model-Q4_0.gguf |
| `model-q8.gguf` | 379,168 | `ff8701a45da28293b7af11a695ab33575b692e9b109a2eae6238c906c31415da` | `stories260K.gguf` through llama.cpp `b13171` `llama-quantize` Q8_0 |
| `model-q4.gguf` | 277,024 | `fd93abd9957992763c863e7e3f30934baf1e7a2e31b6c911a720cd109daed40d` | the same file through the same tool, Q4_0 |

The three upstream files are the same models llama.cpp's own `stories` examples use: 260K is the
fixture the loader is verified against, 15M is the smallest model that writes English, and 110M is
the next size up. At 82,566,880 bytes 110M is over the 64 MiB single-read cap, so it does not load
until `fs::read_range` chunks internally; the other two are under the cap and load today.

Sizes to run them:

    node bin/ruu.js run examples/llama-speed/main.ruu --cap=args -- stories15m-q4_0.gguf 0 32

The arguments are the model, how many tokens to generate through the old whole-prefix path (0 for
none), and how many to generate through the runner. Add `old` as a fourth argument to measure the
whole-prefix forward as well; it costs a full forward per prefix token, so it is off by default.
