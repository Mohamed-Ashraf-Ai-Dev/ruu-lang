# Deterministic replay

`import agent_replay;` records an agent run - every model call and every tool call, with its result -
and replays it from the transcript alone, without calling the model or running the tool again.

```ruu
import agent_replay;

fn add(payload: string) -> string { return payload; }

fn run(path: string) -> Result<string> {
  var s = agent_replay::replay(path)?;               // or agent_replay::record(path)?
  let n = agent_replay::request(&mut s, "tool:add", "2 3")?;
  // The mode is read once, before the response: `recording(&s)` borrows the session shared, and
  // `response(&mut s, ...)` borrows it mutably, so the flag cannot be asked for inside the branch.
  let recording = agent_replay::recording(&s);
  var out = agent_replay::response(&mut s, n, "")?;   // a replay returns what was recorded
  if recording { out = agent_replay::response(&mut s, n, add("2 3"))?; }
  agent_replay::finish(&mut s)?;
  return core::ok(out);
}

fn main() {
  match run("run.txt") {
    Ok(out) => print(out),
    Err(e) => print(e.code + ": " + e.message),
  }
}
```

- `record(path)` empties the transcript and appends one line per step: `<kind>\t<payload>\t<result>`.
- `replay(path)` reads it once and checks every step in order. In a replay `response` returns what
  was recorded and ignores its argument, so a tool that is not run cannot have a side effect.
- A replay refuses, by name, every way a run can disagree with its transcript: `replay::diverged`
  (a different kind or payload at that step), `replay::short` (a step the transcript does not have),
  `replay::extra` (the run finished with recorded steps left over), `replay::format` (a line that is
  not three fields). Each error names the step number, and both sides of a divergence.
- A tab or a newline in a kind, payload or result is refused at the call (`replay::text`) rather
  than escaped, so a transcript can never be misread.

The example is `examples/agent-replay/main.ruu` and the test is `tests/agent_replay.test.js`; it
counts the tools' own side-effect lines, so a replay that quietly re-ran a tool fails it.
