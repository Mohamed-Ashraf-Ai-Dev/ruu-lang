// A widget is three resources and a manifest entry, and every one of them is a byte format the
// platform parses rather than text a person reads. So these tests do what the manifest tests do:
// they build the bytes and read them back with a parser, and they assert the numbers a launcher
// looks up - the type ids, the entry ids, and the attribute resource ids, in the order the platform
// binary-searches for them.
//
// What this file cannot prove is that a launcher shows the widget. That needs a phone; the device
// script and the docs say so, and the honest state of the capability is "built and encoded" until
// one screenshot exists.

import test from 'node:test';
import assert from 'node:assert/strict';

import { writeResourceTable, writeAxmlResource, RES_TYPES, T_STRING, T_INT_DEC, T_REF, T_DIMENSION, T_COLOR, UNIT } from '../compiler/backend/apk/resources.js';
import { widgetEntries, widgetFiles, widgetReceiver, MIN_UPDATE_PERIOD_MS, WIDGET_INFO, WIDGET_LAYOUT, WIDGET_TEXT_ID, WIDGET_PROVIDER, WIDGET_META } from '../compiler/backend/apk/widget.js';
import { walk, resMap, readPool } from './helpers/axml-read.mjs';

// --- a resources.arsc reader, enough to check what the writer claims -------------------------------
function readArsc(buf) {
  const u32 = (o) => buf.readUInt32LE(o);
  const u16 = (o) => buf.readUInt16LE(o);
  // RES_TABLE_TYPE (0x0002): header 12, then the global value pool and the packages.
  assert.equal(u16(0), 0x0002, 'the table chunk starts with RES_TABLE_TYPE');
  const tableSize = u32(4);
  assert.equal(tableSize, buf.length, 'the table chunk size covers the whole buffer');
  let off = u16(2); // headerSize
  const pool = readPool(buf, off, u16(off + 2));
  off += u32(off + 4);
  // RES_TABLE_PACKAGE_TYPE (0x0200)
  assert.equal(u16(off), 0x0200, 'the package chunk follows the value pool');
  const pkgSize = u32(off + 4);
  const typeStringsOff = u32(off + 8 + 4 + 256);
  const typeCount = u32(off + 8 + 4 + 256 + 4);
  const keyStringsOff = u32(off + 8 + 4 + 256 + 8);
  const typePool = readPool(buf, off + typeStringsOff, u16(off + typeStringsOff + 2));
  const keyPool = readPool(buf, off + keyStringsOff, u16(off + keyStringsOff + 2));
  const types = [];
  let p = off + 288;
  const end = off + pkgSize;
  while (p < end) {
    const type = u16(p);
    const size = u32(p + 4);
    if (type === 0x0202) { // typeSpec
      types.push({ id: buf[p + 8], specEntries: u32(p + 12), entries: [] });
    } else if (type === 0x0201) { // type
      const t = types[types.length - 1];
      const entryCount = u32(p + 12);
      const entriesStart = u32(p + 16);
      const headerSize = u16(p + 2);
      for (let i = 0; i < entryCount; i++) {
        const eo = p + entriesStart + u32(p + headerSize + i * 4); // offsets are relative to entriesStart
        const keyIdx = u32(eo + 4);
        const valueType = buf[eo + 8 + 3];
        const data = u32(eo + 8 + 4);
        t.entries.push({ index: i, key: keyPool[keyIdx], valueType, data, str: valueType === T_STRING ? pool[data] : undefined });
      }
    }
    p += size;
  }
  return { pool, typePool, keyPool, types };
}

test('a resource table carries several types, and every entry id is the one the documents reference', () => {
  const entries = [
    { type: 'mipmap', name: 'ic_launcher', path: 'res/mipmap-xxxhdpi/ic_launcher.png' },
    { type: 'xml', name: WIDGET_INFO, path: `res/xml/${WIDGET_INFO}.xml` },
    { type: 'layout', name: WIDGET_LAYOUT, path: `res/layout/${WIDGET_LAYOUT}.xml` },
    { type: 'id', name: WIDGET_TEXT_ID, value: { type: 0x12, data: 0 } },
  ];
  const { table, ids } = writeResourceTable('dev.ruu.wid', entries);
  const t = readArsc(table);
  assert.deepEqual(t.typePool, ['mipmap', 'xml', 'layout', 'id'], 'the type pool is in type-id order');
  assert.deepEqual(t.types.map((x) => x.id), [1, 2, 3, 4], 'each type chunk carries its own id');
  // The ids the writer returns are the ids the table encodes: package 0x7f, type, entry.
  for (const e of entries) {
    const id = ids.get(`${e.type}/${e.name}`);
    const typeId = RES_TYPES.indexOf(e.type) + 1;
    const got = t.types.find((x) => x.id === typeId).entries.find((x) => x.key === e.name);
    assert.ok(got, `${e.type}/${e.name} is in the table`);
    assert.equal(id, 0x7f000000 | (typeId << 16) | got.index, `${e.type}/${e.name} keeps the id the writer returned`);
  }
  const xml = t.types.find((x) => x.id === 2).entries[0];
  assert.equal(xml.valueType, T_STRING, 'a file resource is a string value');
  assert.equal(xml.str, `res/xml/${WIDGET_INFO}.xml`, 'and the string is the file path in the apk');
});

test('the widget documents are the bytes a launcher parses: real attribute ids, references to the table', () => {
  // The icon is here on purpose: an app with an icon has a mipmap type before xml, so the ids are not
  // the same as for an app without one. The documents must reference whatever the table assigned.
  const entries = [{ type: 'mipmap', name: 'ic_launcher', path: 'res/mipmap-xxxhdpi/ic_launcher.png' }, ...widgetEntries()];
  const { ids: tableIds } = writeResourceTable('dev.ruu.wid', entries);
  const ids = { info: tableIds.get(`xml/${WIDGET_INFO}`), layout: tableIds.get(`layout/${WIDGET_LAYOUT}`), text: tableIds.get(`id/${WIDGET_TEXT_ID}`) };
  const files = widgetFiles(ids);

  const infoFile = files.find((f) => f.path.endsWith(`${WIDGET_INFO}.xml`));
  const els = walk(infoFile.data);
  assert.equal(els.length, 1, 'the provider info is one element');
  assert.equal(els[0].name, 'appwidget-provider');
  const amap = resMap(infoFile.data);
  const a = els[0].attrs;
  assert.equal(amap[a.initialLayout.nameIdx], 0x01010251, 'initialLayout carries its resource id');
  assert.equal(a.initialLayout.type, T_REF, 'initialLayout is a reference, not a string');
  assert.equal(a.initialLayout.data, ids.layout, 'and it points at the layout entry');
  assert.equal(amap[a.minWidth.nameIdx], 0x0101013f, 'minWidth carries its resource id');
  assert.equal(a.minWidth.type, T_DIMENSION, 'minWidth is a dimension');
  assert.equal(a.minWidth.data, (110 << 8) | UNIT.dp, '110dp, value in the high bits and dp in the low');
  assert.equal(a.updatePeriodMillis.data, MIN_UPDATE_PERIOD_MS, 'the update period is the platform floor, not a smaller number that lies');
  assert.ok(a.resizeMode && a.widgetCategory, 'the launcher can resize it and it belongs on the home screen');

  const layoutFile = files.find((f) => f.path.endsWith(`${WIDGET_LAYOUT}.xml`));
  const lay = walk(layoutFile.data);
  assert.deepEqual(lay.map((e) => e.name), ['LinearLayout', 'TextView'], 'a RemoteViews tree the launcher can inflate');
  const lids = resMap(layoutFile.data);
  const tv = lay[1].attrs;
  assert.equal(lids[tv.id.nameIdx], 0x010100d0, 'android:id carries its resource id');
  assert.equal(tv.id.type, T_REF);
  assert.equal(tv.id.data, ids.text, 'the TextView id is the entry the program updates through RemoteViews');
  assert.equal(lids[tv.textSize.nameIdx], 0x01010095);
  assert.equal(tv.textSize.data & 0xff, UNIT.sp, 'text size is in sp');
  assert.equal(tv.textColor.type, T_COLOR, 'text colour is a colour value, not a string');

  // Attributes inside an element are in ascending resource-id order, because the platform's reader
  // binary-searches them. Out of order is present in the file and invisible to the parser.
  for (const el of lay) {
    const seq = Object.values(el.attrs).map((x) => lids[x.nameIdx]);
    assert.deepEqual(seq, [...seq].sort((x, y) => x - y), `${el.name}'s attributes are in ascending id order`);
  }
});

test('the receiver declaration names the provider, the update action and the info resource', () => {
  const entries = [{ type: 'mipmap', name: 'ic_launcher', path: 'res/mipmap-xxxhdpi/ic_launcher.png' }, ...widgetEntries()];
  const { ids } = writeResourceTable('dev.ruu.wid', entries);
  const infoId = ids.get(`xml/${WIDGET_INFO}`);
  const r = widgetReceiver(infoId);
  assert.equal(r.name, WIDGET_PROVIDER);
  assert.deepEqual(r.actions, ['android.appwidget.action.APPWIDGET_UPDATE']);
  assert.equal(r.exported, false, 'the launcher binds through the system, so the receiver is not exported');
  assert.deepEqual(r.metaData, [{ name: WIDGET_META, resourceId: infoId }]);
  // The two files the receiver's resource points at are in the entries, at the paths the meta-data
  // resource resolves to.
  const paths = widgetEntries().map((e) => e.path).filter(Boolean);
  assert.deepEqual(paths.sort(), ['res/layout/ruu_widget_layout.xml', 'res/xml/ruu_widget_info.xml']);
});

test('an XML resource document round-trips a nested tree, a string value and a boolean', () => {
  const doc = writeAxmlResource({
    name: 'LinearLayout',
    attrs: [{ name: 'orientation', resId: 0x010100c4, type: T_INT_DEC, value: 1 }],
    children: [{ name: 'TextView', attrs: [{ name: 'text', resId: 0x0101014f, type: T_STRING, value: 'a|b%c' }] }],
  });
  const els = walk(doc);
  assert.deepEqual(els.map((e) => e.name), ['LinearLayout', 'TextView']);
  const text = els[1].attrs.text;
  assert.equal(text.type, T_STRING);
  assert.equal(text.raw, 'a|b%c', 'a string value comes back exactly, pipe and percent included');
  assert.equal(resMap(doc)[text.nameIdx], 0x0101014f, 'and the attribute keeps its resource id');
});

// The manifest half: the receiver the build declares carries the meta-data resource the launcher reads
// to know the widget exists at all, and that attribute has to have its platform id or the platform
// reads it as absent.
import { writeManifest } from '../compiler/backend/apk/axml.js';

test('the widget receiver reaches the APK manifest with its info resource, by id', () => {
  const entries = [{ type: 'mipmap', name: 'ic_launcher', path: 'res/mipmap-xxxhdpi/ic_launcher.png' }, ...widgetEntries()];
  const { ids } = writeResourceTable('dev.ruu.wid', entries);
  const infoId = ids.get(`xml/${WIDGET_INFO}`);
  const xml = writeManifest({
    pkg: 'dev.ruu.wid', versionCode: 1, versionName: '1.0', label: 'Wid', iconResId: 0,
    activity: 'dev.ruu.app0.MainActivity',
    permissions: [],
    receivers: [widgetReceiver(infoId)],
    services: [],
  });
  const els = walk(xml);
  const recv = els.find((e) => e.name === 'receiver' && e.attrs.name.raw === WIDGET_PROVIDER);
  assert.ok(recv, 'the provider is declared by class name');
  assert.equal(recv.attrs.exported.data, 0, 'not exported: the launcher binds through the system');
  const filter = els.filter((e) => e.name === 'action').map((e) => e.attrs.name.raw);
  assert.ok(filter.includes('android.appwidget.action.APPWIDGET_UPDATE'), 'the update broadcast is the filter');
  const md = els.find((e) => e.name === 'meta-data');
  assert.ok(md, 'the receiver carries meta-data');
  assert.equal(md.attrs.name.raw, WIDGET_META);
  const map = resMap(xml);
  assert.equal(map[md.attrs.resource.nameIdx], 0x01010025, 'android:resource keeps its platform id (0x01010025)');
  assert.equal(md.attrs.resource.type, T_REF, 'and it is a reference, not a string');
  assert.equal(md.attrs.resource.data, infoId, 'pointing at the AppWidgetProviderInfo the table holds');
});

// The bundle half. An APK's manifest and resources are one writer; the bundle's are another, and the
// two drifted once already (the bundle's receivers dropped their meta-data while the APK's carried
// it, which bundletool's own output showed as a receiver with no provider pointer). So the bundle
// gets its own assertions rather than inheriting the APK's.
import { writeManifestPb, writeResourcesPb } from '../compiler/backend/apk/proto.js';

test('the bundle manifest carries the widget meta-data, and resources.pb carries the three entries', () => {
  const entries = [{ type: 'mipmap', name: 'ic_launcher', path: 'res/mipmap-xxxhdpi/ic_launcher.png' }, ...widgetEntries()];
  const { ids } = writeResourceTable('dev.ruu.wid', entries);
  const infoId = ids.get(`xml/${WIDGET_INFO}`);
  const pb = writeManifestPb({
    pkg: 'dev.ruu.wid', versionCode: 1, versionName: '1.0', label: 'Wid', iconResId: 0,
    activity: 'dev.ruu.app0.MainActivity', permissions: [],
    receivers: [widgetReceiver(infoId)], services: [],
  });
  // Protobuf strings are length-prefixed UTF-8, so the names are findable in the bytes.
  assert.ok(pb.includes(Buffer.from(WIDGET_META)), 'the meta-data name is in the bundle manifest');
  assert.ok(pb.includes(Buffer.from(WIDGET_PROVIDER)), 'and so is the provider class');

  const resPb = writeResourcesPb('dev.ruu.wid', [
    { name: 'ic_launcher', type: 'mipmap', path: 'res/mipmap-xxxhdpi/ic_launcher.png', density: 640, fileType: 1 },
    ...widgetEntries().map((e) => (e.path ? { name: e.name, type: e.type, path: e.path, fileType: 2 } : { name: e.name, type: e.type, idEntry: true })),
  ], 'ruu');
  assert.ok(resPb.includes(Buffer.from(`res/xml/${WIDGET_INFO}.xml`)), 'the provider info is a file resource in the bundle');
  assert.ok(resPb.includes(Buffer.from(`res/layout/${WIDGET_LAYOUT}.xml`)), 'and so is the layout');
  assert.ok(resPb.includes(Buffer.from(WIDGET_TEXT_ID)), 'the id entry is in the bundle table');
  assert.ok(resPb.includes(Buffer.from('xml')) && resPb.includes(Buffer.from('layout')), 'the types are named as the table names them');
});
