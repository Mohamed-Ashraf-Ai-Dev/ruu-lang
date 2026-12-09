// The launch screen is a style resource with two configs, and the manifest points at it. Both are byte
// formats the platform parses, so these tests write them and read them back: the config chunks, the bag
// entries inside them, the platform attribute ids, and the reference the manifest carries.
//
// What this file cannot prove is what a phone paints. aapt2 reading the built APK is the strongest host
// evidence there is (`aapt2 dump resources` prints the style, both configs and every item), and the docs
// row says so; the first-frame behaviour needs a device.

import test from 'node:test';
import assert from 'node:assert/strict';

import { writeResourceTable, T_COLOR, T_REF, RES_TYPES } from '../compiler/backend/apk/resources.js';
import { splashEntries, parseSplash, parseColor, SPLASH_STYLE, SPLASH_ICON, SPLASH_ATTR, THEME_FULLSCREEN, THEME_WINDOWED } from '../compiler/backend/apk/splash.js';
import { manifestSpec, resourcePbEntries } from '../compiler/backend/apk/build_android.js';
import { writeResourcesPb } from '../compiler/backend/apk/proto.js';
import { writeManifest } from '../compiler/backend/apk/axml.js';
import { walk, resMap } from './helpers/axml-read.mjs';

// --- a resources.arsc reader that understands configs and bag entries ------------------------------
function readArsc(buf) {
  const u32 = (o) => buf.readUInt32LE(o);
  const u16 = (o) => buf.readUInt16LE(o);
  assert.equal(u16(0), 0x0002, 'the table chunk starts with RES_TABLE_TYPE');
  let off = u16(2);
  off += u32(off + 4); // skip the global value pool
  assert.equal(u16(off), 0x0200, 'the package chunk follows the value pool');
  const pkgSize = u32(off + 4);
  const typeStringsOff = u32(off + 8 + 4 + 256);
  const keyStringsOff = u32(off + 8 + 4 + 256 + 8);
  const types = [];
  let p = off + 288;
  const end = off + pkgSize;
  while (p < end) {
    const chunkType = u16(p);
    const size = u32(p + 4);
    if (chunkType === 0x0202) {
      types.push({ id: buf[p + 8], entries: [], configs: [] });
    } else if (chunkType === 0x0201) {
      const t = types[types.length - 1];
      const entryCount = u32(p + 12);
      const entriesStart = u32(p + 16);
      const headerSize = u16(p + 2);
      const cfgAt = p + 20;
      const cfg = { sdkVersion: buf.readUInt16LE(cfgAt + 24) };
      const entries = [];
      for (let i = 0; i < entryCount; i++) {
        const rel = u32(p + headerSize + i * 4);
        if (rel === 0xffffffff) { entries.push(null); continue; }
        const eo = p + entriesStart + rel;
        const flags = u16(eo + 2);
        const keyIdx = u32(eo + 4);
        if (flags & 0x0001) { // FLAG_COMPLEX: a bag (style)
          const parent = u32(eo + 8);
          const count = u32(eo + 12);
          const items = [];
          for (let k = 0; k < count; k++) {
            const mo = eo + 16 + k * 12;
            items.push({ name: u32(mo), type: buf[mo + 7], data: u32(mo + 8) });
          }
          entries.push({ index: i, key: keyIdx, parent, items });
        } else {
          entries.push({ index: i, key: keyIdx, type: buf[eo + 8 + 3], data: u32(eo + 8 + 4) });
        }
      }
      t.configs.push({ cfg, entries });
    }
    p += size;
  }
  return { types };
}

test('the splash style is one entry in two configs, with the platform attribute ids the jar defines', () => {
  const entries = [
    { type: 'mipmap', name: 'ic_launcher', path: 'res/mipmap-xxxhdpi/ic_launcher.png' },
    ...splashEntries({ color: 0xff101418, iconPath: 'art/launch.png' }, THEME_FULLSCREEN),
  ];
  const { table, ids } = writeResourceTable('dev.ruu.splash', entries);
  const t = readArsc(table);
  // A type id is the position of the type among the types the table HAS, not among the types that
  // exist, so it is read back from the id the writer returned rather than assumed from RES_TYPES.
  const styleId = (ids.get(`style/${SPLASH_STYLE}`) >>> 16) & 0xff;
  const styleType = t.types.find((x) => x.id === styleId);
  assert.ok(styleType, 'the table has a style type');
  assert.equal(styleType.configs.length, 2, 'one type chunk per config');
  const [base, v31] = styleType.configs;
  assert.equal(base.cfg.sdkVersion, 0, 'the default config comes first');
  assert.equal(v31.cfg.sdkVersion, 31, 'and the API 31 config after it');

  const baseEntry = base.entries[0];
  const v31Entry = v31.entries[0];
  assert.equal(baseEntry.index, v31Entry.index, 'both configs carry the same entry index, so one id covers them');
  assert.equal(ids.get(`style/${SPLASH_STYLE}`), 0x7f000000 | (styleType.id << 16) | baseEntry.index, 'the id the manifest uses is the entry the table wrote');
  assert.equal(baseEntry.parent, THEME_FULLSCREEN, 'the style keeps the platform theme as its parent');
  assert.equal(v31Entry.parent, THEME_FULLSCREEN, 'in both configs');

  assert.deepEqual(baseEntry.items, [{ name: SPLASH_ATTR.windowBackground, type: T_COLOR, data: 0xff101418 }], 'below 31 the colour is the window background and nothing else');
  const mipmapId = ids.get(`mipmap/${SPLASH_ICON}`);
  assert.deepEqual(v31Entry.items, [
    { name: SPLASH_ATTR.windowBackground, type: T_COLOR, data: 0xff101418 },
    { name: SPLASH_ATTR.windowSplashScreenBackground, type: T_COLOR, data: 0xff101418 },
    { name: SPLASH_ATTR.windowSplashScreenAnimatedIcon, type: T_REF, data: mipmapId },
  ], 'API 31 gets the splash background and the icon, and the icon item is a reference, not the item name');
  assert.equal(v31Entry.items[2].name, 0x0101062d, 'the icon item is named by the platform attribute id, not by the mipmap id');
});

test('without an image the splash is the colour alone: the platform draws the launcher icon itself', () => {
  const { table, ids } = writeResourceTable('dev.ruu.splash', splashEntries({ color: 0xff000000, iconPath: null }, THEME_WINDOWED));
  const t = readArsc(table);
  assert.ok(!ids.has(`mipmap/${SPLASH_ICON}`), 'no mipmap entry is written when the project supplied no image');
  const styleType = t.types.find((x) => x.id === ((ids.get(`style/${SPLASH_STYLE}`) >>> 16) & 0xff));
  assert.deepEqual(styleType.configs[1].entries[0].items.map((i) => i.name), [SPLASH_ATTR.windowBackground, SPLASH_ATTR.windowSplashScreenBackground], 'two items on API 31: the background twice, and no icon override');
});

test('the manifest activity theme is the style the table assigned, as a reference', () => {
  const spec = manifestSpec({ pkg: 'dev.ruu.splash', label: 'splash', iconPath: undefined, fullscreen: true, themeStyleId: 0x7f020000 });
  assert.equal(spec.themeResId, 0x7f020000, 'manifestSpec takes the assigned style id');
  const els = walk(writeManifest(spec));
  // android:theme is declared on <application>: it is the theme every component inherits, which is
  // why the splash style only has to be named once.
  const application = els.find((e) => e.name === 'application');
  const amap = resMap(writeManifest(spec));
  const themeAttr = application.attrs.theme;
  assert.equal(amap[themeAttr.nameIdx], 0x01010000, 'android:theme carries its platform attribute id');
  assert.equal(themeAttr.type, T_REF, 'the theme is a reference');
  assert.equal(themeAttr.data, 0x7f020000, 'and it points at the splash style');
  // Without a splash the manifest keeps the platform theme it has always used.
  assert.equal(manifestSpec({ pkg: 'dev.ruu.plain', label: 'plain', fullscreen: false }).themeResId, THEME_WINDOWED);
  assert.equal(manifestSpec({ pkg: 'dev.ruu.plain', label: 'plain', fullscreen: true }).themeResId, THEME_FULLSCREEN);
});

test('a splash declaration is checked, not guessed: colours parse and bad fields name themselves', () => {
  assert.equal(parseColor('#101418'), 0xff101418, 'six hex digits mean an opaque colour');
  assert.equal(parseColor('#80101418'), 0x80101418, 'eight hex digits keep the alpha');
  assert.equal(parseColor('101418'), 0xff101418, 'the # is optional');
  assert.throws(() => parseColor('#10141'), /not a colour/, 'five digits is not a colour');
  assert.throws(() => parseColor(123), /must be a string/, 'a number is not a colour');
  assert.deepEqual(parseSplash({ color: '#101418' }), { color: 0xff101418, icon: null }, 'colour alone is a complete declaration');
  assert.deepEqual(parseSplash({ color: '#101418', icon: 'art/launch.png' }), { color: 0xff101418, icon: 'art/launch.png' }, 'an image is optional and kept as a project path');
  assert.equal(parseSplash(undefined), null, 'no declaration is no splash');
  assert.throws(() => parseSplash({}), /needs a "color"/, 'a splash with no colour is refused');
  assert.throws(() => parseSplash({ color: '#101418', duration: 500 }), /unknown field "duration"/, 'a field that does nothing is refused, not ignored');
  assert.throws(() => parseSplash({ color: '#101418', icon: 7 }), /must be a file path/, 'the image is a path');
});

// --- a protobuf reader, enough to read resources.pb back --------------------------------------------
// Field numbers are aapt2's Resources.proto: ResourceTable.package=2, Package.type=3, Type.type_id=1,
// Type.name=2, Type.entry=3, Entry.entry_id=1, Entry.name=2, Entry.config_value=6,
// ConfigValue.config=1, ConfigValue.value=2, Value.compound_value=5, CompoundValue.style=2,
// Style.parent=1, Style.entry=3, Style.Entry.key=3, Style.Entry.item=4, Item.ref=1, Item.prim=7,
// Primitive.color_argb8_value=9, Reference.id=2, Configuration.sdk_version=24.
function varint(buf, i) {
  let out = 0, shift = 0, b;
  do { b = buf[i++]; out += (b & 0x7f) * 2 ** shift; shift += 7; } while (b & 0x80);
  return [out, i];
}
function pb(buf) {
  const out = new Map();
  let i = 0;
  while (i < buf.length) {
    let tag; [tag, i] = varint(buf, i);
    const field = tag >> 3, wire = tag & 7;
    if (wire === 0) { let v; [v, i] = varint(buf, i); if (!out.has(field)) out.set(field, []); out.get(field).push(v); }
    else if (wire === 2) { let len; [len, i] = varint(buf, i); if (!out.has(field)) out.set(field, []); out.get(field).push(buf.subarray(i, i + len)); i += len; }
    else throw new Error(`unexpected wire type ${wire}`);
  }
  return out;
}
const one = (m, f) => (m.get(f) ?? [])[0];
const all = (m, f) => m.get(f) ?? [];

test('the bundle carries the same style on the same id, as one entry with a value per config', () => {
  const resources = [
    { type: 'mipmap', name: 'ic_launcher', path: 'res/mipmap-xxxhdpi/ic_launcher.png' },
    ...splashEntries({ color: 0xff101418, iconPath: 'art/launch.png' }, THEME_FULLSCREEN),
  ];
  const { ids } = writeResourceTable('dev.ruu.splash', resources);
  const table = pb(writeResourcesPb('dev.ruu.splash', resourcePbEntries(resources, ids), 'ruu'));
  const pkg = pb(one(table, 2));
  const types = all(pkg, 3).map((t) => pb(t));
  const names = types.map((t) => Buffer.from(one(t, 2)).toString('utf8'));
  assert.deepEqual(names, ['mipmap', 'style'], 'the bundle has the same two types in the same order as the APK');
  const styleType = types[1];
  const styleId = one(pb(one(styleType, 1)), 1);
  const styleEntry = pb(one(styleType, 3));
  const entryId = one(pb(one(styleEntry, 1)), 1);
  assert.equal(Buffer.from(one(styleEntry, 2)).toString('utf8'), SPLASH_STYLE, 'the entry is the splash style');
  assert.equal((ids.get(`style/${SPLASH_STYLE}`) >>> 16) & 0xff, styleId, 'the type id matches the APK table');
  assert.equal(ids.get(`style/${SPLASH_STYLE}`) & 0xffff, entryId, 'and so does the entry id');

  const configs = all(styleEntry, 6).map((c) => pb(c));
  assert.equal(configs.length, 2, 'one value per config');
  const cfgOf = (c) => one(pb(one(c, 1)), 24) ?? 0;
  assert.deepEqual(configs.map(cfgOf), [0, 31], 'default first, then API 31');
  const styleOf = (c) => pb(one(pb(one(pb(one(c, 2)), 5)), 2));
  const base = styleOf(configs[0]);
  const v31 = styleOf(configs[1]);
  assert.equal(one(pb(one(base, 1)), 2), THEME_FULLSCREEN, 'the parent is the platform theme, as a reference');
  const items = (st) => all(st, 3).map((e) => pb(e));
  const keyOf = (e) => one(pb(one(e, 3)), 2);
  const baseItems = items(base);
  assert.deepEqual(baseItems.map(keyOf), [SPLASH_ATTR.windowBackground], 'below 31: the window background only');
  assert.equal(one(pb(one(pb(one(baseItems[0], 4)), 7)), 9), 0xff101418, 'the colour is a Primitive{color_argb8_value}');
  const v31Items = items(v31);
  assert.deepEqual(v31Items.map(keyOf), [SPLASH_ATTR.windowBackground, SPLASH_ATTR.windowSplashScreenBackground, SPLASH_ATTR.windowSplashScreenAnimatedIcon], 'API 31: background, splash background, icon');
  const iconItem = pb(one(v31Items[2], 4));
  assert.equal(one(pb(one(iconItem, 1)), 2), ids.get(`mipmap/${SPLASH_ICON}`), 'the icon is a reference to the mipmap entry the table assigned');
});
