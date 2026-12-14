# Inspect GGUF metadata in Ruu

`gguf::parse_prefix` accepts a byte prefix and the size of the complete file. `gguf::inspect` reads one bounded prefix using Ruu's sandboxed filesystem, then calls the same parser. No C code, native dependency, automatic download, or network access is used.

The reader accepts little-endian GGUF v3. It reports the architecture, metadata keys and their value bounds, the alignment, and tensor descriptors (name, dimensions in GGUF order, storage type ID, and relative offset). Use `find_metadata`, `metadata_string`, `metadata_u32` and the `string_array` cursor with the same source bytes to read selected metadata values, including vocabulary and merge rules in ID order. `next_string_bytes` preserves arbitrary token bytes; `next_string` explicitly rejects embedded NUL before UTF-8 decoding. `tensor_file_offset` adds the absolute data base to the descriptor’s relative offset. It skips other scalar and array values without materializing them. The reader caps the prefix at 16 MiB through `inspect`; projects with larger metadata will get a truncation error from that entry point.

This is not a complete file validator. It checks that tensor starts are aligned, ordered and inside the file, but does not validate each tensor's payload length or type, load weights, tokenize text, or run a model. Test results here are host functional results, not Android validation.

```sh
node bin/ruu.js run examples/gguf-inspect/main.ruu --cap=args -- model.gguf
node --test tests/gguf_metadata.test.js
```

The test uses small local fixtures with no network. For an optional repeat against the upstream [stories260K model](https://huggingface.co/ggml-org/models/resolve/main/tinyllamas/stories260K.gguf) and [llama.cpp GPT-2 vocabulary](https://raw.githubusercontent.com/ggml-org/llama.cpp/master/models/ggml-vocab-gpt-2.gguf), download those files under the test user's local filesystem and point `RUU_GGUF_SAMPLE` and `RUU_GGUF_GPT2_VOCAB` at them. The first has 48 tensors, including `token_embd.weight` with GGUF dimensions 64 by 512. The second has no weights and contains 50,257 token entries and 50,000 merges.
