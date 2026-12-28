# stories260K CPU reference graph

This sample runs the five Llama blocks of the unquantized stories260K model over a prefix of one to 32 token IDs, then emits all 512 next-token logits. It implements embedding lookup, RMS norm, grouped causal attention with RoPE, SwiGLU, and the output projection in Ruu. The trace can stop after embeddings (0), the first head (1), the first block (2), or emit the complete graph including logits (3). This is a host correctness example, not a generic Llama loader, a memory-stability or timing claim, an Android run, or a generated-text demo.

```sh
node bin/ruu.js run examples/stories-logits/main.ruu --cap=args -- model.gguf 3 1 403 407
RUU_GGUF_SAMPLE=./model.gguf node --test tests/stories_graph.test.js
```

All four host backends used the same F32 model and tokens `[1, 403, 407]`. Reference is llama.cpp b13171 commit `88405c1afe4557e6e90e078650d94d61a3a568aa`, CPU, one thread, Flash Attention disabled, F32 K/V. The test compares each stage separately and asserts every entry. Maximum absolute errors from that host run: <!-- not-on-main: 88405c1afe4557e6e90e078650d94d61a3a568aa an upstream llama.cpp commit (b13171), not an object in this repository -->

| Stage | Values | Max abs error | Tolerance |
|---|---:|---:|---:|
| Embedding | 192 | 0 | 0 |
| Head 0, block 0 | 24 | 1.25e-7 | 1e-6 |
| Block 0 output | 192 | 2.75e-7 | 2e-6 |
| Final RMS norm | 64 | 1.59e-6 | 5e-6 |
| Next-token logits | 512 | 2.32e-6 | 1e-5 |

The witness comes from `tools/validation/stories_llama_reference.cpp`, built against the headers and shared libraries of the [official Linux release](https://github.com/ggml-org/llama.cpp/releases/download/b13171/llama-b13171-bin-ubuntu-x64.tar.gz). Set `LLAMA_SRC` to the checkout at that commit and `LLAMA_LIBS` to the extracted release directory, both absolute, then:

```sh
c++ -Wno-deprecated-declarations -I"$LLAMA_SRC/include" -I"$LLAMA_SRC/ggml/include" \
  tools/validation/stories_llama_reference.cpp -L"$LLAMA_LIBS" -Wl,-rpath,"$LLAMA_LIBS" \
  -lllama -lggml -lggml-base -o /tmp/stories-reference
RUU_GGUF_SAMPLE=./model.gguf RUU_LLAMA_GRAPH_REF=/tmp/stories-reference \
  RUU_LLAMA_GRAPH_LIB="$LLAMA_LIBS" node --test tests/stories_graph.test.js
```

The demo reads a single unchanged snapshot bounded to 2 MiB. Repeated range reads during the earlier graph trapped on the WASM/WASI path; moving to slices of one snapshot leaves the graph math unchanged and avoids that failure for this sample. The WASM runtime issue is still open. The Linux allocator witness sees 2,470,394 bytes at exit for embedding-only versus 12,700,408 for the full graph, so this successful run does not establish memory stability over repeated inference. The graph uses flat Vec storage and does not depend on the separate tensor library.
