// In-house ZIP writer (STORED entries only). Produces byte ranges the APK
// signer needs: [entry data][central directory][EOCD].
// No compression: Android accepts stored entries; the installer extracts the
// .so because extractNativeLibs defaults to true.

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}
export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// entries: [{name: string, data: Buffer, align?: number}]
// align pads the local header's extra field so the data starts at a multiple
// of `align` bytes from the start of the file (needed for extractNativeLibs=false).
export function writeZip(entries) {
  const nameBytes = entries.map((e) => Buffer.from(e.name, 'utf8'));
  const locals = [];
  let off = 0;
  const parts = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const nb = nameBytes[i];
    const fixed = 30 + nb.length; // local header without extra
    let extraLen = 0;
    if (e.align) {
      const pad = (e.align - ((off + fixed + 4) % e.align)) % e.align;
      extraLen = 4 + pad; // header id(2) + size(2) + pad bytes
    }
    const crc = crc32(e.data);
    const lh = Buffer.alloc(fixed + extraLen);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);       // version needed
    lh.writeUInt16LE(0, 6);        // flags
    lh.writeUInt16LE(0, 8);        // method: stored
    lh.writeUInt16LE(0x21b5, 10);  // mod time (fixed: 2026-01-01 00:00) - deterministic
    lh.writeUInt16LE(0x5520, 12);  // mod date
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(e.data.length, 18);
    lh.writeUInt32LE(e.data.length, 22);
    lh.writeUInt16LE(nb.length, 26);
    lh.writeUInt16LE(extraLen, 28);
    nb.copy(lh, 30);
    if (extraLen) { lh.writeUInt16LE(0xffff, fixed); lh.writeUInt16LE(extraLen - 4, fixed + 2); }
    locals.push({ i, crc, size: e.data.length, off, nb });
    parts.push(lh, e.data);
    off += lh.length + e.data.length;
  }
  const cdStart = off;
  for (const L of locals) {
    const cd = Buffer.alloc(46 + L.nb.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);  // version made by
    cd.writeUInt16LE(20, 6);  // version needed
    cd.writeUInt16LE(0, 8);   // flags
    cd.writeUInt16LE(0, 10);  // method
    cd.writeUInt16LE(0x21b5, 12);
    cd.writeUInt16LE(0x5520, 14);
    cd.writeUInt32LE(L.crc, 16);
    cd.writeUInt32LE(L.size, 20);
    cd.writeUInt32LE(L.size, 24);
    cd.writeUInt16LE(L.nb.length, 28);
    cd.writeUInt32LE(L.off, 42);
    L.nb.copy(cd, 46);
    parts.push(cd);
    off += cd.length;
  }
  const cdEnd = off;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(locals.length, 8);
  eocd.writeUInt16LE(locals.length, 10);
  eocd.writeUInt32LE(cdEnd - cdStart, 12);
  eocd.writeUInt32LE(cdStart, 16);
  parts.push(eocd);
  off += 22;
  const zip = Buffer.concat(parts);
  return { zip, cdStart, cdEnd, entryEnd: cdStart };
}
