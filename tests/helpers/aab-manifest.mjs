// Read the manifest an AAB carries, so a test can compare it with the APK's.
//
// The AAB route writes the same manifest as protobuf (aapt2's Resources.proto: XmlNode/XmlElement/
// XmlAttribute) instead of binary XML. Both writers are fed the same build spec, and this reads the
// AAB side back out of the bytes so the comparison is between what shipped, not between two calls.

// Minimal protobuf reader: returns [{field, wire, value}] where value is a BigInt for varints and a
// Buffer for length-delimited fields.
function fields(buf) {
  const out = [];
  let p = 0;
  const varint = () => {
    let shift = 0n, val = 0n;
    for (;;) {
      const b = buf[p++];
      val |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) break;
      shift += 7n;
    }
    return val;
  };
  while (p < buf.length) {
    const k = varint();
    const field = Number(k >> 3n), wire = Number(k & 7n);
    if (wire === 0) out.push({ field, wire, value: varint() });
    else if (wire === 2) {
      const len = Number(varint());
      out.push({ field, wire, value: buf.subarray(p, p + len) });
      p += len;
    } else if (wire === 1) { out.push({ field, wire, value: buf.subarray(p, p + 8) }); p += 8; }
    else if (wire === 5) { out.push({ field, wire, value: buf.subarray(p, p + 4) }); p += 4; }
    else throw new Error(`aab-manifest: unsupported wire type ${wire}`);
  }
  return out;
}

const str = (f) => (f && f.wire === 2 ? f.value.toString('utf8') : null);

// XmlAttribute: 1 namespace_uri, 2 name, 3 value, 5 resource_id, 6 compiled_item
function readAttr(buf) {
  const f = fields(buf);
  const get = (n) => f.find((x) => x.field === n);
  const attr = { ns: str(get(1)), name: str(get(2)), value: str(get(3)), resId: get(5) ? Number(get(5).value) : null };
  const item = get(6);
  if (item) {
    const inner = fields(item.value);
    const prim = inner.find((x) => x.field === 7);
    const s = inner.find((x) => x.field === 2);
    if (prim) {
      const pv = fields(prim.value);
      const int = pv.find((x) => x.field === 6), bool = pv.find((x) => x.field === 8);
      if (int) attr.int = Number(int.value);
      if (bool) attr.bool = Number(bool.value) !== 0;
    } else if (s) {
      const sv = fields(s.value);
      attr.str = str(sv.find((x) => x.field === 1));
    }
  }
  return attr;
}

// XmlElement: 3 name, 4 attribute, 5 child (each child is an XmlNode whose field 1 is an element)
function readElement(buf) {
  const f = fields(buf);
  const el = { name: str(f.find((x) => x.field === 3)), attrs: [], children: [] };
  for (const a of f.filter((x) => x.field === 4)) el.attrs.push(readAttr(a.value));
  for (const c of f.filter((x) => x.field === 5)) {
    const node = fields(c.value);
    const inner = node.find((x) => x.field === 1);
    if (inner) el.children.push(readElement(inner.value));
  }
  return el;
}

// The AAB manifest writer returns an XmlNode (field 1 = element); accept either shape.
export function readAabManifest(buf) {
  const f = fields(buf);
  const wrapped = f.find((x) => x.field === 1);
  return readElement(wrapped ? wrapped.value : buf);
}

// Every element in document order.
export function flatten(el, out = []) {
  out.push(el);
  for (const c of el.children) flatten(c, out);
  return out;
}

// The permissions an AAB manifest declares, in the shape the APK reader gives:
// [{name, maxSdkVersion}], sorted by name.
export function aabPermissions(root) {
  const out = [];
  for (const el of flatten(root)) {
    if (el.name !== 'uses-permission') continue;
    const name = el.attrs.find((a) => a.name === 'name');
    const max = el.attrs.find((a) => a.name === 'maxSdkVersion');
    out.push(max ? { name: name && name.value, maxSdkVersion: max.int } : { name: name && name.value });
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
