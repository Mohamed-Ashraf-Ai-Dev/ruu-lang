// Host stand-in for the Android wrapper's "sfx" channel service (NOT the real wrapper): same
// chan_req.txt/chan_resp.txt protocol as MainActivity.handleSfx, but it really decodes wav files
// (RIFF header + PCM data) so the Ruu-side logic is verified against true durations and playback
// positions simulated on the wall clock. wav only: ogg/mp3 decode exists only in Android's
// MediaPlayer on a device. Usage: node fake_sfx.js <app dir>
import fs from 'node:fs';
import path from 'node:path';
const dir = process.argv[2];
const rd = (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8').trim(); } catch { return ''; } };
const wr = (f, s) => { fs.writeFileSync(path.join(dir, f + '.tmp'), s); fs.renameSync(path.join(dir, f + '.tmp'), path.join(dir, f)); };

// Decodes a RIFF/wave file: format, channels, sample rate, bits, duration in ms and the peak
// sample amplitude (proof the PCM was really read). Throws on anything that is not PCM wav.
function decodeWav(file) {
  const b = fs.readFileSync(file);
  if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a RIFF/WAVE file');
  let off = 12, fmt = null, dataLen = -1, dataOff = -1;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4);
    const sz = b.readUInt32LE(off + 4);
    if (id === 'fmt ') fmt = { format: b.readUInt16LE(off + 8), channels: b.readUInt16LE(off + 10), rate: b.readUInt32LE(off + 12), bits: b.readUInt16LE(off + 22) };
    if (id === 'data') { dataLen = sz; dataOff = off + 8; }
    off += 8 + sz + (sz % 2);
  }
  if (!fmt || dataOff < 0) throw new Error('wav has no fmt or data chunk');
  if (fmt.format !== 1 || (fmt.bits !== 8 && fmt.bits !== 16)) throw new Error('only 8/16-bit PCM wav is decodable here');
  const bytesPerFrame = fmt.channels * (fmt.bits / 8);
  const frames = Math.floor(dataLen / bytesPerFrame);
  let peak = 0;
  for (let i = 0; i < frames * fmt.channels; i++) {
    const v = fmt.bits === 16 ? b.readInt16LE(dataOff + i * 2) : (b.readUInt8(dataOff + i) - 128) * 256;
    if (Math.abs(v) > peak) peak = Math.abs(v);
  }
  return { durationMs: Math.round((frames / fmt.rate) * 1000), rate: fmt.rate, channels: fmt.channels, peak };
}

const players = new Map(); // h -> {dur, posMs, playing, startedAt, loop, vol}
let next = 1;
let lastReq = '';

const now = () => Date.now();
function head(pl) { // current position in ms, applying completion/looping like MediaPlayer does
  if (!pl.playing) return pl.posMs;
  let pos = pl.posMs + (now() - pl.startedAt);
  if (pl.loop) return pos % pl.dur;
  if (pos >= pl.dur) { pl.playing = false; pl.posMs = pl.dur; return pl.dur; }
  return pos;
}

function sfx(id, rest) {
  const sp = rest.indexOf(' ');
  const cmd = sp < 0 ? rest : rest.slice(0, sp);
  const args = sp < 0 ? '' : rest.slice(sp + 1);
  try {
    if (cmd === 'load') {
      if (!fs.existsSync(args) || !fs.statSync(args).isFile()) return `${id} error no_file ${args}`;
      let w;
      try { w = decodeWav(args); } catch (e) { return `${id} error decode ${e.message}`; }
      const h = next++;
      players.set(h, { dur: w.durationMs, posMs: 0, playing: false, startedAt: 0, loop: false, vol: 1000 });
      return `${id} ok h=${h} dur=${w.durationMs}`;
    }
    if (cmd === 'once') {
      const sp2 = args.indexOf(' ');
      const file = args.slice(sp2 + 1);
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return `${id} error no_file ${file}`;
      let w;
      try { w = decodeWav(file); } catch (e) { return `${id} error decode ${e.message}`; }
      return `${id} ok dur=${w.durationMs}`; // transient player: released on completion, nothing to track
    }
    const sp2 = args.indexOf(' ');
    const h = parseInt(sp2 < 0 ? args : args.slice(0, sp2), 10);
    const a = sp2 < 0 ? '' : args.slice(sp2 + 1);
    const pl = players.get(h);
    if (!pl) return `${id} error bad_handle ${h}`;
    if (cmd === 'play') { if (!pl.playing) { pl.posMs = head(pl) >= pl.dur ? 0 : head(pl); pl.startedAt = now(); pl.playing = true; } return `${id} ok done`; }
    if (cmd === 'pause') { pl.posMs = head(pl); pl.playing = false; return `${id} ok done`; }
    if (cmd === 'stop') { pl.playing = false; pl.posMs = 0; return `${id} ok done`; }
    if (cmd === 'retrigger') { pl.posMs = 0; pl.startedAt = now(); pl.playing = true; return `${id} ok done`; }
    if (cmd === 'seek') { const ms = parseInt(a, 10); pl.posMs = Math.min(ms, pl.dur); if (pl.playing) pl.startedAt = now(); return `${id} ok done`; }
    if (cmd === 'vol') { pl.vol = parseInt(a, 10); return `${id} ok done`; }
    if (cmd === 'loop') { pl.loop = a === '1'; return `${id} ok done`; }
    if (cmd === 'pos') return `${id} ok ${head(pl)}`;
    if (cmd === 'dur') return `${id} ok ${pl.dur}`;
    if (cmd === 'state') { head(pl); return `${id} ok ${pl.playing ? 'playing' : 'paused'}`; }
    if (cmd === 'free') { players.delete(h); return `${id} ok done`; }
    return `${id} error bad_arg unknown sfx command ${cmd}`;
  } catch (e) {
    return `${id} error sfx ${e.message}`;
  }
}

// The wrapper's sfx queue thread: one file per trigger, run in name order, deleted after it runs.
// Every queued command is also appended to sfx_q_log.txt, so a test can count what actually arrived
// instead of inferring it from the audio.
function drainQueue() {
  let names;
  try { names = fs.readdirSync(dir).filter((n) => n.startsWith('sfx_q_') && n.endsWith('.txt')).sort(); } catch { return; }
  for (const n of names) {
    let line = '';
    try { line = fs.readFileSync(path.join(dir, n), 'utf8').trim(); } catch { }
    try { fs.unlinkSync(path.join(dir, n)); } catch { }
    if (!line) continue;
    fs.appendFileSync(path.join(dir, 'sfx_q_log.txt'), line + '\n');
    sfx('q', line);
  }
}

let said = false;
setInterval(() => {
  if (!said) { said = true; console.log('ready'); }
  drainQueue();
  const req = rd('chan_req.txt');
  if (!req || req === lastReq) return;
  lastReq = req;
  const sp = req.indexOf(' ');
  const sp2 = req.indexOf(' ', sp + 1);
  const id = req.slice(0, sp);
  const svc = sp2 < 0 ? req.slice(sp + 1) : req.slice(sp + 1, sp2);
  const rest = sp2 < 0 ? '' : req.slice(sp2 + 1);
  if (svc === 'ping') { wr('chan_resp.txt', `${id} ok ${rest}`); return; }
  if (svc === 'sfx') { wr('chan_resp.txt', sfx(id, rest)); return; }
  wr('chan_resp.txt', `${id} error unknown_service`);
}, 40);
