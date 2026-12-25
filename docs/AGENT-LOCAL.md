# The local agent

One program that runs a model and calls a tool, in the language, with the whole run recorded.

    node bin/ruu.js run examples/agent_local/main.ruu --cap=args -- record model.gguf run.txt 3
    node bin/ruu.js run examples/agent_local/main.ruu --cap=args -- replay model.gguf run.txt 3

`record` reads the model once, generates tokens, calls one tool, and writes a transcript.
`replay` reads the transcript and nothing else: no model file is opened and the tool is not run.
`diverge` replays the same transcript with a different prompt, and is refused.

## What the three libraries do here

- `gguf_load::load` reads the whole 1,185,376-byte stories260K file once and serves every tensor
  from that one buffer. The run prints the size and the tensor count it actually read.
- `stories_graph::logits` is the forward pass: the next-token distribution over all 512 tokens for
  the prefix, with no stage output. `spm` encodes the prompt and decodes the tokens that were
  generated, so what is printed is text, not token ids.
- `agent_tool::tool` reads the tool's description out of `CountArgs`'s own declaration. The handler
  takes that same struct, so a field's type cannot drift from the schema the model is given.
- `agent_replay` writes one line per step - `<kind>\t<payload>\t<result>` - and the replay checks
  each step in order. A missing step, an extra step, a different step or a malformed line is a
  named refusal, not a shorter run.

## What the run prints

    agent_local record: {"name":"count_words", ...}
    model model.gguf: 1185376 bytes read once, 48 tensors, architecture llama
    step 1 model:generate  prompt=Once upon a time
    generated: , there
    step 2 tool:count_words  args={"text":", there","words":0}
    TOOL RUN count_words over 7 bytes
    tool result: {"words":2}
    step 3 model:generate  prompt={"words":2}
    generated: .
    RECORDED 3 steps -> run.txt

The replay prints the same three results and ends `REPLAY MATCH 3 steps, byte-identical, tool not
run`, with no `TOOL RUN` line anywhere: the tool was not called a second time.

## Cost, measured

The interpreter spends about 35 s per forward pass on this model, so a three-step recording takes
just over a minute there; the compiled backends are fast. That is a property of the interpreter's
math loop, not of the recording: the replay costs the same on every backend (about 3 s, mostly
compile) because it runs no model.

This is a host demonstration with one 260K model and a flat tool argument struct. It is not an
Android run, not a memory-stability claim over repeated inference, and the model is not checked in:
`RUU_GGUF_SAMPLE` points the test at the official file.
