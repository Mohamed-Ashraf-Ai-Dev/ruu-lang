// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The live transport, against a real socket.
//
// A driver starts a node HTTP server on 127.0.0.1 and runs the built program against it, so the
// request really leaves the process, the reply really comes back over the wire and the loop really
// runs the tool - the half the replay tests cannot cover. llvm only, because net:: is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { getBackend } from '../compiler/backend/index.js';

const available = getBackend('llvm').available();

const driver = `
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
const bin = process.argv[2];
const dir = process.argv[3];
const port = Number(process.argv[4]);
let n = 0;
const first = JSON.stringify({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'add', arguments: '{"a":3,"b":4}' } }] } }] });
const second = JSON.stringify({ choices: [{ message: { role: 'assistant', content: '3 + 4 is 7' } }] });
const srv = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    n += 1;
    console.log('request ' + n + ' ' + req.method + ' ' + req.url + ' bytes=' + body.length + ' auth=' + (req.headers['authorization'] || 'none') + ' type=' + (req.headers['content-type'] || 'none'));
    res.setHeader('content-type', 'application/json');
    res.end(n === 1 ? first : second);
  });
});
await new Promise((ok) => srv.listen(port, '127.0.0.1', ok));
const child = spawn(bin, [], { cwd: dir });
let out = '';
child.stdout.on('data', (c) => { out += c; });
child.stderr.on('data', (c) => { out += c; });
const code = await new Promise((ok) => child.on('exit', ok));
srv.close();
console.log('exit=' + code);
process.stdout.write(out);
`;

const program = `
import agent;
import agent_http;

struct AddArgs { a: int64, b: int64 }

fn add_tool(args: string) -> string { return "ran-once"; }

fn main() {
  var c = agent::conversation("You are a calculator.");
  agent::tool(&mut c, "add", "Add two integers", AddArgs { a: 0, b: 0 }, add_tool);
  agent::user(&mut c, "what is 3 + 4?");
  let cl = agent_http::client_at("openai", "m", "http://127.0.0.1:PORT/v1", "sk-live-789");
  var s = match agent::record("live.txt") { Ok(x) => x, Err(e) => { print("record error " + e.code); return; } };
  match agent::run(&mut c, &cl, &mut s, 4) {
    Ok(t) => { print("live: " + t); },
    Err(e) => { print("live error " + e.code + ": " + e.message); },
  }
  print("messages=" + to_string(agent::len(&c)));
  print("tool result: " + c.messages[2].content);
}
`;

test('the loop runs against a real socket', { skip: !available.ok && available.reason }, async () => {
  // A port the kernel says is free right now: bound, read, released. The driver takes it a moment
  // later, which is the usual small race and the reason the driver reports its own listen failure.
  const probe = createServer();
  const port = await new Promise((ok) => { probe.listen(0, '127.0.0.1', () => ok(probe.address().port)); });
  await new Promise((ok) => probe.close(ok));
  const dir = mkdtempSync(join(tmpdir(), 'ruu-agent-http-'));
  try {
    writeFileSync(join(dir, 'driver.mjs'), driver);
    const src = join(dir, 'main.ruu');
    writeFileSync(src, program.replace('PORT', String(port)));
    const out = join(dir, 'llvm');
    const built = spawnSync(process.execPath, [resolve('bin/ruu.js'), 'build', src, '--backend=llvm', `--out=${out}`, `--module-root=${resolve('compiler/stdruu')}`, '--net-allow=127.0.0.1'], { cwd: dir, encoding: 'utf8', timeout: 110000 });
    assert.equal(built.status, 0, `${built.stdout ?? ''}${built.stderr ?? ''}`);
    const r = spawnSync(process.execPath, [join(dir, 'driver.mjs'), join(out, 'program'), dir, String(port)], { cwd: dir, encoding: 'utf8', timeout: 90000 });
    const said = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
    assert.match(said, /request 1 POST \/v1\/chat\/completions bytes=\d+ auth=Bearer sk-live-789 type=application\/json/);
    assert.match(said, /request 2 POST \/v1\/chat\/completions bytes=\d+ auth=Bearer sk-live-789 type=application\/json/);
    assert.match(said, /exit=0/);
    assert.match(said, /live: 3 \+ 4 is 7/);
    assert.match(said, /messages=4/);
    assert.match(said, /tool result: ran-once/);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
