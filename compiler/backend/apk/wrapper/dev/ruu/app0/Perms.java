// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// The four permission states, and the one decision that produces them.
//
// Both the query (permstate) and the request (permreq) answer through state(), so they cannot
// disagree: a request that resolves to a word the query would never report is a contradiction, and
// this is the place that makes it impossible rather than a rule someone has to remember.
//
//   granted             the app holds it
//   denied              not held, and Android will show the dialog again
//   denied_permanently  not held, and no dialog will come back: the only route is Settings
//   not_declared        the app's manifest does not ask for it at all
//
// not_declared is deliberately not a denial. A missing declaration is a build or authoring bug, and
// reporting it as "the user said no" sends everyone looking at the user instead of at the manifest.
//
// denied_permanently is deliberately not an ordinary denial. An app that treats it as one retries
// forever, which on a phone looks exactly like an app that is broken.
final class Perms {
  static final String GRANTED = "granted";
  static final String DENIED = "denied";
  static final String DENIED_PERMANENTLY = "denied_permanently";
  static final String NOT_DECLARED = "not_declared";

  private Perms() { }

  static boolean isState(String s) {
    return GRANTED.equals(s) || DENIED.equals(s) || DENIED_PERMANENTLY.equals(s) || NOT_DECLARED.equals(s);
  }

  // The decision, with every input the platform actually gives us and nothing else.
  //
  //   declared      the manifest asks for it (PackageManager's requestedPermissions)
  //   granted       checkSelfPermission says so, or the special-access route says so
  //   specialAccess true for the permissions no dialog can grant: all files and exact alarms are
  //                 granted in Settings only, so not having one is permanent, never "ask again"
  //   rationale     shouldShowRequestPermissionRationale: true means Android will still show the
  //                 dialog. False means either "never asked" or "don't ask again", and the platform
  //                 does not say which - which is why askedBefore is passed in rather than guessed
  //   askedBefore   this app has already put this permission's dialog in front of the user
  static String state(boolean declared, boolean granted, boolean specialAccess, boolean rationale, boolean askedBefore) {
    if (!declared) return NOT_DECLARED;
    if (granted) return GRANTED;
    if (specialAccess) return DENIED_PERMANENTLY;
    if (rationale) return DENIED;
    // Not granted, and Android says it will not show the dialog again. If the dialog has already
    // been shown once, the user has turned it off; if it never has, this is a permission nobody has
    // asked for yet and the dialog is still available.
    return askedBefore ? DENIED_PERMANENTLY : DENIED;
  }
}
