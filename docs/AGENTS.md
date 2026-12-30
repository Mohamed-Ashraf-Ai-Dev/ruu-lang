# Agents: tools that describe themselves, runs that replay, a model on the device

Three things this library does that a program in another language has to do by hand or not at all:

1. **A tool's description is read out of the handler's own argument type.** No JSON schema is
   written beside the handler, so there is nothing that can drift from it. Change a field's type
   and the schema changes with it; change the handler's parameter and the program stops compiling.
2. **Every model call and tool call is recorded, and the run replays step by step without the
   world.** A replay reads no model and runs no tool: it returns the recorded results and refuses a
   run that asks for anything the transcript does not contain.
3. **The model runs on the device.** A GGUF file is read once, weights are decoded once, keys and
   values are kept, and a token costs one token of work. No server, no API key, no network.

## The whole thing in one program

`examples/agent_local/main.ruu` records a three-step run and replays it.

    # build once (the interpreter is too slow for a 15M model; the runner is what runs)
    node bin/ruu.js build examples/agent_local/main.ruu --backend=llvm --out=/tmp/agent --cap=args

    # record: the model writes, a tool counts its words, the model continues from the count
    /tmp/agent/program record stories15m-q4_0.gguf run.txt 8

    # replay: no model read, no tool run, the same three steps byte for byte
    /tmp/agent/program replay stories15m-q4_0.gguf run.txt 8

    # a replay of a different prompt is refused, and says which step and both payloads
    /tmp/agent/program diverge stories15m-q4_0.gguf run.txt 8

What the record run prints, measured on stories15M Q4_0 (19,077,344 bytes, sha256 in
`docs/LLAMA-RUNNER.md`), one core:

    agent_local record: {"name":"count_words","description":"Count the words in a piece of text","parameters":{"type":"object","properties":{"text":{"type":"string"},"words":{"type":"integer"}},"required":["text","words"]}}
    agent_local record: {"name":"search","description":"Search for a query in the given tags","parameters":{"type":"object","properties":{"query":{"type":"string"},"tags":{"type":"array","items":{"type":"string"}},"limit":{"type":"integer"}},"required":["query","tags"]}}
    model stories15m-q4_0.gguf: 19077344 bytes read once, 57 tensors, architecture llama
    step 1 model:generate  prompt=Once upon a time
    generated:  there was a little girl named Lily
    step 2 tool:count_words  args={"text":" there was a little girl named Lily","words":0}
    TOOL RUN count_words over 35 bytes
    tool result: {"words":7}
    step 3 model:generate  prompt={"words":7}
    generated:  very excited. She was going to the
    RECORDED 3 steps -> run.txt

The replay prints the same three steps and `REPLAY MATCH 3 steps, byte-identical, tool not run`, in
0.001 s against the record run's 2.3 s. `diverge` stops at the first step and names it:

    replay::diverged: step 0: the transcript has model:generate / Once upon a time and the run asked for model:generate / Once upon a time there

## What the schema says without being told

`agent_tool::schema_for` turns a declared Ruu type into a JSON Schema type, and the field names
and types come from `reflect::field_types` on the argument struct:

| declared | schema |
| --- | --- |
| `string` | `{"type":"string"}` |
| `int64`, `uint8` | `{"type":"integer"}` |
| `float64`, `decimal` | `{"type":"number"}` |
| `bool` | `{"type":"boolean"}` |
| `Vec<string>` | `{"type":"array","items":{"type":"string"}}` |
| `Vec<Vec<int64>>` | `{"type":"array","items":{"type":"array","items":{"type":"integer"}}}` |
| `?uint64` | `{"type":"integer"}`, and the field is not in `required` |

**The limit, stated:** the parameter struct must be flat. A field whose type is another struct is
described as `{"type":"object"}` with no properties, because the field names of a nested type are
not available at the point the schema is built. Describing nested structs needs reflection over a
value's fields at depth, which the language does not have yet.

## What has run, and what has not

- Record, replay and diverge: run on this host, on stories15M and on stories260K, with the counts
  and the timings above.
- The tool schema: asserted on all four backends (interpreter, js, llvm, wasm) in
  `tests/agent_tool.test.js`, with the expected JSON spelled out in full.
- A model on a phone: `examples/android-llm` builds an APK and the code is in it, and the same
  program writes English on this host at 42 ms a token. It has **not** been run on a device. The
  build also does not yet package a project's `assets/` directory, so today the model is pushed to
  the app's files directory rather than shipped inside the APK; `gguf_load::load_asset` is written
  and tested against the wrapper stand-in for the day it is.
