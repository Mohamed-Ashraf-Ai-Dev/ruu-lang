package android.content;

// A stand-in for android.content.Context, for tests/call_watch_host.test.js only: the call watch
// asks a Context for one system service, and this is the smallest thing that answers the way the
// platform's does - the service for TELEPHONY_SERVICE, and null for anything else.
public class Context {
  public static final String TELEPHONY_SERVICE = "phone";

  private final Object phone;

  public Context(Object phone) { this.phone = phone; }

  public Object getSystemService(String name) {
    return TELEPHONY_SERVICE.equals(name) ? phone : null;
  }
}
