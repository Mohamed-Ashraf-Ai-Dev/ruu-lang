#!/bin/bash
# Build the widget demo and print what to do with it on a phone.
#
# A widget is the one capability here that cannot be proven without a launcher: the layout is inflated
# by the launcher's process, so the only evidence that it works is a screenshot of the home screen
# with the widget on it, and a second one after the text changes. This script builds the APK and
# prints the steps, so the same five steps are used every time instead of remembered differently.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
out=${1:-/tmp/ruu-widget-demo}
mkdir -p "$out"
app="$out/main.ruu"
cat > "$app" <<'RUU'
import channel;

// The widget shows this text. widget_set returns how many copies are on the home screen, so a phone
// with none placed still gets "ok 0" and the text is stored for when one is.
fn main() {
  let n = channel::widget_set("ruu widget says hi");
  channel::widget_state();
}
RUU
node "$here/bin/ruu.js" build android "$app" --package=dev.ruu.widgetdemo --name=RuuWidgetDemo --type=debug-apk --out="$out"
apk=$(ls "$out"/*.apk | head -1)
cat <<STEPS

APK: $apk

On the phone (no adb needed):
  1. Install it: open the APK, allow install from this source, install, open the app once and close it.
  2. Long-press the home screen, Widgets, find "RuuWidgetDemo", drag it onto a page.
  3. Screenshot the home screen with the widget showing.
  4. Open the app again, then close it: it writes the text and asks the launcher to redraw.
  5. Screenshot the home screen again.

Send back: both screenshots, and whether the widget shows "ruu widget says hi" after step 4.
If the widget never appears in the picker at all, that is the failure worth knowing about: send the
screenshot of the picker.
STEPS
