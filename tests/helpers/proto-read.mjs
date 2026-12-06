// Reading the protobuf AndroidManifest.xml an AAB carries, so a test can ask the bundle the same
// questions it asks the APK's binary AXML manifest: which attributes sit on the activity, what the
// SDK range is, which components are declared.
//
// The schema is aapt2's (Resources.proto / XmlNode):
//   XmlNode      { element=1 }
//   XmlElement   { namespace_declaration=1, namespace_uri=2, name=3, attribute=4, child=5 }
//   XmlAttribute { namespace_uri=1, name=2, value=3, resource_id=5, compiled_item=6 }
//   Item         { ref=1, str=2, file=5, prim=7 }
//   Primitive    { int_decimal_value=6, boolean_value=8 }
//
// Only the parts a manifest uses are decoded, and an unknown wire type is an error rather than a
// silent skip: a reader that quietly ignores what it does not understand would pass a manifest the
// platform cannot read.

function varint(buf, i) {
  let val = 0, shift = 0, b;
  do {
    if (i >= buf.length) throw new Error('proto: truncated varint');
    b = buf[i++];
    val += (b & 0x7f) * 2 ** shift;
    shift += 7;
  } while (b & 0x80);
  return [val, i];
}

function fields(buf) {
  const out = [];
  let i = 0;
  while (i < buf.length) {
    let k;
    [k, i] = varint(buf, i);
    const no = Math.floor(k / 8), wire = k & 7;
    if (wire === 0) {
      let val;
      [val, i] = varint(buf, i);
      out.push({ no, val });
    } else if (wire === 2) {
      let len;
      [len, i] = varint(buf, i);
      if (i + len > buf.length) throw new Error('proto: truncated field');
      out.push({ no, data: buf.subarray(i, i + len) });
      i += len;
    } else {
      throw new Error(`proto: unsupported wire type ${wire} on field ${no}`);
    }
  }
  return out;
}

const first = (fs, no) => fs.find((f) => f.no === no);

function decodeItem(buf) {
  const fs = fields(buf);
  const prim = first(fs, 7);
  if (prim) {
    const p = fields(prim.data);
    const i = first(p, 6), b = first(p, 8);
    if (i) return { int: i.val };
    if (b) return { bool: !!b.val };
    return {};
  }
  const str = first(fs, 2);
  if (str) {
    const s = first(fields(str.data), 1);
    return { str: s ? s.data.toString('utf8') : '' };
  }
  const ref = first(fs, 1);
  if (ref) {
    const r = first(fields(ref.data), 2);
    return { ref: r ? r.val : 0 };
  }
  return {};
}

function decodeAttribute(buf) {
  const fs = fields(buf);
  const name = first(fs, 2), value = first(fs, 3), resId = first(fs, 5), compiled = first(fs, 6);
  return {
    name: name ? name.data.toString('utf8') : '',
    value: value ? value.data.toString('utf8') : null,
    resId: resId ? resId.val : 0,
    ...(compiled ? decodeItem(compiled.data) : {}),
  };
}

function decodeElement(buf) {
  const fs = fields(buf);
  const name = first(fs, 3);
  return {
    name: name ? name.data.toString('utf8') : '',
    attrs: fs.filter((f) => f.no === 4).map((f) => decodeAttribute(f.data)),
    children: fs.filter((f) => f.no === 5).map((f) => decodeElement(first(fields(f.data), 1).data)),
  };
}

// The root element of a proto manifest file (an XmlNode with element=1).
export function readProtoManifest(buf) {
  const node = first(fields(buf), 1);
  if (!node) throw new Error('proto: not an XmlNode (no element field)');
  return decodeElement(node.data);
}

// Every element in document order, each with its path ('manifest/application/activity').
export function flatten(el, path = '') {
  const here = path ? `${path}/${el.name}` : el.name;
  return [{ path: here, ...el }, ...el.children.flatMap((c) => flatten(c, here))];
}

export const attrOf = (el, name) => el.attrs.find((a) => a.name === name);
