// apk/widget.js: the two resource files a home-screen widget needs, described once.
//
// A widget is four pieces and three of them are resources:
//   1. res/xml/ruu_widget_info.xml      AppWidgetProviderInfo: the size, the update period, and the
//                                       id of the layout the launcher inflates.
//   2. res/layout/ruu_widget_layout.xml the RemoteViews tree itself. The launcher's process inflates
//                                       it from the app's resources, so it has to be a real compiled
//                                       layout, not a picture and not a program-drawn surface.
//   3. an `id` entry for the view the program updates, because RemoteViews addresses a view by id.
//   4. a <receiver> for APPWIDGET_UPDATE whose meta-data points at (1).
//
// (1), (2) and (3) are built here and handed to writeResourceTable as entries; build_android.js puts
// the bytes in the APK and the ids in the manifest. The receiver is a wrapper class
// (dev.ruu.app0.RuuWidgetProvider) declared by the build, the same way the job service is.
//
// The layout is deliberately a small, fixed tree: a vertical LinearLayout holding a TextView. That is
// what a RemoteViews widget can do without a picture, and a bigger tree is a schema this writer would
// have to grow honestly rather than a layout it should pretend to compile.

import { writeAxmlResource, T_STRING, T_INT_DEC, T_INT_BOOL, T_REF, T_DIMENSION, T_COLOR, UNIT } from './resources.js';

// android attribute ids, read out of platform-35's android.jar (R$attr), never from memory: a wrong
// id here is an attribute the platform ignores, which is silent on the phone and invisible in review.
const A = {
  id: 0x010100d0,
  minWidth: 0x0101013f,
  minHeight: 0x01010140,
  updatePeriodMillis: 0x01010250,
  initialLayout: 0x01010251,
  resizeMode: 0x01010363,
  widgetCategory: 0x010103c4,
  previewLayout: 0x01010627,
  targetCellWidth: 0x01010634,
  targetCellHeight: 0x01010635,
  description: 0x01010020,
  layout_width: 0x010100f4,
  layout_height: 0x010100f5,
  orientation: 0x010100c4,
  gravity: 0x010100af,
  text: 0x0101014f,
  textSize: 0x01010095,
  textColor: 0x01010098,
  padding: 0x010100d5,
  visibility: 0x010100dc,
  maxLines: 0x01010153,
};

// LinearLayout.HORIZONTAL = 0, VERTICAL = 1; View.VISIBLE = 0, GONE = 8.
const VERTICAL = 1;
const VISIBLE = 0;
// MATCH_PARENT = -1, WRAP_CONTENT = -2.
const MATCH_PARENT = 0xffffffff;
const WRAP_CONTENT = 0xfffffffe;
// resizeMode flags: horizontal = 1, vertical = 2. Both, so the launcher may stretch it either way.
const RESIZE_BOTH = 3;
// widgetCategory: home_screen = 1, keyguard = 2.
const CATEGORY_HOME = 1;
// The platform ignores an updatePeriodMillis below 30 minutes and wakes the app at the floor instead,
// so the smallest useful value is the one written here rather than a smaller number that lies.
export const MIN_UPDATE_PERIOD_MS = 30 * 60 * 1000;

export const WIDGET_INFO = 'ruu_widget_info';
export const WIDGET_LAYOUT = 'ruu_widget_layout';
export const WIDGET_TEXT_ID = 'ruu_widget_text';
export const WIDGET_INFO_PATH = `res/xml/${WIDGET_INFO}.xml`;
export const WIDGET_LAYOUT_PATH = `res/layout/${WIDGET_LAYOUT}.xml`;
export const WIDGET_PROVIDER = 'dev.ruu.app0.RuuWidgetProvider';
export const WIDGET_META = 'android.appwidget.provider';

const dim = (n, unit = 'dp') => ({ type: T_DIMENSION, value: (n << 8) | UNIT[unit] });

// The provider info document. minWidth/minHeight are in dp and the launcher rounds them up to whole
// cells (a cell is 70dp minus padding), so 110x40 is a two-by-one widget on a phone.
export function widgetInfoXml({ minWidth = 110, minHeight = 40, updatePeriodMillis = MIN_UPDATE_PERIOD_MS, layoutId, previewLayoutId } = {}) {
  const attrs = [
    { name: 'minWidth', resId: A.minWidth, ...dim(minWidth) },
    { name: 'minHeight', resId: A.minHeight, ...dim(minHeight) },
    { name: 'updatePeriodMillis', resId: A.updatePeriodMillis, type: T_INT_DEC, value: Math.max(updatePeriodMillis, MIN_UPDATE_PERIOD_MS) },
    { name: 'initialLayout', resId: A.initialLayout, type: T_REF, value: layoutId },
    { name: 'resizeMode', resId: A.resizeMode, type: T_INT_DEC, value: RESIZE_BOTH },
    { name: 'widgetCategory', resId: A.widgetCategory, type: T_INT_DEC, value: CATEGORY_HOME },
  ];
  if (previewLayoutId) attrs.push({ name: 'previewLayout', resId: A.previewLayout, type: T_REF, value: previewLayoutId });
  return writeAxmlResource({ name: 'appwidget-provider', attrs });
}

// The RemoteViews tree: a vertical LinearLayout with a single TextView, padded and centered, showing
// whatever the program last put in the widget's text. RemoteViews applies a fixed set of methods to
// the views it inflates, and setTextViewText on a TextView is the one every launcher supports.
export function widgetLayoutXml({ textId, textColor = 0xff000000, textSize = 14 } = {}) {
  return writeAxmlResource({
    name: 'LinearLayout',
    attrs: [
      { name: 'layout_width', resId: A.layout_width, type: T_INT_DEC, data: MATCH_PARENT, raw: 'match_parent' },
      { name: 'layout_height', resId: A.layout_height, type: T_INT_DEC, data: MATCH_PARENT, raw: 'match_parent' },
      { name: 'orientation', resId: A.orientation, type: T_INT_DEC, value: VERTICAL },
      { name: 'gravity', resId: A.gravity, type: T_INT_DEC, value: 0x11 }, // CENTER_HORIZONTAL | CENTER_VERTICAL
      { name: 'padding', resId: A.padding, ...dim(8) },
    ],
    children: [{
      name: 'TextView',
      attrs: [
        { name: 'id', resId: A.id, type: T_REF, value: textId },
        { name: 'layout_width', resId: A.layout_width, type: T_INT_DEC, data: MATCH_PARENT, raw: 'match_parent' },
        { name: 'layout_height', resId: A.layout_height, type: T_INT_DEC, data: WRAP_CONTENT, raw: 'wrap_content' },
        { name: 'gravity', resId: A.gravity, type: T_INT_DEC, value: 0x11 },
        { name: 'textSize', resId: A.textSize, ...dim(textSize, 'sp') },
        { name: 'textColor', resId: A.textColor, type: T_COLOR, value: textColor },
        { name: 'maxLines', resId: A.maxLines, type: T_INT_DEC, value: 4 },
        { name: 'visibility', resId: A.visibility, type: T_INT_DEC, value: VISIBLE },
      ],
    }],
  });
}

// The entries a widget adds to the resource table. Ids are NOT computed here: an id is (package,
// type, entry) and the type order depends on which other types the app carries (an app with an icon
// has a mipmap type before xml, one without does not). So the caller writes the table first, takes
// the ids it returns, and only then builds the two documents and the receiver that reference them.
// Hard-coding 0x7f020000 here is exactly how a reference ends up pointing at the wrong resource in
// half the builds, which is the bug this arrangement makes impossible.
export function widgetEntries() {
  return [
    { type: 'xml', name: WIDGET_INFO, path: WIDGET_INFO_PATH },
    { type: 'layout', name: WIDGET_LAYOUT, path: WIDGET_LAYOUT_PATH },
    { type: 'id', name: WIDGET_TEXT_ID, value: { type: T_INT_BOOL, data: 0 } },
  ];
}

// The two compiled documents, written with the ids the table handed back.
export function widgetFiles(ids, opts = {}) {
  if (!ids || !ids.info || !ids.layout || !ids.text) throw new Error('widgetFiles: pass the ids writeResourceTable returned');
  return [
    { path: WIDGET_INFO_PATH, data: widgetInfoXml({ ...opts, layoutId: ids.layout }) },
    { path: WIDGET_LAYOUT_PATH, data: widgetLayoutXml({ textId: ids.text, textColor: opts.textColor, textSize: opts.textSize }) },
  ];
}

// The receiver the build declares, pointing at the info resource by the id the table assigned.
export function widgetReceiver(infoId) {
  return {
    name: WIDGET_PROVIDER,
    exported: false,
    actions: ['android.appwidget.action.APPWIDGET_UPDATE'],
    metaData: [{ name: WIDGET_META, resourceId: infoId }],
  };
}
