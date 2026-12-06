// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// A dynamic app shortcut: its id, its label and the action the program gets back when it is used.
//
// Dynamic shortcuts need no resource file - that is why this capability exists in this build and a
// home-screen widget does not (a widget needs a layout resource, and this build's resource writer
// carries only the launcher icon). What a shortcut needs is an id, a label and an intent, and all
// three are strings.
//
// No android import: the rules are decisions about strings, so they are tested on a JVM.
final class ShortcutSpec {
  static final int MAX_ID = 40;
  static final int MAX_LABEL = 40;
  static final int MAX_ACTION = 64;
  static final int MAX_SHORTCUTS = 5;

  private ShortcutSpec() { }

  static String idProblem(String id) {
    if (id == null || id.length() == 0) return "empty_id";
    if (id.length() > MAX_ID) return "long_id";
    for (int i = 0; i < id.length(); i++) {
      char c = id.charAt(i);
      boolean ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
          || c == '_' || c == '-' || c == '.';
      if (!ok) return "bad_id";
    }
    return null;
  }

  static String labelProblem(String label) {
    if (label == null || label.trim().length() == 0) return "empty_label";
    if (label.length() > MAX_LABEL) return "long_label";
    return null;
  }

  static String actionProblem(String action) {
    if (action == null || action.length() == 0) return "empty_action";
    if (action.length() > MAX_ACTION) return "long_action";
    for (int i = 0; i < action.length(); i++) {
      char c = action.charAt(i);
      boolean ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
          || c == '_' || c == '-' || c == '.';
      if (!ok) return "bad_action";
    }
    return null;
  }

  // "n=<n> <id>;<id>;..." - one line, the ids in the order the launcher shows them.
  static String listText(java.util.List<String> ids) {
    int n = ids == null ? 0 : ids.size();
    StringBuilder b = new StringBuilder();
    b.append("n=").append(n);
    if (n > 0) {
      b.append(' ');
      for (int i = 0; i < n; i++) {
        if (i > 0) b.append(';');
        b.append(ids.get(i));
      }
    }
    return b.toString();
  }
}
