# Read stories260K weights in Ruu

`gguf_weights::f32_bytes` reads exactly one little-endian F32 tensor from the same unchanged file used to parse a `gguf::Header`. It respects a caller-provided size limit, rejects an unsupported storage type or invalid region, and does not read through the next tensor or beyond end of file. `f32_at` decodes one finite binary32 value to an exactly representable `float64`. Quantized weights and graph execution are not included.

```sh
node bin/ruu.js run examples/stories-weights/main.ruu --cap=args -- model.gguf token_embd.weight output_norm.weight
RUU_GGUF_SAMPLE=./model.gguf node --test tests/stories_weights.test.js
```

With no tensor name the example prints all 48 tensors. The test compares each offset, byte length, payload SHA-256, and first decoded weight against the same file read by the upstream [gguf-py reader](https://github.com/ggml-org/llama.cpp) at commit `06e5baa970fb29bde6baccad9439e6016b0af8e8`. It also checks those records directly against the file bytes using Node, and rejects a copy with its last byte removed. The [model file](https://huggingface.co/ggml-org/models/resolve/main/tinyllamas/stories260K.gguf) is not bundled or downloaded by the tests. All checks are host-only. <!-- not-on-main: 06e5baa970fb29bde6baccad9439e6016b0af8e8 an upstream llama.cpp commit, not an object in this repository -->
