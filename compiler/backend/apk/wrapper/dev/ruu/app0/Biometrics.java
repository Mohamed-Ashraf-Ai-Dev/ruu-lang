// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// The biometric prompt's answers, as words, and the decision that turns a platform result into one.
//
// The prompt is a callback, not a call: it goes up, the user touches the sensor, and an answer comes
// back later. So the Ruu side asks and returns, and the answer arrives as an event - the same shape
// as a permission request, and for the same reason. Blocking the program on a fingerprint would
// stop its frame loop for as long as the user takes to decide.
//
// Six words, and the split matters:
//
//   succeeded    the user's biometric matched
//   failed       a touch was read and did not match; the prompt is still up, the user may retry
//   cancelled    the user dismissed it, or the system cancelled the prompt
//   locked_out   too many attempts (or too many for good): the sensor will not answer for a while
//   timed_out    the prompt expired without an answer
//   unavailable  there is no usable biometric: no hardware, nothing enrolled, hardware busy
//   error        an error the platform reported that is none of the above
//
// "unavailable" is deliberately not "failed". A phone with no fingerprint reader has not rejected
// anyone, and an app that tells the user their fingerprint did not match when the phone has no
// reader is worse than one that says nothing. "failed" means exactly one thing: a real touch that
// did not match.
final class Biometrics {
  static final String SUCCEEDED = "succeeded";
  static final String FAILED = "failed";
  static final String CANCELLED = "cancelled";
  static final String LOCKED_OUT = "locked_out";
  static final String TIMED_OUT = "timed_out";
  static final String UNAVAILABLE = "unavailable";
  static final String ERROR = "error";

  private Biometrics() { }

  static boolean isWord(String s) {
    return SUCCEEDED.equals(s) || FAILED.equals(s) || CANCELLED.equals(s) || LOCKED_OUT.equals(s)
        || TIMED_OUT.equals(s) || UNAVAILABLE.equals(s) || ERROR.equals(s);
  }

  // The platform's error codes, by number, so this class needs no android.jar to be tested: the
  // numbers are the platform's own constants and are written here with their names.
  static final int ERROR_HW_UNAVAILABLE = 1;
  static final int ERROR_UNABLE_TO_PROCESS = 2;
  static final int ERROR_TIMEOUT = 3;
  static final int ERROR_NO_SPACE = 4;
  static final int ERROR_CANCELED = 5;
  static final int ERROR_LOCKOUT = 7;
  static final int ERROR_VENDOR = 8;
  static final int ERROR_LOCKOUT_PERMANENT = 9;
  static final int ERROR_USER_CANCELED = 10;
  static final int ERROR_NO_BIOMETRICS = 11;
  static final int ERROR_HW_NOT_PRESENT = 12;
  static final int ERROR_NEGATIVE_BUTTON = 13;

  // An error code in, one of the words out. Pure, so every code can be put in front of it here
  // rather than being discovered one at a time on a phone.
  static String fromError(int code) {
    if (code == ERROR_USER_CANCELED || code == ERROR_CANCELED || code == ERROR_NEGATIVE_BUTTON) return CANCELLED;
    if (code == ERROR_LOCKOUT || code == ERROR_LOCKOUT_PERMANENT) return LOCKED_OUT;
    if (code == ERROR_TIMEOUT) return TIMED_OUT;
    if (code == ERROR_NO_BIOMETRICS || code == ERROR_HW_NOT_PRESENT || code == ERROR_HW_UNAVAILABLE) return UNAVAILABLE;
    if (code == ERROR_UNABLE_TO_PROCESS || code == ERROR_NO_SPACE) return UNAVAILABLE;
    return ERROR;
  }

  // What canAuthenticate's answer means. The platform's constants, again by number: 0 is success.
  static String fromCanAuthenticate(int result) {
    if (result == 0) return SUCCEEDED;              // BIOMETRIC_SUCCESS
    if (result == 11) return UNAVAILABLE;           // BIOMETRIC_ERROR_NONE_ENROLLED
    if (result == 12) return UNAVAILABLE;           // BIOMETRIC_ERROR_NO_HARDWARE
    if (result == 1) return UNAVAILABLE;            // BIOMETRIC_ERROR_HW_UNAVAILABLE
    return UNAVAILABLE;                             // anything else is still "cannot ask"
  }
}
