// agents: the conversation a program keeps, and the one call that advances it.
//
// Every test here drives the module with a canned client - no network, no key, no model - because
// that is the property the client-as-a-parameter design exists to give: the failure path included,
// which is the one nobody writes a test for when the only client is an HTTP one.
//
// The portability test is not decoration: a trait object over an enum builds on js and the
// interpreter and does not build on llvm or wasm, which is why the extension point here is a
// function parameter. If this module ever grows a trait object, that test goes red on two backends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin/ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-agents-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function program(name, source) {
  const p = join(dir, `${name}.ruu`);
  writeFileSync(p, source);
  return p;
}

// cwd is the temp dir so a program that writes a transcript writes it inside the interpreter's
// filesystem root: fs:: is confined to the runtime cwd, and a path outside it is refused (by design).
const run = (file) => spawnSync(process.execPath, [ruu, 'run', file], { encoding: 'utf8', timeout: 120000, cwd: dir });
const build = (file, backend, out) => spawnSync(process.execPath, [ruu, 'build', file, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 180000 });

// One program that exercises the conversation, the append-on-success rule, and the failure path.
const BASIC = `import agents;

fn canned(c: &agents::Conversation) -> Result<agents::Reply> {
  return core::ok(agents::reply("the answer is 42"));
}

fn failing(c: &agents::Conversation) -> Result<agents::Reply> {
  return core::err("model::refused", "no key");
}

fn main() {
  var c = agents::new("you are terse");
  agents::user(&mut c, "what is the answer?");
  print("len before " + to_string(agents::len(&c)));
  match agents::complete(&mut c, canned) {
    Ok(text) => { print("reply " + text); },
    Err(e) => { print("unexpected " + e.code); },
  };
  print("len after " + to_string(agents::len(&c)));
  print("last " + agents::role_name(agents::history(&c)[1].role) + ": " + agents::history(&c)[1].text);
  print("prompt " + agents::prompt(&c));
  match agents::complete(&mut c, failing) {
    Ok(_) => { print("unexpected ok"); },
    Err(e) => { print("failed " + e.code + " " + e.message); },
  };
  print("len after failure " + to_string(agents::len(&c)));
}
`;

const EXPECTED = [
  'len before 1',
  'reply the answer is 42',
  'len after 2',
  'last assistant: the answer is 42',
  'prompt system: you are terse | user: what is the answer? | assistant: the answer is 42',
  'failed model::refused no key',
  // The failure appended NOTHING: a conversation that recorded a reply it never got would replay
  // as a different run, so the count is the assertion, not just the error.
  'len after failure 2',
  '',
].join('\n');

test('a completion appends the assistant turn and returns its text; a failure appends nothing', () => {
  const r = run(program('basic', BASIC));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, EXPECTED);
});

test('the same program prints the same bytes on all four backends', () => {
  const src = program('portable', BASIC);
  const interp = run(src);
  assert.equal(interp.status, 0, interp.stderr);
  assert.equal(interp.stdout, EXPECTED);
  for (const backend of ['js', 'llvm', 'wasm']) {
    const out = join(dir, `out-${backend}`);
    const b = build(src, backend, out);
    assert.equal(b.status, 0, `${backend}: ${b.stdout}${b.stderr}`);
    const entry = backend === 'llvm' ? join(out, 'program') : join(out, 'program.mjs');
    const r = spawnSync(backend === 'llvm' ? entry : process.execPath, backend === 'llvm' ? [] : [entry], { encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, `${backend}: ${r.stderr}`);
    assert.equal(r.stdout, EXPECTED, `${backend} printed different bytes`);
  }
});

// The replay pair, which is the reason this library can be tested at all: record a run against a
// canned client, replay it with nothing but the transcript, and refuse a run that diverges.
const REPLAY = `import agents;
import agent_replay;
import agents_replay;

fn canned(c: &agents::Conversation) -> Result<agents::Reply> {
  return core::ok(agents::reply("reply one"));
}

fn main() -> Result<()> {
  var rec = agent_replay::record("TRANSCRIPT")?;
  var c = agents::new("be brief");
  agents::user(&mut c, "hello");
  let r = agents::complete(&mut c, agents_replay::record_client(&mut rec, canned))?;
  print("recorded " + r);
  agent_replay::finish(&mut rec)?;

  var rep = agent_replay::replay("TRANSCRIPT")?;
  var c2 = agents::new("be brief");
  agents::user(&mut c2, "hello");
  let r2 = agents::complete(&mut c2, agents_replay::replay_client(&mut rep))?;
  print("replayed " + r2);
  agent_replay::finish(&mut rep)?;

  var rep2 = agent_replay::replay("TRANSCRIPT")?;
  var c3 = agents::new("be brief");
  agents::user(&mut c3, "a DIFFERENT question");
  match agents::complete(&mut c3, agents_replay::replay_client(&mut rep2)) {
    Ok(_) => { print("unexpected ok"); },
    Err(e) => { print("diverged " + e.code); },
  };
  return core::ok(());
}
`;

test('a recorded run replays from the transcript alone, and a different run diverges', () => {
  const transcript = join(dir, 'run.tsv');
  const r = run(program('replay', REPLAY.replaceAll('TRANSCRIPT', 'run.tsv')));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'recorded reply one\nreplayed reply one\ndiverged replay::diverged\n');
  // The transcript is the record: one line per model step, the conversation it saw and the reply.
  const lines = readFileSync(transcript, 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^model\t/, lines[0]);
  assert.match(lines[0], /\treply one$/, lines[0]);
});

// The shipped HTTP client, against a server this test starts. It is the one client that needs a
// socket, so it gets one: an echo server on an ephemeral port, the program allowed to reach only
// 127.0.0.1, and the reply read back. Without this the module's only network path would be compiled
// and never run.
test('the HTTP client posts the conversation and the reply becomes the next turn', async () => {
  const http = await import('node:http');
  const { spawn } = await import('node:child_process');
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('echo:' + body);
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  try {
    const src = program('http', `import agents;
import agents_http;

fn main() -> Result<()> {
  var c = agents::new("be brief");
  agents::user(&mut c, "hello");
  let client = agents_http::client("http://127.0.0.1:${port}/model");
  let text = agents::complete(&mut c, client)?;
  print("reply " + text);
  print("len " + to_string(agents::len(&c)));
  return core::ok(());
}
`);
    const child = spawn(process.execPath, [ruu, 'run', src, '--net-allow=127.0.0.1'], { cwd: dir });
    let out = '', err = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    const code = await new Promise((ok) => child.on('close', ok));
    assert.equal(code, 0, err);
    assert.equal(out, 'reply echo:system: be brief | user: hello\nlen 2\n');
  } finally {
    await new Promise((ok) => server.close(ok));
  }
});

// A model answers in paragraphs. A transcript line is <kind>\t<payload>\t<result>, so a reply with a
// newline in it cannot be written raw - and a format that cannot carry what the thing it records
// produces fails on the first real use, looking like a replay bug rather than an encoding one. This
// is the test that says the encoding carries it: three paragraphs, a tab, and a backslash, byte for
// byte through record and replay.
const PARAGRAPHS = `import agents;
import agent_replay;
import agents_replay;

fn paragraphs(c: &agents::Conversation) -> Result<agents::Reply> {
  return core::ok(agents::reply("first paragraph.\\n\\nsecond\\tparagraph with a tab.\\n\\nthird \\\\ backslash."));
}

fn main() -> Result<()> {
  var rec = agent_replay::record("para.tsv")?;
  var c = agents::new("be long");
  agents::user(&mut c, "tell me a story");
  let one = agents::complete(&mut c, agents_replay::record_client(&mut rec, paragraphs))?;
  agent_replay::finish(&mut rec)?;
  print("bytes " + to_string(string::byte_len(one)));

  var rep = agent_replay::replay("para.tsv")?;
  var c2 = agents::new("be long");
  agents::user(&mut c2, "tell me a story");
  let two = agents::complete(&mut c2, agents_replay::replay_client(&mut rep))?;
  agent_replay::finish(&mut rep)?;
  print("identical " + to_string(one == two));
  return core::ok(());
}
`;

test('a reply with paragraphs, a tab and a backslash round-trips through record and replay', () => {
  const transcript = join(dir, 'para.tsv');
  const r = run(program('paragraphs', PARAGRAPHS));
  assert.equal(r.status, 0, r.stderr);
  // 66 bytes: three paragraphs, a tab, and a backslash, unchanged by the round trip.
  assert.equal(r.stdout, 'bytes 66\nidentical true\n');
  // And the transcript itself is ONE line: the newlines and tabs are escaped, not raw.
  const text = readFileSync(transcript, 'utf8');
  assert.equal(text.trim().split('\n').length, 1, `the transcript must be one line, got:\n${text}`);
  assert.match(text, /\\n\\nsecond\\tparagraph/, text);
  assert.match(text, /third \\\\ backslash/, text);
});

test('agents imports nothing, so importing the conversation type never links a network stack', () => {
  // The property is structural, so the assertion is on the source: the day someone adds
  // `import net;` here, every program that wants only the conversation type starts carrying HTTP.
  const source = readFileSync(join(root, 'compiler', 'stdruu', 'agents.ruu'), 'utf8');
  const imports = source.split('\n').filter((l) => /^\s*import\s/.test(l));
  assert.deepEqual(imports, [], `agents.ruu must not import anything, found: ${imports.join(', ')}`);
});
