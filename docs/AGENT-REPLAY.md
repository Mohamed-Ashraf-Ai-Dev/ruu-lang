# Deterministic replay

`import agent_replay;` records an agent run - every model call and every tool call, with its result -
and replays it from the transcript alone, without calling the model or running the tool again.

```ruu
import agent_replay;

var s = agent_replay::record("run.txt")?;          // or agent_replay::replay("run.txt")?
let n = agent_replay::request(&mut s, "tool:add", "2 3")?;
var out = "";
if agent_replay::recording(&s) { out = agent_replay::response(&mut s, n, add("2 3"))?; }
else { out = agent_replay::response(&mut s, n, "")?; }
agent_replay::finish(&s)?;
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
