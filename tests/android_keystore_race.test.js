// Two builds on a machine that has never built for Android both need the default keystore
// (~/.ruu/keystore/debug.json), and each finds it absent, so both create it. The keystore is the
// app's signing identity: when the two builds end up with two different keys, the second APK can
// never be installed over the first, and nothing about either build says why. Release run
// 47859410787 met the same race from the other side: one build read the other's half-written file
// and died with "ruu build android: Unexpected end of JSON input" (tests/android_build.test.js:82).
//
// So: two builds, one fresh HOME, started at the same moment, and both APKs must carry the same
// certificate - read out of the APK's own v2 signing block, not out of the keystore.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const ZIG = process.env.RUU_ZIG;
// A missing zig is a lost export in CI, not a missing capability (see tests/skip-allowlist.txt), so
// this reason is deliberately not on the allowlist and the skip gate turns it red there.
const NO_ZIG = !ZIG || !existsSync(ZIG) ? 'no zig to build libprogram.so' : false;
const ROUNDS = 3;

function build({ home, app, pkg, out }) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [join(REPO, 'bin', 'ruu.js'), 'build', 'android', app, `--package=${pkg}`, '--type=debug-apk', `--out=${out}`], {
      cwd: REPO,
      // RUU_KEYSTORE empty means "use the default path", which is what a fresh machine gets.
      env: { ...process.env, HOME: home, RUU_KEYSTORE: '' },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let err = '';
    p.stderr.setEncoding('utf8');
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => resolve({ code, err }));
  });
}

// The certificate that signs an APK, from its v2 signing block:
//   value = lp(signers sequence); sequence = lp(signer); signer = lp(signed data) + lp(signatures) + lp(spki);
//   signed data = lp(digests) + lp(certs) + lp(attributes); certs = lp(lp(certDer)).
function signingCert(apkPath) {
  const buf = readFileSync(apkPath);
  const magic = Buffer.from('APK Sig Block 42', 'ascii');
  const cdStart = buf.readUInt32LE(buf.length - 22 + 16); // EOCD's central-directory offset
  const footer = cdStart - 24;
  assert.ok(buf.subarray(footer + 8, footer + 24).equals(magic), 'the APK carries a signing block footer');
  const blockStart = cdStart - (Number(buf.readBigUInt64LE(footer)) + 8);
  for (let off = blockStart + 8; off < footer;) {
    const len = Number(buf.readBigUInt64LE(off));
    if (buf.readUInt32LE(off + 8) === 0x7109871a) { // the v2 signature scheme pair
      let p = off + 12;
      p += 4; // signers sequence length
      p += 4; // signer length
      p += 4; // signed-data length
      const digestsLen = buf.readUInt32LE(p); p += 4 + digestsLen;
      p += 4; // certificates sequence length
      const certLen = buf.readUInt32LE(p); p += 4;
      assert.ok(p + certLen <= footer, 'the certificate sits inside the signing block');
      return buf.subarray(p, p + certLen);
    }
    off += 8 + len;
  }
  throw new Error(`${apkPath}: no v2 signer in the signing block`);
}

test('two builds that create the default keystore at the same moment are signed by one key', { skip: NO_ZIG, timeout: 600000 }, async () => {
  const base = mkdtempSync(join(tmpdir(), 'ruu-ksrace-'));
  try {
    const app = join(base, 'main.ruu');
    writeFileSync(app, 'fn main() { }\n');
    // Warm the runtime compile cache once: a cold build spends about 25 seconds compiling the
    // runtime, and sharing the cache keeps the two racing builds reaching the keystore step at the
    // same time for the reason under test rather than because one of them was slower.
    const warmHome = join(base, 'warm');
    mkdirSync(warmHome, { recursive: true });
    const warm = await build({ home: warmHome, app, pkg: 'dev.ruu.ksrace.warm', out: join(base, 'warm-out') });
    assert.equal(warm.code, 0, `the warm-up build failed: ${warm.err}`);
    const cache = join(warmHome, '.cache');
    assert.ok(existsSync(join(cache, 'ruu')), 'the warm-up build left a runtime cache to share');

    for (let round = 1; round <= ROUNDS; round++) {
      const home = join(base, `home${round}`);
      mkdirSync(home, { recursive: true });
      symlinkSync(cache, join(home, '.cache'));
      assert.ok(!existsSync(join(home, '.ruu', 'keystore', 'debug.json')), `round ${round} starts with no keystore`);
      const a = { pkg: `dev.ruu.ksrace${round}a`, out: join(base, `out${round}a`) };
      const b = { pkg: `dev.ruu.ksrace${round}b`, out: join(base, `out${round}b`) };
      const [ra, rb] = await Promise.all([
        build({ home, app, pkg: a.pkg, out: a.out }),
        build({ home, app, pkg: b.pkg, out: b.out }),
      ]);
      assert.equal(ra.code, 0, `round ${round}: the first build exited ${ra.code}: ${ra.err}`);
      assert.equal(rb.code, 0, `round ${round}: the second build exited ${rb.code}: ${rb.err}`);
      const fp = [a, b].map((x) => createHash('sha256').update(signingCert(join(x.out, `${x.pkg}-debug.apk`))).digest('hex'));
      assert.equal(fp[0], fp[1], `round ${round}: the two APKs are signed by different keys (${fp[0]} vs ${fp[1]}), so the second can never be installed over the first`);
      const ks = JSON.parse(readFileSync(join(home, '.ruu', 'keystore', 'debug.json'), 'utf8'));
      assert.deepEqual(Object.keys(ks.keys), ['debug'], `round ${round}: the keystore holds keys ${Object.keys(ks.keys).join(', ')}`);
      assert.equal(createHash('sha256').update(Buffer.from(ks.keys.debug.cert_b64, 'base64')).digest('hex'), fp[0], `round ${round}: the keystore records a certificate neither APK was signed with`);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
