// apk/resources.js: the resource table and the binary XML writer for resource files.
//
// Until a widget existed, the only resource an app carried was its launcher icon: one mipmap entry,
// one file, written by a 56-line function that assumed exactly that shape. A widget needs three more
// kinds of resource - an `xml` file holding its AppWidgetProviderInfo, a `layout` file holding the
// RemoteViews tree the launcher inflates, and `id` entries for the views the layout names - and a
// receiver that points at the first of them by id.
//
// So this file generalises both halves:
//   writeResourceTable(pkg, entries)  many types, many entries, file references and inline values
//   writeAxmlResource(root)           an arbitrary binary XML document, for res/xml and res/layout
//
// Both are byte formats the platform parses, so both are written the way aapt2 writes them: the
// type pool is ordered by type id, each type has its own spec and type chunks, attributes inside an
// element are in ascending resource-id order (Android's reader binary-searches that order, and an
// attribute out of order is present in the file and invisible to the parser), and every attribute
// carries the platform resource id it was verified against in android-35's android.jar.

import { readFileSync } from 'node:fs';

function u16(n) { const b = Buffer.alloc(2); b.writeUInt16LE(n & 0xffff); return b; }
function u32(n) { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; }
function chunkHeader(type, headerSize, size) { return Buffer.concat([u16(type), u16(headerSize), u32(size)]); }

// UTF-8 string pool, deduplicated. Same encoding axml.js uses for the manifest: a UTF-8 pool with
// the length prefix in bytes and the character count before it.
function stringPool(strings) {
  const uniq = [];
  const idx = new Map();
  for (const s of strings) if (!idx.has(s)) { idx.set(s, uniq.length); uniq.push(s); }
  const dataParts = [];
  const offsets = [];
  let off = 0;
  for (const s of uniq) {
    const b = Buffer.from(s, 'utf8');
    offsets.push(off);
    const lenBytes = b.length < 128 ? [b.length] : [0x80 | (b.length >> 8), b.length & 0xff];
    const ulenBytes = s.length < 128 ? [s.length] : [0x80 | (s.length >> 8), s.length & 0xff];
    const ent = Buffer.concat([Buffer.from(ulenBytes), Buffer.from(lenBytes), b, Buffer.from([0])]);
    dataParts.push(ent);
    off += ent.length;
  }
  const headerSize = 28;
  const stringsStart = headerSize + uniq.length * 4;
  let size = stringsStart + off;
  const pad = (4 - (size % 4)) % 4;
  size += pad;
  const header = Buffer.concat([
    chunkHeader(0x0001, headerSize, size),
    u32(uniq.length), u32(0), u32(0x00000100), u32(stringsStart), u32(0),
  ]);
  return { buf: Buffer.concat([header, ...offsets.map(u32), ...dataParts, Buffer.alloc(pad)]), idx };
}

// Res_value data types (androidfw/ResourceTypes.h).
export const T_REF = 0x01;
export const T_STRING = 0x03;
export const T_FLOAT = 0x04;
export const T_DIMENSION = 0x05;
export const T_INT_DEC = 0x10;
export const T_INT_BOOL = 0x12;
export const T_COLOR = 0x1c;

// Complex dimension units, from ComplexUnit: px=0, dip=1, sp=2. A dimension is the value in the high
// 24 bits and the unit in the low 8, which is why 16dp is (16 << 8) | 1.
export const UNIT = { px: 0, dp: 1, dip: 1, sp: 2 };

// The type order is fixed here and both writers read it, because an id is (package, type, entry) and
// a reference written against one order and read against another is a reference to the wrong
// resource. Adding a type appends; it never renumbers.
export const RES_TYPES = ['mipmap', 'xml', 'layout', 'id', 'style'];

// A config is why one resource can answer differently on different devices: the launch screen's style
// carries the splash attributes the platform only reads from API 31, and the same style in the default
// config is what every older device gets. Only the axis this build needs is encoded (sdkVersion), and
// it is encoded where aapt2 puts it, because a config field written at the wrong offset is a config the
// platform reads as a different one and selects for the wrong device.
function configBytes(cfg) {
  const b = Buffer.alloc(64);
  b.writeUInt32LE(64, 0); // ResTable_config.size: 64 is a full config, and the platform reads by this size
  if (cfg && cfg.sdkVersion) b.writeUInt16LE(cfg.sdkVersion, 24); // u16 sdkVersion, after mcc/mnc/locale/orientation/density/keyboard/screen
  return b;
}
const configKey = (cfg) => (cfg && cfg.sdkVersion ? `sdk${cfg.sdkVersion}` : 'default');

// A style is a bag: ResTable_entry with the complex flag, then a parent reference, an item count, and
// one ResTable_map per item. The count is not decoration - the platform reads exactly that many items
// and ignores the rest of the entry - so it is written from the list, never left at zero.
function bagBytes(e, keyIdx, resolveRef) {
  // A map is { name: the attribute's resource id, value: a Res_value }. `ref` is a reference to another
  // entry of this table and it is the VALUE, never the name: writing it as the name makes the platform
  // read the item as an attribute nobody declared, and the value comes out null.
  const maps = (e.items ?? []).map((it) => {
    const type = it.type ?? (it.ref !== undefined ? T_REF : T_INT_DEC);
    if (it.resId === undefined) throw new Error(`resources: item of style '${e.name}' has no resId (the attribute it sets)`);
    const data = it.ref !== undefined ? resolveRef(it.ref) : (it.data ?? 0);
    return Buffer.concat([u32(it.resId), u16(8), Buffer.from([0, type]), u32(data)]);
  });
  return Buffer.concat([
    u16(16), u16(0x0001), u32(keyIdx), // ResTable_map_entry{size, flags=FLAG_COMPLEX, key}
    u32(e.parent ?? 0), u32(maps.length), // parent id, item count
    ...maps,
  ]);
}

// entries: [{ type, name, path }] for a file, [{ type, name, value: {type, data} }] for an inline
// value, or [{ type: 'style', name, parent?, items: [{ resId | ref, type, data }], config? }] for a bag.
// An entry may carry a config ({ sdkVersion: 31 }) and then shares its name - and its id - with the
// same-named entry in another config. Returns the table plus the id of every entry, so a caller that
// has to write a reference (android:initialLayout="@layout/x", android:theme="@style/x") uses the
// same number the table carries.
export function writeResourceTable(pkgName, entries) {
  const byType = new Map();
  for (const e of entries) {
    const t = e.type ?? 'mipmap';
    if (!RES_TYPES.includes(t)) throw new Error(`resources: type '${t}' is not one of ${RES_TYPES.join(', ')}`);
    if (!byType.has(t)) byType.set(t, []);
    byType.get(t).push(e);
  }
  const types = RES_TYPES.filter((t) => byType.has(t));
  // An id is (package, type, entry) and the entry index is the name's position within its type in
  // first-seen order across every config: a style and its API 31 variant are one entry with two
  // configs, not two entries, or the reference written in the manifest would point at only one of them.
  const indexByType = new Map();
  const ids = new Map();
  for (let ti = 0; ti < types.length; ti++) {
    const m = new Map();
    for (const e of byType.get(types[ti])) if (!m.has(e.name)) m.set(e.name, m.size);
    indexByType.set(types[ti], m);
    for (const [name, i] of m) ids.set(`${types[ti]}/${name}`, 0x7f000000 | ((ti + 1) << 16) | i);
  }
  const resolveRef = (ref) => {
    const id = ids.get(ref);
    if (id === undefined) throw new Error(`resources: '${ref}' is not an entry in this table, so it cannot be referenced`);
    return id;
  };
  // Every file path is a string value in the table's global value pool.
  const valuePool = stringPool(entries.filter((e) => e.path !== undefined).map((e) => e.path));
  const keyPool = stringPool(entries.map((e) => e.name));
  const typePool = stringPool(types);

  const chunks = [];
  for (let ti = 0; ti < types.length; ti++) {
    const t = types[ti];
    const index = indexByType.get(t);
    const typeId = ti + 1;
    // One spec per type, over every entry name the type has in any config.
    chunks.push(Buffer.concat([
      chunkHeader(0x0202, 16, 16 + index.size * 4),
      Buffer.from([typeId, 0]), u16(0), u32(index.size), ...Array.from({ length: index.size }, () => u32(0)),
    ]));
    // Then one type chunk per config, default first and the rest in ascending sdkVersion, so a reader
    // that takes the first chunk it can use finds the default one first.
    const groups = new Map();
    for (const e of byType.get(t)) {
      const k = configKey(e.config);
      if (!groups.has(k)) groups.set(k, { cfg: e.config, list: [] });
      groups.get(k).list.push(e);
    }
    const ordered = [...groups.values()].sort((a, b) => (a.cfg?.sdkVersion ?? 0) - (b.cfg?.sdkVersion ?? 0));
    for (const g of ordered) {
      // Every entry name gets a slot in this chunk; one this config does not define is NO_ENTRY, which
      // is how the table says "no value here" rather than pointing at another config's entry.
      const slots = new Array(index.size).fill(null);
      for (const e of g.list) slots[index.get(e.name)] = e;
      const entBytes = [];
      const entOffsets = [];
      let off = 0;
      for (const e of slots) {
        if (!e) { entOffsets.push(0xffffffff); continue; }
        const v = e.path !== undefined
          ? { type: T_STRING, data: valuePool.idx.get(e.path) }
          : { type: e.value?.type ?? T_STRING, data: e.value?.data ?? 0 };
        const ent = e.items !== undefined
          ? bagBytes(e, keyPool.idx.get(e.name), resolveRef)
          : Buffer.concat([
            u16(8), u16(0), u32(keyPool.idx.get(e.name)), // ResTable_entry{size, flags, key}
            u16(8), Buffer.from([0, v.type]), u32(v.data), // Res_value{size, res0, dataType, data}
          ]);
        entOffsets.push(off);
        entBytes.push(ent);
        off += ent.length;
      }
      const headerSize = 20 + 64;
      const entriesStart = headerSize + index.size * 4;
      chunks.push(Buffer.concat([
        chunkHeader(0x0201, headerSize, entriesStart + off),
        Buffer.from([typeId, 0]), u16(0), u32(index.size), u32(entriesStart),
        configBytes(g.cfg),
        ...entOffsets.map(u32),
        ...entBytes,
      ]));
    }
  }

  const pkgHeaderSize = 288;
  const typeStringsOff = pkgHeaderSize;
  const keyStringsOff = typeStringsOff + typePool.buf.length;
  const pkgBody = Buffer.concat([typePool.buf, keyPool.buf, ...chunks]);
  const pkg = Buffer.concat([
    chunkHeader(0x0200, pkgHeaderSize, pkgHeaderSize + pkgBody.length),
    u32(0x7f), Buffer.alloc(256), // id + name (char16[128])
    u32(typeStringsOff), u32(types.length), u32(keyStringsOff), u32(keyPool.idx.size),
    u32(0),
  ]);
  // char16[128]: 127 characters and a NUL. A longer package name is truncated rather than refused;
  // Android resolves these by id, not by this string.
  pkg.write(pkgName.length > 127 ? pkgName.slice(0, 127) : pkgName, 12, 'utf16le');
  const table = Buffer.concat([
    chunkHeader(0x0002, 12, 12 + valuePool.buf.length + pkgHeaderSize + pkgBody.length),
    u32(1), valuePool.buf, pkg.subarray(0, pkgHeaderSize), pkgBody,
  ]);
  return { table, ids };
}

// ---------------------------------------------------------------------------------------------
// Binary XML for a resource file (res/xml/*.xml, res/layout/*.xml).
//
// The document is described as data, not written by hand:
//   { name: 'LinearLayout', attrs: [{ name, resId, type, value }], children: [...] }
// `type` is one of the T_* constants above. A string value is interned into the pool; a ref value is
// a resource id the caller took from writeResourceTable.
//
// There is no namespace other than android, because that is all a widget's two files use, and a
// namespace prefix that is declared and unused is a parser warning nobody reads.
const ANDROID_NS = 'http://schemas.android.com/apk/res/android';

function attrBytes(nsIdx, nameIdx, rawIdx, type, data) {
  return Buffer.concat([u32(nsIdx), u32(nameIdx), u32(rawIdx), u16(8), Buffer.from([0, type]), u32(data)]);
}
function startElBytes(nameIdx, attrs, nsIdx) {
  const size = 36 + attrs.length * 20;
  return Buffer.concat([
    chunkHeader(0x0102, 16, size),
    u32(0xffffffff), u32(0xffffffff), // line, comment
    u32(nsIdx), u32(nameIdx),
    u16(20), u16(20), u16(attrs.length), u16(0), u16(0), u16(0),
    ...attrs,
  ]);
}
function endElBytes(nameIdx, nsIdx) {
  return Buffer.concat([chunkHeader(0x0103, 16, 24), u32(0xffffffff), u32(0xffffffff), u32(nsIdx), u32(nameIdx)]);
}

export function writeAxmlResource(root) {
  const strings = [ANDROID_NS];
  const walkCollect = (el) => {
    strings.push(el.name);
    for (const a of el.attrs || []) {
      strings.push(a.name);
      if (a.type === T_STRING) strings.push(a.value);
      if (a.raw !== undefined) strings.push(a.raw);
    }
    for (const c of el.children || []) walkCollect(c);
  };
  walkCollect(root);
  const sp = stringPool(strings);
  const i = (s) => sp.idx.get(s);

  const chunks = [];
  chunks.push(Buffer.concat([chunkHeader(0x0100, 16, 24), u32(0xffffffff), u32(0xffffffff), u32(i(ANDROID_NS)), u32(i(ANDROID_NS))]));
  const emit = (el) => {
    const attrs = (el.attrs || []).map((a) => {
      const nameIdx = i(a.name);
      const rawIdx = a.type === T_STRING ? i(a.value) : (a.raw !== undefined ? i(a.raw) : 0xffffffff);
      const data = a.type === T_STRING ? i(a.value) : (a.data !== undefined ? a.data : a.value);
      return { resId: a.resId, buf: attrBytes(i(ANDROID_NS), nameIdx, rawIdx, a.type, data) };
    });
    // Ascending resource id, the order the platform's reader binary-searches for.
    attrs.sort((x, y) => (x.resId ?? 0xffffffff) - (y.resId ?? 0xffffffff));
    chunks.push(startElBytes(i(el.name), attrs.map((a) => a.buf), i(ANDROID_NS)));
    for (const c of el.children || []) emit(c);
    chunks.push(endElBytes(i(el.name), i(ANDROID_NS)));
  };
  emit(root);
  chunks.push(Buffer.concat([chunkHeader(0x0101, 16, 24), u32(0xffffffff), u32(0xffffffff), u32(i(ANDROID_NS)), u32(i(ANDROID_NS))]));

  // The resource map (RES_XML_RESOURCE_MAP_TYPE) is an array indexed by STRING POOL INDEX: entry i is
  // the resource id of the string at index i, or 0 when that string is not an attribute name. The
  // platform identifies an attribute by this id and never by its name, so an attribute whose name is
  // in the pool and whose slot here is 0 is an attribute the platform ignores - present in the file,
  // invisible to the parser. (The manifest writer gets away with a compact list only because it puts
  // its attribute names first in the pool; this writer has no such order, so it writes the real map.)
  const idsByName = new Map();
  const walkAttrs = (el) => {
    for (const a of el.attrs || []) if (a.resId !== undefined) idsByName.set(a.name, a.resId);
    for (const c of el.children || []) walkAttrs(c);
  };
  walkAttrs(root);
  const poolLen = sp.idx.size;
  const resMapIds = [];
  for (let k = 0; k < poolLen; k++) resMapIds.push(0);
  for (const [name, id] of idsByName) {
    const k = sp.idx.get(name);
    if (k !== undefined) resMapIds[k] = id;
  }
  const resMap = Buffer.concat([chunkHeader(0x0180, 8, 8 + resMapIds.length * 4), ...resMapIds.map(u32)]);
  const body = Buffer.concat([sp.buf, resMap, ...chunks]);
  return Buffer.concat([chunkHeader(0x0003, 8, 8 + body.length), body]);
}

export function readFileBytes(path) { return readFileSync(path); }
