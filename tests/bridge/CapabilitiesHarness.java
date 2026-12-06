package dev.ruu.app0;

// The host harness for the eight helper classes the 6 December capabilities were built on: an inbound
// share, a location fix, a video source, the text-to-speech rules, a contact list, an SMS body, a
// biometric key file and a shortcut. None of them imports android.*, because each one is a decision
// about a string or a byte layout - and a decision can be put in front of a JVM here, every case at
// once, instead of being discovered one at a time on a phone.
//
// The cases that matter most are the ones a phone cannot show you cheaply:
//   * a share whose text contains a newline, a '|' and a '%' must round-trip exactly, or a program
//     shows the user "%0A" where their line break was;
//   * a location fix must never read as 0,0 - LocFix refuses anything that is not six fields, and
//     loc_read on the Ruu side answers no_fix rather than a place in the Gulf of Guinea;
//   * a TTS engine that is not there must answer "unavailable", never "spoken".
public final class CapabilitiesHarness {
  private static int pass = 0, fail = 0;

  private static void t(String what, String want, String got) {
    if (want.equals(got)) { pass++; System.out.println("PASS  " + what + "  ->  " + got); }
    else { fail++; System.out.println("FAIL  " + what + "\n        want: " + want + "\n        got:  " + got); }
  }

  private static void b(String what, boolean want, boolean got) {
    t(what, want ? "true" : "false", got ? "true" : "false");
  }

  public static void main(String[] a) {
    // ---- 1. an inbound share ----
    String f = Inbound.file(3, Inbound.SEND, "text/plain", null, "look at this",
        "line one\nline two|with a pipe\nand 100% of it");
    t("share header seq", "3", "" + Inbound.seq(f));
    t("share header word", "send", Inbound.field(f, 1));
    t("share header mime", "text/plain", Inbound.field(f, 2));
    t("share header uri (none)", "", Inbound.field(f, 3));
    t("share header subject", "look at this", Inbound.field(f, 4));
    t("share body round-trips", "line one\nline two|with a pipe\nand 100% of it", Inbound.body(f));
    t("share seq of nothing", "0", "" + Inbound.seq(""));
    t("share seq of junk", "0", "" + Inbound.seq("not a share at all"));
    b("SEND is inbound", true, Inbound.isInbound(Inbound.SEND));
    b("SEND_MULTIPLE is inbound", true, Inbound.isInbound(Inbound.SEND_MULTIPLE));
    b("PROCESS_TEXT is inbound", true, Inbound.isInbound(Inbound.PROCESS_TEXT));
    b("a VIEW is not a share", false, Inbound.isInbound("android.intent.action.VIEW"));
    t("word of SEND_MULTIPLE", "send_multiple", Inbound.word(Inbound.SEND_MULTIPLE));
    t("word of PROCESS_TEXT", "process", Inbound.word(Inbound.PROCESS_TEXT));
    t("unesc of an escaped subject", "a b%c", Inbound.unesc(Inbound.esc("a b%c")));

    // ---- 2. a location fix ----
    String fix = LocFix.line(7, 30.1234567, 31.7654321, 12.6f, 250, "gps provider");
    t("fix line", "7 30123457 31765432 12 250 gps_provider", fix);
    b("a real fix parses", true, LocFix.isFix(fix));
    t("fix count", "7", "" + LocFix.count(fix));
    t("fix lat in millionths", "30123457", "" + Math.round(LocFix.lat(fix) * 1000000));
    t("fix provider", "gps_provider", LocFix.provider(fix));
    b("an empty file is not a fix", false, LocFix.isFix(""));
    b("zeros are not a fix either", false, LocFix.isFix("0 0 0 0 0"));
    b("a partial line is not a fix", false, LocFix.isFix("1 2 3"));

    // ---- 3. a video source ----
    t("a url is a url", "url", VideoSource.kind("https://example.com/a.mp4"));
    t("a content uri is a content uri", "content", VideoSource.kind("content://media/external/video/1"));
    t("a bare path is a file", "file", VideoSource.kind("clip.mp4"));
    t("file:// is a file", "file", VideoSource.kind("file:///data/clip.mp4"));
    t("another scheme is refused", "unsupported", VideoSource.kind("javascript:alert(1)"));
    t("a refused source says why", "unsupported_scheme", VideoSource.problem("data:video/mp4;base64,AA"));
    t("an empty source says why", "empty_src", VideoSource.problem("   "));
    t("a good source has no problem", "null", String.valueOf(VideoSource.problem("clip.mp4")));
    t("file:// path", "/data/clip.mp4", VideoSource.path("file:///data/clip.mp4"));

    // ---- 4. text to speech ----
    t("empty text is refused", "empty_text", Speech.problem("  "));
    t("too much text is refused", "too_long 4000", Speech.problem(new String(new char[4001]).replace('\0', 'x')));
    t("4000 chars is allowed", "null", String.valueOf(Speech.problem(new String(new char[4000]).replace('\0', 'x'))));
    t("ready", "ready", Speech.stateWord(true, false));
    t("still initialising", "initializing", Speech.stateWord(false, false));
    t("no engine", "unavailable", Speech.stateWord(false, true));

    // ---- 5. contacts ----
    java.util.List<String[]> rows = new java.util.ArrayList<String[]>();
    rows.add(new String[] { "Ada Lovelace", "+20 100 000 0000" });
    rows.add(new String[] { "a|b", "1\n2" });
    String cf = ContactList.file(rows);
    t("contact count", "2", "" + ContactList.count(cf));
    t("contact rows", "2", "" + ContactList.rows(cf));
    t("contact file first row", "Ada%20Lovelace|+20%20100%20000%200000", cf.split("\n")[1]);
    t("a pipe and a newline survive", "a|b", Inbound.unesc(cf.split("\n")[2].split("\\|")[0]));

    // ---- 6. SMS ----
    t("a plain number is fine", "null", String.valueOf(SmsText.numberProblem("+20 100 000 0000")));
    t("letters are not a number", "bad_number", SmsText.numberProblem("call me"));
    t("an empty number", "empty_number", SmsText.numberProblem(" "));
    t("one short message", "1", "" + SmsText.parts("hello"));
    t("160 chars is still one", "1", "" + SmsText.parts(new String(new char[160]).replace('\0', 'x')));
    t("161 chars is two", "2", "" + SmsText.parts(new String(new char[161]).replace('\0', 'x')));
    t("306 chars is two", "2", "" + SmsText.parts(new String(new char[306]).replace('\0', 'x')));
    t("307 chars is three", "3", "" + SmsText.parts(new String(new char[307]).replace('\0', 'x')));

    // ---- 8. biometric-gated keys ----
    byte[] iv = new byte[] { 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12 };
    byte[] ct = new byte[] { 42, 43, 44 };
    byte[] blob = BioKeyFile.pack(iv, ct);
    b("a packed blob is valid", true, BioKeyFile.valid(blob));
    t("the iv comes back", "12", "" + BioKeyFile.iv(blob).length);
    t("the ciphertext comes back", "3", "" + BioKeyFile.ciphertext(blob).length);
    t("the first ciphertext byte", "42", "" + BioKeyFile.ciphertext(blob)[0]);
    b("a truncated blob is refused", false, BioKeyFile.valid(new byte[] { 1, 12, 1 }));
    b("a future version is refused", false, BioKeyFile.valid(new byte[] { 9, 12, 1 }));
    t("an alias with a slash is refused", "bad_alias", BioKeyFile.aliasProblem("a/b"));
    t("an empty alias is refused", "empty_alias", BioKeyFile.aliasProblem(""));
    t("a plain alias is fine", "null", String.valueOf(BioKeyFile.aliasProblem("wallet.key-1")));
    b("sealed is an event word", true, BioKeyFile.isEventWord("sealed"));
    b("opened is an event word", true, BioKeyFile.isEventWord("opened"));
    b("cancelled is an event word", true, BioKeyFile.isEventWord("cancelled"));
    b("invented is not", false, BioKeyFile.isEventWord("invented"));

    // ---- 10. app shortcuts ----
    t("a plain id is fine", "null", String.valueOf(ShortcutSpec.idProblem("compose")));
    t("a space in an id is refused", "bad_id", ShortcutSpec.idProblem("com pose"));
    t("an empty label is refused", "empty_label", ShortcutSpec.labelProblem(" "));
    t("an action with a slash is refused", "bad_action", ShortcutSpec.actionProblem("open/now"));
    java.util.List<String> ids = new java.util.ArrayList<String>();
    ids.add("compose");
    ids.add("search");
    t("the list line", "n=2 compose;search", ShortcutSpec.listText(ids));
    t("an empty list line", "n=0", ShortcutSpec.listText(new java.util.ArrayList<String>()));

    System.out.println("pass=" + pass + " fail=" + fail);
    if (fail > 0) System.exit(1);
  }
}
