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

## An agent is a value, and a run is its transcript

`import agent;` is the whole import list for the loop. A conversation owns its messages and its
tool definitions, a client names the provider once, and `run` is the loop:

    import agent;

    var c = agent::conversation("You are a calculator.");
    agent::tool(&mut c, "add", "Add two integers", AddArgs { a: 0, b: 0 }, add);
    agent::user(&mut c, "what is 3 + 4?");
    print(agent::run(&mut c, &cl, &mut s, 4));      // 3 + 4 is 7

`examples/agent/main.ruu` is the whole thing runnable, replaying the transcript beside it:

    node bin/ruu.js run examples/agent/main.ruu --module-root=compiler/stdruu
    the model said: 3 + 4 is 7
    steps replayed: 3
    messages in the conversation: 4
    what the model saw the tool return: 7

Four things that are the language's rather than the program's:

- **The history has an owner.** `Conversation` holds the messages and the tools; it is passed,
  inspected and moved like any other value, and `agent::len`/`agent::last` read it. A tool's schema
  still comes from the handler's argument type, so the two cannot drift.
- **The provider is named once.** `agent::client_with("openai" | "anthropic", model, endpoint, key,
  send)` builds the client; the loop never mentions a provider. The two shapes differ in the places
  that matter - openai carries tool calls in `tool_calls` beside the content, anthropic carries them
  as `tool_use` blocks inside `content`, and a tool result is a `tool` message for one and a
  `user` message with a `tool_result` block for the other - and the module keeps that difference in
  two functions instead of in every program.
- **The request is a value.** `agent::body(&c, &cl)` returns the exact JSON the provider receives,
  so a test asserts the request rather than describing it.
- **The loop is replayable by construction.** Every model turn and every tool call goes through
  `agent_replay` underneath: `agent::record(path)` opens a transcript and `agent::replay(path)`
  reads it. A replay calls no model and runs no tool - the recorded result is what the model saw -
  and it refuses a run that diverges, comes up short, or leaves steps unused.

The transport is a value on the client, which is what makes the split below possible: `agent.ruu`
has no socket in it at all, so a conversation, its schemas, the loop and a replay compile and run on
every backend. `agent_http.ruu` has the socket, and the one target it cannot reach is wasm, because
`net::` needs a socket and the wasm target has none.

| what | interp | js | llvm | wasm |
| --- | --- | --- | --- | --- |
| conversation, tool schemas, loop, record, replay | yes | yes | yes | yes |
| `agent_http::send` (a real HTTPS POST) | yes | yes | yes | no |
| a hosted provider (needs an Authorization header over TLS) | yes | yes | yes | no |

The socket is the only row that is not four of four, and it is wasm that has none: `net::` needs a
socket and the wasm target has none, so `agent_http.ruu` is the one module that cannot be compiled
there. Everything else in the table compiles and runs on all four.

The header is what makes the third row work, and it is the reason a key never sits in a URL:
`net::_fetch_raw_h(method, url, body, headers, ms)` sends a caller's header block - "Name: value"
lines separated by a newline - and refuses, by name (`net::bad_header`), a line that is not a header,
one that carries a control character, or one that tries to set Host, Content-Length or Connection.
The last three decide how the request is framed and how the reply is read; a caller that changes
them is not making a request any more, it is writing one. `agent::Client` builds the block from the
provider and the key (`authorization: Bearer ...` for openai, `x-api-key` and `anthropic-version`
for anthropic), and the block is never written to a transcript: the transcript holds the body and
the reply, so a recorded run can be committed without committing a credential - which
`tests/agent_module.test.js` asserts by reading the transcript back and looking for the key.

## What has run, and what has not

- Record, replay and diverge: run on this host, on stories15M and on stories260K, with the counts
  and the timings above.
- The tool schema: asserted on all four backends (interpreter, js, llvm, wasm) in
  `tests/agent_tool.test.js`, with the expected JSON spelled out in full.
- The agent module: `tests/agent_module.test.js` runs one recorded-and-replayed run against both
  provider shapes on all four backends - twelve assertions, the same twelve on each, and the replay
  half fails if the transport is touched or the tool is run again.
- The live transport: `tests/agent_http.test.js` starts a real HTTP server on 127.0.0.1 and runs the
  built llvm program against it, asserting two POSTs, the Authorization header and Content-Type
  arriving on the wire, the tool running, and the final text. The header block's four refusals are
  asserted on interp, js and llvm in `tests/net_headers.test.js`.
- A model on a phone: `examples/android-llm` builds an APK and the code is in it, and the same
  program writes English on this host at 42 ms a token. It has **not** been run on a device. The
  build also does not yet package a project's `assets/` directory, so today the model is pushed to
  the app's files directory rather than shipped inside the APK; `gguf_load::load_asset` is written
  and tested against the wrapper stand-in for the day it is.
