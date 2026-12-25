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
