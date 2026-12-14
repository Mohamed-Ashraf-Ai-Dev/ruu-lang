# Tokenize stories260K in Ruu

The pure-Ruu `spm` module loads the Llama tokenizer metadata in the [stories260K GGUF model](https://huggingface.co/ggml-org/models/resolve/main/tinyllamas/stories260K.gguf). It uses token scores to order adjacent merges, preserves whitespace as the model expects, and falls back to the vocabulary's byte tokens for unknown characters. It reads the serialized `tokenizer.ggml.seperator_token_id` spelling as written in the format; this model sets it to the absent-ID sentinel.

The first implementation supports plain UTF-8 text and the sample's default settings. It does not interpret user-supplied special token strings or claim compatibility with arbitrary Llama tokenizers. It is not model inference or an Android test. It is a simple scan-based implementation for prompts up to 4096 bytes, not a long-prompt performance claim.

```sh
node bin/ruu.js run examples/stories-tokenize/main.ruu --cap=args -- model.gguf 'Once upon a time, a little fox found a red ball.'
RUU_GGUF_SAMPLE=./model.gguf RUU_LLAMA_TOKENIZE=/path/to/llama-tokenize node --test tests/stories_tokenizer.test.js
```

The test pins the file SHA-256 and eight prompt/ID pairs from official [llama.cpp build b13171](https://github.com/ggml-org/llama.cpp/releases/download/b13171/llama-b13171-bin-ubuntu-x64.tar.gz), commit `88405c1af`. When `RUU_LLAMA_TOKENIZE` is set, the test reruns the actual command using the same file. The model file is not checked in or automatically downloaded.
