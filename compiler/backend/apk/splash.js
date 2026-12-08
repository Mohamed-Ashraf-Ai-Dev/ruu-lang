// apk/splash.js: the launch screen the platform paints before the app's first frame.
//
// Android has one launch screen and it is the system's, so this module declares it and writes nothing
// that draws: on API 31+ the platform paints windowSplashScreenBackground behind the app icon and hands
// the window to the activity once the app has drawn; below 31 it paints the activity theme's
// windowBackground. There is no API to hold it up for longer, and windowSplashScreenAnimationDuration
// times an animated icon, it does not delay the handover - so a build that set it hoping for a longer
// splash would be lying to whoever set it, and it is not exposed here.
//
// The same declaration is written twice, once per config: a style with the API 31 splash attributes,
// and the same style in the default config, where the colour is the window background every older
// device starts from. The activity theme IS the post-splash theme - the platform has no separate one -
// so the window background is the same colour in both, and the app's first frame replaces the splash
// with the same colour under it. A splash that hands over to a different background is a flash, which
// is worse than no splash at all.
//
// What this deliberately does not do: a designed first screen (a logo, a wordmark, text). That is the
// app's own first screen, drawn by the program, and it belongs to the program - a splash that draws
// something the app then has to draw again is two screens pretending to be one.
import { T_COLOR, T_REF } from './resources.js';

// The style the manifest's android:theme points at, and the mipmap a project's own splash image lands
// in. Both are names the resource table assigns ids to, so nothing downstream hard-codes a number.
export const SPLASH_STYLE = 'RuuSplash';
export const SPLASH_ICON = 'ruu_splash_icon';

// Platform attribute ids, read out of android-35's android.jar with
// `aapt2 dump resources $ANDROID_HOME/platforms/android-35/android.jar | grep attr/window`, not
// remembered: a wrong id here is a style item the platform silently ignores.
export const SPLASH_ATTR = {
  windowBackground: 0x01010054,               // attr/windowBackground
  windowSplashScreenBackground: 0x0101062c,   // attr/windowSplashScreenBackground (API 31)
  windowSplashScreenAnimatedIcon: 0x0101062d, // attr/windowSplashScreenAnimatedIcon (API 31)
};

// The two platform themes the activity theme's parent is, the same pair manifestSpec already picks
// between: a fullscreen app has no title bar, a windowed one does.
export const THEME_FULLSCREEN = 0x0103012a;
export const THEME_WINDOWED = 0x01030129;

// "#rrggbb" or "#aarrggbb" -> the 0xAARRGGBB integer a Res_value of type color carries.
export function parseColor(s) {
  if (typeof s !== 'string') throw new Error(`splash.color must be a string like "#101418", not ${JSON.stringify(s)}`);
  const m = /^#?([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.exec(s.trim());
  if (!m) throw new Error(`splash.color '${s}' is not a colour: write "#rrggbb" or "#aarrggbb"`);
  const hex = m[1];
  const argb = hex.length === 6 ? `ff${hex}` : hex;
  return Number.parseInt(argb, 16) >>> 0;
}

// The "splash" object from ruu.json: { "color": "#101418", "icon": "art/launch.png" }. The icon is a
// path inside the project; the caller resolves it, so this only decides what was asked for.
export function parseSplash(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('splash must be an object like { "color": "#101418" }');
  const known = new Set(['color', 'icon']);
  for (const k of Object.keys(raw)) {
    if (!known.has(k)) throw new Error(`splash has an unknown field "${k}" (known: ${[...known].join(', ')})`);
  }
  if (raw.color === undefined) throw new Error('splash needs a "color": the platform splash is a background colour and nothing else is required');
  if (raw.icon !== undefined && (typeof raw.icon !== 'string' || !raw.icon)) throw new Error('splash.icon must be a file path inside the project');
  return { color: parseColor(raw.color), icon: raw.icon ?? null };
}

// The resource entries for one splash declaration, in the order they are written: the image if there
// is one, then the style in both configs. splash.iconPath is the project's resolved file, and it is
// the only thing that decides whether a mipmap entry and the API 31 icon item exist.
export function splashEntries(splash, themeParent) {
  if (!splash) return [];
  const iconPath = splash.iconPath ?? null;
  const entries = [];
  if (iconPath) entries.push({ type: 'mipmap', name: SPLASH_ICON, path: `res/mipmap-xxxhdpi/${SPLASH_ICON}.png` });
  // Every device: the window background is the splash colour, so the starting window and the app's
  // first frame are the same colour.
  entries.push({
    type: 'style',
    name: SPLASH_STYLE,
    parent: themeParent,
    items: [{ resId: SPLASH_ATTR.windowBackground, type: T_COLOR, data: splash.color }],
  });
  // API 31+: the same background, plus the platform's splash attributes. The icon item is only written
  // when the project supplied one - without it the platform draws the app's launcher icon, which is
  // what "the system icon" means and needs no resource at all.
  const items31 = [
    { resId: SPLASH_ATTR.windowBackground, type: T_COLOR, data: splash.color },
    { resId: SPLASH_ATTR.windowSplashScreenBackground, type: T_COLOR, data: splash.color },
  ];
  if (iconPath) items31.push({ resId: SPLASH_ATTR.windowSplashScreenAnimatedIcon, type: T_REF, ref: `mipmap/${SPLASH_ICON}` });
  entries.push({ type: 'style', name: SPLASH_STYLE, parent: themeParent, config: { sdkVersion: 31 }, items: items31 });
  return entries;
}
