// Reading the binary AndroidManifest.xml a build produces, so tests assert what actually shipped
// rather than what the encoder was asked to write.
//
// Two pieces: a walk over the AXML element stream, and a lookup of a STORED entry inside the APK
// zip (the builder stores every entry uncompressed, so an entry's bytes are right after its local
// header and no inflate is needed).

export function readPool(buf, off, hsize) {
  const count = buf.readUInt32LE(off + 8);
  const flags = buf.readUInt32LE(off + 16);
  const start = buf.readUInt32LE(off + 20);
  const utf8 = (flags & 0x100) !== 0;
  const strings = [];
  for (let i = 0; i < count; i++) {
    let p = off + start + buf.readUInt32LE(off + hsize + i * 4);
    if (utf8) {
      const skip = (n) => { const b = buf[p]; p += 1; return b & 0x80 ? ((b & 0x7f) << 8) | buf[p++] : b; };
      skip(); const n = skip();
      strings.push(buf.toString('utf8', p, p + n));
    } else {
      const n = buf.readUInt16LE(p); p += 2;
      strings.push(buf.toString('utf16le', p, p + n * 2));
    }
  }
  return strings;
}

// Every start element in document order, each with its attributes as
// { name: { raw, type, data } }. resId is the attribute's resource id when the encoder set one.
export function walk(buf) {
  let off = 8, pool = null;
  const elements = [];
  while (off + 8 <= buf.length) {
    const type = buf.readUInt16LE(off), hsize = buf.readUInt16LE(off + 2), size = buf.readUInt32LE(off + 4);
    if (size <= 0) break;
    if (type === 0x0001) pool = readPool(buf, off, hsize);
    if (type === 0x0102 && pool) {
      const ext = off + hsize;
      const name = pool[buf.readUInt32LE(ext + 4)];
      // ResXMLTree_attrExt: ns, name, attributeStart(u16), attributeSize(u16), attributeCount(u16)
      const attrStart = buf.readUInt16LE(ext + 8);
      const attrSize = buf.readUInt16LE(ext + 10);
      const attrCount = buf.readUInt16LE(ext + 12);
      const attrs = {};
      for (let i = 0; i < attrCount; i++) {
        const a = ext + attrStart + i * attrSize;
        const aname = pool[buf.readUInt32LE(a + 4)];
        const raw = buf.readInt32LE(a + 8);
        const dtype = buf[a + 15];
        const data = buf.readUInt32LE(a + 16);
        attrs[aname] = { raw: raw >= 0 ? pool[raw] : null, type: dtype, data, nameIdx: buf.readUInt32LE(a + 4) };
      }
      elements.push({ name, attrs });
    }
    off += size;
  }
  return elements;
}

// The resource map: the resource id of the attribute whose name is the string at the same index.
// PackageParser identifies a manifest attribute by this id, so an attribute with no id here is one
// the platform ignores however correct its name looks.
export function resMap(buf) {
  let off = 8;
  while (off + 8 <= buf.length) {
    const type = buf.readUInt16LE(off), hsize = buf.readUInt16LE(off + 2), size = buf.readUInt32LE(off + 4);
    if (size <= 0) break;
    if (type === 0x0180) {
      // The ids start at the end of the chunk header (headerSize 8) and fill the rest of the chunk.
      const n = (size - hsize) / 4;
      const ids = [];
      for (let i = 0; i < n; i++) ids.push(buf.readUInt32LE(off + hsize + i * 4));
      return ids;
    }
    off += size;
  }
  return [];
}

// One STORED entry out of an APK, by name. Returns null when it is not there.
export function readStoredEntry(buf, name) {
  const sig = 0x04034b50;
  for (let i = 0; i + 30 < buf.length; i++) {
    if (buf.readUInt32LE(i) !== sig) continue;
    const method = buf.readUInt16LE(i + 8);
    const csize = buf.readUInt32LE(i + 18);
    const nlen = buf.readUInt16LE(i + 26), elen = buf.readUInt16LE(i + 28);
    if (buf.toString('utf8', i + 30, i + 30 + nlen) !== name) continue;
    if (method !== 0) throw new Error(`${name} is compressed (method ${method}); this reader only handles STORED entries`);
    const from = i + 30 + nlen + elen;
    return buf.subarray(from, from + csize);
  }
  return null;
}

export function manifestOf(apkPath, readFileSync) {
  const buf = readFileSync(apkPath);
  const xml = readStoredEntry(buf, 'AndroidManifest.xml');
  if (!xml) throw new Error(`${apkPath} has no AndroidManifest.xml`);
  return walk(xml);
}
