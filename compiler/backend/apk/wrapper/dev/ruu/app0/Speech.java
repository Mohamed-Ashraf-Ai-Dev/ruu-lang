// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// The rules for text to speech, and the words its state answers with.
//
// The engine is a service that may not exist on the device (an AOSP image with no TTS data), may
// take a second to initialise, and may fail. So the state is three words - initializing, ready,
// unavailable - and "unavailable" is never reported as a spoken sentence: an app that tells the
// user something was read out loud when the phone has no engine has lied to them.
//
// No android import: these are decisions about a string, so they are tested on a JVM.
final class Speech {
  static final String INITIALIZING = "initializing";
  static final String READY = "ready";
  static final String UNAVAILABLE = "unavailable";
  // The platform's own utterance limit is far above this; the cap exists so one call cannot hand
  // a megabyte to the engine, which is a queue nobody can cancel.
  static final int MAX_CHARS = 4000;

  private Speech() { }

  static String problem(String text) {
    if (text == null || text.trim().length() == 0) return "empty_text";
    if (text.length() > MAX_CHARS) return "too_long " + MAX_CHARS;
    return null;
  }

  static String stateWord(boolean ready, boolean failed) {
    if (ready) return READY;
    if (failed) return UNAVAILABLE;
    return INITIALIZING;
  }
}
