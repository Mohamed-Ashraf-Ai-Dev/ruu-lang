// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// Which pointer lines one MotionEvent produces, decided without an Activity so a JVM can check it.
//
// The reason this class exists is the raw action value: it carries the pointer index in its high
// byte, so the second finger's ACTION_POINTER_DOWN arrives as 0x0105, not 5. A switch on
// MotionEvent.getAction() therefore matches nothing for every finger after the first, which is
// exactly what a device run showed - two pointers never arrived and one never lifted. plan() masks
// the action itself, so the decision cannot be made on the wrong value.
//
// The action numbers are the platform's own and are written here as numbers rather than imported so
// this class compiles and runs on a plain JVM with no android.jar: a decision this small should be
// checkable in a second, not only on a phone.
final class Touches {
  private Touches() { }

  static final int ACTION_DOWN = 0;
  static final int ACTION_UP = 1;
  static final int ACTION_MOVE = 2;
  static final int ACTION_CANCEL = 3;
  static final int ACTION_POINTER_DOWN = 5;
  static final int ACTION_POINTER_UP = 6;
  static final int ACTION_MASK = 0xff;

  // One line per pointer the event is about, as "<what> <index>", which is what ptouch writes.
  // An index outside the event's pointers is refused rather than read: a bad index reads the
  // wrong finger's coordinates, which looks like a working multitouch that is silently wrong.
  static String[] plan(int rawAction, int actionIndex, int pointerCount) {
    int action = rawAction & ACTION_MASK;
    if (action == ACTION_DOWN || action == ACTION_POINTER_DOWN) {
      if (actionIndex < 0 || actionIndex >= pointerCount) return new String[0];
      return new String[] { "down " + actionIndex };
    }
    if (action == ACTION_UP || action == ACTION_POINTER_UP) {
      if (actionIndex < 0 || actionIndex >= pointerCount) return new String[0];
      return new String[] { "up " + actionIndex };
    }
    if (action == ACTION_MOVE || action == ACTION_CANCEL) {
      String what = action == ACTION_MOVE ? "move" : "cancel";
      String[] out = new String[pointerCount];
      for (int i = 0; i < pointerCount; i++) out[i] = what + " " + i;
      return out;
    }
    return new String[0];
  }
}
