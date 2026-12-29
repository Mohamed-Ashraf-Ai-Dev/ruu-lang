# android: platform services for `ruu build android`

This page is the reference for what an Android app can call and what the wrapper does. The
development path (a project, the build, signing, permissions, and which evidence level each claim
has) is `docs/ANDROID.md`.

`import android;` (compiler/stdruu/android.ruu) gives an Android app HTTPS GET and POST, a tone, the accelerometer and the
system keyboard. It is plain Ruu over a file bridge: the wrapper activity (MainActivity.java) polls request files in
the app directory ($GFX_DIR) every 150 ms and answers with response files. No new compiler natives.

| call | bridge files | notes |
| --- | --- | --- |
| `http_get(url) -> Result<string>` | http_req.txt, http_resp.txt | HttpsURLConnection; TLS and certificates by Android; 2xx gives the full body; needs `--permission=android.permission.INTERNET`; cleartext http is refused by Android policy (use `net::` with `--net-allow`, which on an Android target first needs a BearSSL archive for that target - see below) |
| `http_post(url, content_type, body) -> Result<string>` | http_req.txt, http_resp.txt | POST with a verbatim UTF-8 body (spaces are stripped from the content type); same reply rules as http_get |
| `play_tone(hz, ms) -> Result<bool>` | snd_req.txt, snd_resp.txt | AudioTrack, 22.05 kHz mono; Ok means the playback head reached the end |
| `accel() -> Result<Accel>` | accel.txt | x, y, z in 1/1000 m/s2 and an event count, about 10 updates per second from onResume |
| `keyboard_show/hide/clear`, `keyboard_text`, `keyboard_done` | kbd_req.txt, kbd_text.txt | hidden EditText, system IME, Done key sets `keyboard_done` |
| `sleep_ms(ms)` | none | the module owns the `ruu_gfx_sleep` extern |

Also in this change: `ruu build android --net-allow=host[,host]` and `--link=<lib.a|obj.o>` (repeatable).

A build that enables `net::` with `--net-allow` and does not also pass
`--permission=android.permission.INTERNET` is refused by name: without that permission every
socket call fails on the phone with EACCES, after a build that otherwise looked fine. The same
rule applies to a project file, through its `permissions` list.

`net::` with TLS on an Android target links `compiler/backend/vendor/bearssl/libbearssl-android-arm64.a`
for arm64-v8a and `libbearssl-android-x86_64.a` for x86_64: one archive per ABI, named for the ABI,
because an arm64 object linked into an x86_64 library is a library that is wrong in ways only the
device shows. They are local build artifacts, not part of the checkout, so a fresh copy has none. The compiler
builds them itself, on demand, the first time an Android build needs one: a program that passes
`--net-allow` and calls `http_get`, `http_post`, `https_get` or `ws_connect` makes `ruu build android`
build the archive for the ABI it is linking, once, into the per-user vendor cache
(`RUU_CACHE_DIR`, then `$XDG_CACHE_HOME/ruu`, then `~/.cache/ruu`), and says so on stderr:
`ruu: building the TLS archive for android-arm64 once, cached at ...`. That is automatic and needs no
setup beyond a `zig` on PATH or `RUU_ZIG`; a machine without zig gets the named `error[E-BACKEND]`
refusal instead of a linker error, and the cache is an optimisation, not a requirement - a cold
build costs about 56 seconds for both ABIs including the runtime compiles.

`sh compiler/backend/vendor/bearssl/build.sh` with no arguments is the manual route: it builds all
three archives a checkout can use into the vendor directory (about 25 seconds cold, about 4 once zig
has cached the objects), which is what CI does so that the suite reuses them. A tree that ran it
never reaches the on-demand path, because the vendor directory is read first.

What is proven is proven inside the built `.so`, not on a phone. `tests/android_tls.test.js` builds
an app that calls `net::https_get` and reads `lib/<abi>/libprogram.so` for both ABIs out of the APK:
the P-256 group order and base point, and the ecdsa-with-SHA256 and sha256WithRSA OIDs, all read out
of the vendored sources rather than copied into the test; no BearSSL symbol left undefined in either
`.so`; and the same app without TLS carrying none of it. Measured 2026-12-07: 4,578,620 bytes for the
arm64 archive and 4,490,756 for x86_64, 275 objects each, every object of the ABI its archive is
named for; 750,920 bytes of arm64 `.so` and 806,336 of x86_64 for the https app, against 606,920 and
628,064 for the same app without TLS. An archive size is not a constant: the objects carry
`.debug_line` and `.debug_str` with the absolute source path in them, so the same sources built in
another directory give another size (a fresh clone built 4,563,420 and 4,475,588), which is why the
test holds a floor and the object count and never a number. That is a reproducibility wart, not only
a doc note: the same sources give different archive bytes depending on the build directory, so no two
checkouts can compare hashes of these archives. `-fdebug-prefix-map` (or building from a fixed path)
is the route to byte-identical archives if that is ever wanted; nothing depends on it today. The machine check is there because a
wrong-ABI archive is the one mistake the per-ABI names exist to prevent, and it is caught twice: the
test reads every object's `e_machine`, and the link refuses the archive by name - `ld.lld: error:
...libbearssl-android-x86_64.a(aes_big_cbcdec.o) is incompatible with elf_x86_64` - leaving an APK
with the one ABI it could build rather than a library that is wrong in ways only the device shows.
What is not proven: a handshake. No TLS request has been made from a phone by these tools, and the
device record above does not say whether its https request went through `net::` or
`android::http_get`. wss and the `tcp_*`/`ws_*` sockets have no device result yet.

Device-confirmed so far (same phone, same API level, reported by the project owner, not run by the
build tools): networking as above, the text-input widget, the three-button menu and SQLite.
The SQLite archive is not committed; build it with `compiler/backend/vendor/sqlite/build.sh`.
The emulator (API 30) and the host cover the rest; each claim in these docs says which level it
has.

A `ruu.json` that sits beside the entry file is read by `ruu build android main.ruu` exactly as a
zip project's is (package, name, icon, permissions, version, orientation, SDK levels, signing); a
command-line flag overrides it, and an invalid file is an error. `modules` and `dependencies` are
read by the compiler.

Errors: `android::no_dir`, `android::no_wrapper`, `android::net`, `android::status`, `android::audio`,
`android::unavailable`, `android::bad_arg`, `android::protocol`, `android::io`.

Verified on host against tests/android_platform/fake_wrapper.js (Ruu side of the protocol, including POST and a 20 KB body).
The Java side compiles against android-35 and the dex re-parses with D8. The wrapper itself has
run on a device: the kit-demo and GPU builds open and draw on a phone (device-confirmed
2026-12-03), which is what showed the package-rename defect below.

## channel: the wrapper's platform services

`import channel;` (compiler/stdruu/channel.ruu) is the typed bridge to the wrapper activity. It uses
the same file protocol as `android` above (`chan_req.txt` / `chan_resp.txt`, async events in
`chan_evt.txt` read by `poll()`), and every call fails with a named error rather than doing nothing.
One line per call:

| call | what it does | errors |
| --- | --- | --- |
| `ping(payload)` | round trip through the wrapper | `channel::no_wrapper` |
| `gps()` | last known fix: `"<lat_e6> <lon_e6> <acc_m> <age_ms>"` | `channel::gps unavailable` |
| `notify(title, body)` | posts a notification | `channel::notify notify_denied` when POST_NOTIFICATIONS is refused |
| `share(text)` | system share sheet with text | `channel::no_wrapper` |
| `pick(mime)` | system file picker; the picked file is copied into the app's own storage and arrives via `poll()` as `pick <path> <bytes>` | `channel::no_wrapper` |
| `clipboard_set(text)` / `clipboard_get()` | system clipboard | `channel::clipget empty` |
| `perm_state(name)` / `perm_request(name)` | the permission's state, and the request that can show a dialog; both answer `granted`, `denied`, `denied_permanently` or `not_declared`. Names are short (`camera`, `mic`, `notify`, `location`, `location_coarse`, `files`, `alarm`, `photos`, `audio`, `video`, `contacts`, `bluetooth`) or any full `android.permission.*` | `channel::permstate` |
| `perm_granted(name)` | the old yes/no question, still answered: `true` only for `granted`. A bool cannot say which of the three failures it was - `not_declared` and both denials all answer `false` - so anything that has to explain itself to the user asks `perm_state` | `channel::permcheck` |
| `alarm_set(at_ms, id, title, body) -> Result<string>` | schedules an alarm; `Ok("exact")` or `Ok("inexact")` says what the platform will do | `channel::bad_arg`, `channel::alarm <reason>` |
| `alarm_cancel(id) -> Result<bool>` | cancels one; `false` when the id was unknown | `channel::bad_arg` |
| `alarm_list() -> Result<Vec<Alarm>>` | what is stored right now, each with `id`, `at_ms`, `future` | - |
| `alarm_selftest(mode) -> Result<string>` | runs the fire path with paths switched off (`normal`, `denied`, `deaf`) and reports `posted/fullscreen/started/sound` | `channel::bad_arg` |
| `wake_acquire(ms)` / `wake_release()` / `wake_state()` | partial wake lock, always timed; `"held"` or `"free"` | `channel::bad_arg` |
| `vibrate(ms)` / `vibrate_pattern(p, repeat)` / `vibrate_stop()` | vibration | `channel::vibrate no_vibrator` |
| `fsvc_start(title, body)` / `fsvc_stop()` / `fsvc_state()` | foreground service, so work keeps running off-screen; `"running"` or `"stopped"` | `channel::fsvc <reason>` |
| `toast(text)` | short on-screen message | `channel::toast empty_text` |
| `save_document(path, name, mime)` | `ACTION_CREATE_DOCUMENT`: the user picks where the file goes and the bytes are copied there; arrives via `poll()` as `saved <uri>`, `saved canceled` or `saved failed <reason>` | `channel::bad_payload` |
| `back_take(on)` | whether a back press is delivered to the program instead of closing the app; answers `"ok on"` or `"ok off"`, and the count is in `files/back.txt` | - |
| `finish()` | closes the app, for a router whose own stack is empty | - |
| `work_enqueue(name, delay_ms)` / `work_periodic(name, minutes)` / `work_cancel(name)` / `work_list()` | scheduled work on JobScheduler; see below for what a schedule does and does not promise | `channel::work <reason>` |
| `camera_open(w, h) -> Result<string>` | opens the back camera and starts it repeating into the wrapper; `"<w> <h> <rot>"` is the size it really opened with and the sensor rotation | `channel::camera camera_denied` |
| `camera_seq() -> Result<string>` | `"<seq> <frames> <age_ms>"`; seq moves when a new frame landed, age is -1 before the first | - |
| `camera_grab(dest)` | the newest frame as RGBA8888 in the app's own directory: `"<w> <h> <rot> <seq> <bytes> <name>"` | `channel::camera no_frame_yet` |
| `camera_still(dest)` | one JPEG: `"<bytes> <name>"`, answered only once the bytes are on disk | `channel::camera still_timeout` |

The `camera` service always answers. If the camera stack stops calling back, the wrapper answers
`error camera_timeout at <stage>` where the stage is the step it had reached (`open_camera`,
`session_configuring`, `grab`, ...), so a hang names the step instead of looking like a dead app.
| `camera_close()` | releases the camera; the wrapper also does this when the activity is destroyed. Answers `closed`, or `closed thread_alive` when the capture thread would not stop within 2 s and the frame readers were left open instead of being freed under a callback that is still inside one (the wrapper logs that word too) | - |
| `sensor_watch(kind, hz) -> Result<string>` | starts one sensor (`accel`, `gyro`, `mag`, `compass`, `light`, `proximity`); answers the sensor's own name | `channel::sensor unknown_kind <kind> accel gyro mag compass light proximity`, or `no_<kind>` when the phone has none |
| `sensor_read(kind) -> Result<string>` | `"<x> <y> <z>"`, thousandths; refused before the first sample | `channel::sensor no_sample_yet` |
| `sensor_stop(kind) -> Result<string>` | stops one, answers `stopped <kind> <samples>` | - |
| `screen_keep_on(on)` | the window flag, so the screen stays lit while the program is on screen | - |
| `torch(on)` / `torch_state()` | the camera flash as a torch, without a camera session; `state` is what the wrapper last set, not a platform reading | `channel::torch no_flash`, `perm_denied` |
| `immersive(on)` / `immersive_state()` | hides the status and navigation bars and puts them back; no permission, and the bars return with the activity | - |
| `media(key)` | the media buttons dispatched to whichever player the user has: `play`, `pause`, `playpause`, `next`, `prev`, `stop` | `channel::media bad_arg` |
| `job_service()` | what the installed package says about the wrapper's job service: `permission=... exported=... process=...` | `channel::jobsvc no_service` |
| `biometric_state()` / `biometric_request(id, title, subtitle)` | what the phone can do without prompting, and a prompt that returns `asked` at once with the answer arriving as a `bio <id> <word>` event. Words: `succeeded`, `failed`, `cancelled`, `locked_out`, `timed_out`, `unavailable`, `error` | `channel::biometric bad_arg` |

`ptouch` is a second touch service beside `touch`, so no program that already reads the touch lines
changes: `down|up|move|cancel <pointer id> <x> <y>`, one line per pointer, in the same surface
pixels. A second finger is an `ACTION_POINTER_DOWN` with its own id, and the id is the one its moves
and its up carry.

**One event stream, and no consumer can eat another's events.** `chan_evt.txt` has one cursor, so it
used to have one owner in practice: `touch::poll()` called `channel::poll()`, took the whole stream
and dropped every line it did not recognise, which meant a program polling touch each frame silently
lost its `share`, `pick` and `perm` events. Now a module declares the services it delivers
(`channel::own`, which `touch` does on its first poll for `touch` and `ptouch`), `channel::poll()`
returns everything nobody owns, and `channel::claim(["share"])` takes one service's lines and leaves
the rest. A line leaves the queue exactly once, to the consumer that owns it, and a program that stops
polling gets a bounded backlog rather than a leak.

**Files the wrapper keeps for the program.** Two things a program needs to notice cannot ride the
event stream at all, because a line is delivered once and these have to be readable at any moment: a
second reader would eat the other's lines. So they are files, like `screen.txt` and `perm_state.txt`:

| file | contents |
| --- | --- |
| `files/back.txt` | a decimal count of back presses the program took: `0` when the app starts, `1` after the first, and so on. Written only while `files/back_handled.txt` exists and is non-empty; otherwise back closes the app as it always did. |
| `files/link.txt` | `<seq> <uri>`, one line: seq `1` for the uri that started the app, and one more for each new one. `onNewIntent` needs `launchMode="singleTop"`, which is the manifest's business. |

A deep link is written in `onCreate` before the program starts, so a program that reads
`files/link.txt` on its first loop sees the uri that launched it.
| `battery() -> Result<Battery>` | `level` (percent, -1 unknown), `charging`, `plugged` | `channel::battery no_battery` |
| `net() -> Result<Net>` | `connected`, `kind` (`wifi`/`cell`/`ethernet`/`none`), `metered` | `channel::net no_net_service` |
| `open_url(url)` / `open_app(pkg)` | opens a link or another app | `channel::open no_handler` |
| `camera_capture(path)` | asks the camera app for one photo; the outcome arrives via `poll()` as `cam <path> <bytes>`, `cam canceled` or `cam failed <reason>` | `channel::camcap no_camera_app`, `needs_api29` |
| `save_file(path, name, mime)` | copies a file into the gallery (`image/*`) or Downloads and returns its `content://` uri | `channel::save no_file`, `needs_api29` |
| `share_file(path, name, mime)` | saves it, then shares that uri (the app's own file never leaves its directory) | same as `save_file` |
| `record_start(path, max_ms)` / `record_stop()` | AAC `.m4a` recording; stop returns the byte count. A relative path is in the app's own files directory, so `rec.m4a` and `files/rec.m4a` both mean that directory, and an absolute path is used as given | `channel::rec perm_denied`, `busy`, `not_recording`, `bad_path` |
| `app_icon(pkg, dest) -> Result<Icon>` | writes that app's launcher icon as a 128x128 PNG into the app's own files directory and returns `path`, `w`, `h`, `bytes`. One PNG per package is cached under `files/icons/`, bounded to 96 files and 4 MB; `dest` `""` takes the cached path itself. The reply is `ok <path> <w> <h> <bytes>`, read from the right because a path may contain spaces | `channel::app_icon no_package`, `no_icon`, `bad_payload` |
| `apps_list() -> Result<Apps>` | every installed package in one call: `pkg`, `label`, `source_dir` (the APK path), `bytes`, `version_name`, `version_code`, `target_sdk`, `first_install_ms`, `system`. Rows land in `files/apps.txt` (one line each, escaped), the reply carries `n=<rows> total=<total> start=<from> next=<from+rows>`, so a list cut at 4096 rows or 4 MB continues with `apps_list_from(next)` while `next < total` | `channel::apps_list`, `channel::apps_list_from`, plus `QUERY_ALL_PACKAGES` for a program that calls them |
| `app_apk(pkg, dest) -> Result<string>` | copies the installed app's own APK into the app's files directory (`apks/<pkg>.apk` when `dest` is `""`) and answers `ok <path> <bytes>`. The base APK only, no splits; past 512 MB it answers `too_big <bytes>` instead of filling the phone. This is what makes an extractor possible: a program cannot hand another app a path inside `/data/app` | `channel::app_apk no_package`, `no_file`, `too_big`, `bad_payload`, plus `QUERY_ALL_PACKAGES` |

Cost of one call, measured. The client writes `chan_req.txt`, then polls `chan_resp.txt` every
3 ms, looking once before its first sleep, and gives up when the caller's wait runs out (a wedged
wrapper returns instead of hanging). With a stand-in responder that answers in 2 ms, one `ping`
costs 3-6 ms; before this change the poll slept 100 ms before its first look, so every call on
every service cost 100 ms whether the wrapper had already answered or not
(`tests/channel_poll.test.js` holds both numbers, and the stand-in responder lives in
`tests/fixtures/chan_responder.mjs`). The floor is gone, but a call is still a file round trip:
do not call one per frame - ask a few times a second and keep the last answer.
The cost this removed was found in a game bench that asked for the sound position once per frame;
the 100 ms was measured on the host with the stand-in responder above, and the raw frame delta on a
phone after the change is unconfirmed until someone runs it there. Do not read the fix as a
verified frame rate.

Cost of one call, measured. The client writes `chan_req.txt`, then polls `chan_resp.txt` every
3 ms, looking once before its first sleep, and gives up when the caller's wait runs out (a wedged
wrapper returns instead of hanging). With a stand-in responder that answers in 2 ms, one `ping`
costs 3-6 ms; before this change the poll slept 100 ms before its first look, so every call on
every service cost 100 ms whether the wrapper had already answered or not
(`tests/channel_poll.test.js` holds both numbers, and the stand-in responder lives in
`tests/fixtures/chan_responder.mjs`). The floor is gone, but a call is still a file round trip:
do not call one per frame - ask a few times a second and keep the last answer.
The cost this removed was found in a game bench that asked for the sound position once per frame;
the 100 ms was measured on the host with the stand-in responder above, and the raw frame delta on a
phone after the change is unconfirmed until someone runs it there. Do not read the fix as a
verified frame rate.

Permissions follow usage. `build_android.js` scans the program's own sources for these names and
declares only what they need, so an app that never sets an alarm ships without an alarm permission:

| call | added to the manifest |
| --- | --- |
| `notify`, `alarm_set` | `POST_NOTIFICATIONS` |
| `alarm_set` | `SCHEDULE_EXACT_ALARM`, `USE_FULL_SCREEN_INTENT`, `RECEIVE_BOOT_COMPLETED`, and the `AlarmReceiver` and `BootReceiver` components |
| `gps` | `ACCESS_FINE_LOCATION` |
| `wake_acquire` | `WAKE_LOCK` |
| `vibrate`, `vibrate_pattern` | `VIBRATE` |
| `fsvc_start` | `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, and the `WorkService` component |
| `net` | `ACCESS_NETWORK_STATE` |
| `record_start` | `RECORD_AUDIO` |
| `apps_list` | `QUERY_ALL_PACKAGES` (Play restricts it to apps whose core purpose needs the whole list; a program that only draws launcher icons uses `app_icon` and gets the narrower `<queries>` intent instead) |
| `app_apk` | `QUERY_ALL_PACKAGES`, for the same reason: without it the package manager answers `no_package` for an app that is installed and extractable |
| `toast`, `battery`, `open_url`, `open_app`, `save_file`, `share_file`, `camera_capture`, `app_icon` | nothing (`app_icon` adds a `<queries>` intent, not a permission: the section below says why) |

The scan is lexical and cannot see a raw `channel::call("alarm", ...)`; an app that does that must
pass `--permission=` itself. A release APK is never debuggable and a debug APK always is, decided
by the build type (`tests/apk_debuggable.test.js`).

Level of proof: the Ruu side and the Java side compile, the manifest each build produces is read
back and asserted (`tests/alarm_wrapper.test.js`), and the wrapper dex is rebuilt from source. The
runtime behaviour of every call above is covered by `tools/alarm-run.sh`, which drives the demo in
`tests/alarm/alarmdemo.ruu` on a device or emulator; it also covers the fallbacks that are easy to
claim and never exercise (a refused notification, a refused background activity start, the
ringtone last resort) and the reboot re-arm. That script has not been run on any Android runtime
yet: treat every one of these calls as host-verified only until it is, and say which runtime it
ran on when it is.

### What the picker does with the file

`ACTION_OPEN_DOCUMENT` hands back a `content://` uri. That is a grant to read bytes, not a path, and
it lasts as long as this Activity's grant does. Ruu reads files by path, so the wrapper copies the
bytes into the app's own storage and answers with the real path and the size: `pick <path> <bytes>`.
From then on an ordinary Ruu file read works on it, with no uri, no resolver and no permission.

- The copy is streamed in 64 KiB pieces, so a picked gigabyte of video costs 64 KiB of memory and
  not a gigabyte.
- The name is the provider's display name, cut down to one path segment: control characters and
  `/ \ : * ? " < > |` removed, leading dots stripped, at most 100 characters with the extension
  kept, and `picked` when nothing usable survives. A provider that does not answer the name query
  falls back to the uri's last segment.
- A second pick with the same name does not overwrite the first: `photo.jpg` becomes `photo-1.jpg`,
  then `photo-2.jpg`. A pick never destroys a file the program already has.
- A copy that fails half way is deleted, so a truncated file is never left looking complete.
- The files live in `filesDir/picked`, not in the cache. The system deletes cache whenever it wants
  space, and a picked file that vanishes between the pick and the read is worse than no picker at
  all. Nothing in the wrapper deletes these copies: they go when the app is uninstalled or its data
  is cleared, and otherwise they stay until the program deletes them. A program that picks often
  should delete what it is done with.
- The answer is an event, so the pick never blocks the program: `pick <path> <bytes>` on success,
  `pick canceled` when the user backs out, or `pick failed <reason>` when the copy could not be made.

The five camera calls also answer to their own service names, one per item, which is the shape a
program written against this table takes: `camera_open "w|h"`, `camera_seq`, `camera_grab <dest>`,
`camera_still <dest>`, `camera_close`. They are aliases into the single `camera` service, not a
second implementation, so the two shapes cannot drift apart. The Ruu functions above use the same
service.

### The live camera, and what it costs

`camera_open` is not `camcap`. `camcap` asks whatever camera app the device has to take one photo and
hands back a file; it needs no CAMERA permission because that other app holds it. `camera_open`
opens the device itself, so the manifest needs `android.permission.CAMERA` and the app needs the
runtime grant (`perm_request("camera")`, or the user grants it in Settings). A build that calls
`channel::camera_open` gets the permission in its manifest automatically, the same way `notify` gets
POST_NOTIFICATIONS.

- There is no preview surface. The wrapper renders with gfx, so the camera repeats into an
  `ImageReader` and each frame is converted to RGBA and kept as the newest frame. A program that
  wants to see the camera draws the frame itself.
- The frame is YUV_420_888 converted with the plane strides the device reports, not with an assumed
  row of `width` bytes: pixel stride is not always 1, and indexing as if it were is the usual reason
  a picture is sheared on one phone and correct on another.
- One frame is held, not a queue. `camera_grab` copies it, so a slow reader gets the newest frame and
  never a backlog; `camera_seq` is what a loop polls to know a frame is new before spending a copy.
- The requested size is clamped to what the device advertises for YUV, nearest first and never above
  1280x960, because a 4K frame as RGBA is 33 MB and this keeps one. The reply says which size was
  actually opened, and a program should use that number rather than the one it asked for.
- `rotation` is the sensor orientation in degrees. The wrapper does not turn the frame: a program
  that draws it turns it, because only the program knows how its canvas is laid out.
- The camera is released on `camera_close` and on `onDestroy`. A camera left open behind a destroyed
  activity is a camera the next app cannot get.

### Sensors: what a reading is, and what it is not

`accel` is m/s2 x1000 with gravity included, `gyro` is rad/s x1000, `mag` is microtesla x1000,
`compass` is degrees x1000 as azimuth/pitch/roll, `light` is lux and `proximity` is cm. Thousandths
because a program that has to parse a float out of a text protocol gets rounding for free, and m/s2
in thousandths is already more precision than the sensor has.

`mag` and `compass` answer different questions and both are kept. `mag` is `TYPE_MAGNETIC_FIELD` as
it reads, so a program can compute its own heading, notice a magnet, or watch the field change as
the phone turns. `compass` is `TYPE_ORIENTATION`, the platform's fused azimuth, the one already
compensated with the magnetometer; a second implementation here would disagree with every other
compass on the phone. A wrong wiring between the two would look right on a device - both answer
three numbers - so `tests/sensor_kinds.test.js` checks each kind against the platform constant it
names, on a JVM, where the mapping can fail in a second.

A watch keeps the newest sample in memory and rewrites `files/sensor_<kind>.txt` (`<seq> <x> <y> <z>
<kind> <ts_ms>`) on every sample, so a program can read on demand or notice samples arriving without
asking. One watch per kind; a second watch on the same kind replaces the first. A read before the
first sample is an error, not zeros: zeros look like a phone lying perfectly still.

`sensor_watch` asks for a rate and the platform may not honour it; the reply carries the sensor's own
name so a program can see which one it really got. The listeners are unregistered on `onDestroy`.

### The hardware surface: what is proven, and where

Eleven capabilities, each reachable from Ruu through the channel, and each proved at two levels
that answer different questions. The host level runs a real Ruu program against a stand-in wrapper
that answers the exact strings the handlers write: it proves the call reaches the right service
with the right payload, and that the reply is read correctly. It cannot prove the phone has the
hardware or that the platform grants the call. The device level is
`tools/device-tests-bridge.sh`, which drives the installed app through the same services and
compares readings against the system's own numbers where it can.

| capability | from Ruu | host | device check |
| --- | --- | --- | --- |
| accelerometer, gyroscope, magnetometer, light, proximity | `sensor_watch` / `sensor_read` / `sensor_stop` | `tests/android_surface.test.js`, `tests/sensor_kinds.test.js` | `sensor` |
| camera | `camera_open` / `camera_seq` / `camera_grab` / `camera_still` / `camera_close` | `tests/android_surface.test.js` | `camera` |
| location | `gps` | `tests/android_surface.test.js` | `location` |
| microphone | `record_start` / `record_stop` | `tests/android_surface.test.js` | `mic` |
| vibration | `vibrate` / `vibrate_pattern` / `vibrate_stop` | `tests/android_surface.test.js` | `vibrate` |
| battery | `battery` | `tests/android_surface.test.js` | `battery`, compared with `dumpsys battery` |
| clipboard | `clipboard_set` / `clipboard_get` | `tests/android_surface.test.js` | `clipboard` |
| notifications | `notify` | `tests/android_surface.test.js` | `notify` |
| files through the picker | `pick` / `save_document` | `tests/android_surface.test.js` | `pick`, `save_document` |
| network state | `net` | `tests/android_surface.test.js` | `net`, compared with `dumpsys connectivity` |

Nothing in this table is a claim about a particular phone. A device row means the check exists and
runs on a booted device; whether it has passed on his phone is in the run's own evidence, one PASS
or FAIL line per assertion, and the script's header says what an emulator cannot prove (synthetic
sensors, a test-pattern camera, a fixed mock location).

### App icons: a PNG per package, and what is not proven

`app_icon(pkg, dest)` answers a question the `androidapi` bridge cannot: the bridge carries numbers and
strings, so an app that lists the installed packages can show their names and versions but not their
icons. This writes the icon as a PNG file instead, which a program then points an image view at.

Three decisions are worth knowing before relying on it:

* **The size is 128x128.** An adaptive icon's artwork is 108dp with a 72dp visible safe zone, so 128 px
  is at or above the safe zone at every density. `AppIcon.SIZE` is the one place it is set.
* **The launcher's mask is not applied.** On API 26+ `PackageManager` returns an `AdaptiveIconDrawable`
  for an app with an adaptive icon, and drawing that composites its background and foreground layers
  with the platform's own inset - the same picture a launcher shows inside its mask. Which shape the
  mask is (circle, squircle, teardrop) is the launcher's decision, not the icon's, so the PNG is a
  square. `AppIcons.java` names no API-26-only class: a device below 26 loads the same file and draws
  the plain bitmap icon the same way.
* **The cache is the wrapper's, not the program's.** One PNG per package at `files/icons/<pkg>.png`,
  reused until `PackageInfo.lastUpdateTime` moves (an app update replaces its icon), and pruned after
  every write to 96 files and 4 MB, oldest first, never dropping the file just written. `dest` `""`
  returns that path, so a list of sixty apps costs sixty rasterises once and sixty copies never.

Package visibility is the part that looks like a bug when it is missing: on API 30+ an app sees only
the packages it declares, and `PackageManager` answers the platform's default icon for one it cannot
see - every app in the list then has the same icon. The build therefore declares
`<queries><intent>` with `MAIN`/`LAUNCHER` for a program that calls `app_icon`
(`CHANNEL_INTENTS` in `manifest-attrs.js`), which covers exactly the apps that have a launcher icon.
`QUERY_ALL_PACKAGES` would be wider, and is a Play-policy restricted permission. A package with no
launcher activity is therefore not visible, and `app_icon` answers `no_package` for it.

### Listing what is installed: one call, not three per package

`apps_list()` answers a whole-device question in one exchange. The path it replaces was the
`androidapi` bridge, which is one round trip per value: a program that wants a package's name, its
APK path and its size paid three exchanges per package, and a phone with 719 packages paid 2,157 of
them before a list could be drawn - which is what "very slow even after the list loads" measured on a
real phone. `svcAppsList` calls `PackageManager.getInstalledPackages(0)` once, takes the label from
the application info already in hand, and the size from the APK file's own length.

The rows go to `files/apps.txt` rather than the reply line, which is the shape contacts and the SMS
inbox already use: a list does not belong in a one-line reply, and the reply stays small no matter how
many packages the device has. The limits, stated plainly: 4096 rows and 4 MB per file, whichever comes
first, and a page that hits either one is continued rather than abandoned. The reply carries
`start` and `next`, so `apps_list_from(next)` fetches the following page while `next < total`, and the
last page answers `next == total`. Each page is one scan of the package list, so a phone under the cap
(the highest real count reported is 719 packages) pays exactly one scan, and a device past it pays one
per page instead of being told to give up.

`app_apk(pkg, dest)` is the other half of that chain: it copies the APK into the app's own directory
so the program can share or save it. 512 MB is the cap, the base APK only, and the copy goes to a
temporary name and is renamed, so a program polling the destination never reads half a file.

Level of proof: the rules are driven on a JVM from the shipped source (`tests/app_icon_host.test.js`:
package names, dest paths, cache freshness, PNG header, reply line, eviction order), a real Ruu program
is built and reads the wrapper's reply against a stand-in (`tests/app_icon_channel.test.js`), and both
manifest writers are read back to check the `<queries>` element. **Nothing here has run on a device**:
whether a real icon rasterises, whether the cache serves it on the second call, and whether the
platform honours the `<queries>` declaration are unproven until an APK is run on a phone.

### Permissions: four states, and why not three

`perm_state(name)` answers without ever prompting. `perm_request(name)` is the only call that can
put a dialog in front of the user, and it answers with the state the request resolved to. Both
answer through one decision (`Perms.state`), so a request can never resolve to a word the query
would not report.

| word | what it means | what a program should do |
| --- | --- | --- |
| `granted` | the app holds it | use the feature |
| `denied` | not held, and Android will show the dialog again | ask, then explain if it is refused |
| `denied_permanently` | not held, and no dialog will come back: the only route is Settings | say why it is needed and offer Settings; never ask again |
| `not_declared` | the app's manifest does not ask for it at all | this is a build or authoring bug, not a user decision |

The two that are not ordinary denials are the point. An app that treats `denied_permanently` as
`denied` retries a dialog Android will never show, which on a phone looks like an app that is
broken. An app that treats `not_declared` as `denied` blames the user for a manifest that never
asked, and sends everyone looking at the user instead of the build.

**The order matters.** The installed package's requested permissions are read once, from
`PackageManager.getPackageInfo(pkg, GET_PERMISSIONS).requestedPermissions`, and anything absent from
that list answers `not_declared` before the platform is asked about a grant. A permission that is
not declared has no grant state at all: asking the platform about it returns "not granted", which
would be reported as a denial. Nothing we wrote is trusted over what the package carries, so a
declaration the build meant to make and did not is visible rather than papered over.

**Which permissions have no dialog.** All-files access (`files`) and exact alarms (`alarm`) are
special access, granted only from Settings. `perm_request` on either answers `denied_permanently`
while not held, opens the Settings screen, and sends a `perm <name> <word>` event when the user
comes back with the new state. The runtime permissions answer the request only once the user has
answered the dialog, because a request that returned before the user replied would be reporting a
state nobody had decided yet.

**Biometrics is a callback, so it is a request and an event.** A fingerprint prompt goes up, the
user touches the sensor, and the answer comes back later; there is no call that can return it. So
`biometric_request` returns `asked` as soon as the prompt is up and the answer arrives as
`bio <id> <word>`, read with `poll()` or `evt_raw()` - the same shape as a permission request, and
for the same reason: a program that blocked on a fingerprint would stop its own frame loop for as
long as the user takes to decide. `biometric_state()` answers without prompting, and `unavailable`
is never reported as `failed`: a phone with no reader has not rejected anyone. Host:
`tests/biometric.test.js` drives the decision for every error code the platform documents and fails
if an unavailable case is mapped to `failed`. Device: the `biometric` check reports what the device
can do, and says plainly that adb cannot press a sensor, so a shown prompt proves the request and
not the answer.

**Remembering what was asked.** `shouldShowRequestPermissionRationale` answers `false` both for a
permission nobody has asked for and for one the user has turned off, and the platform does not say
which. The wrapper keeps the names it has already put in front of the user in `files/perm_asked.txt`
and passes that in, which is what makes `denied` and `denied_permanently` distinguishable at all.

Host: `tests/perm_states.test.js` drives the decision directly on a JVM, all thirty-two input
combinations, and fails if `denied_permanently` is mapped to `denied`; it also runs a real Ruu
program against the wrapper's reply strings and checks that a word outside the four is refused
rather than passed on. Device: the `perm_states` check in `tools/device-tests-bridge.sh` asks about a
permission the build declares and one it does not, and fails if the undeclared one is reported as a
denial or if the query marks anything as asked.

### Scheduled work: what a schedule promises

`work_periodic(name, minutes)` and `work_enqueue(name, delay_ms)` schedule through JobScheduler. The
time is **not before**, never **at**: Doze and app standby defer both kinds, and a deferred job runs
when the platform decides. A period under 15 minutes is refused with an error, not rounded up. One
execution gets about ten minutes and then the system stops it, so a job that needs longer has to
finish its piece and schedule the next one.

Two cases, and the app tells them apart with one static boolean that `onCreate` and `onDestroy` set:

- **The app is open.** The job writes a line into `files/work.txt` (`<seq> <name> <when_ms>`, and
  `done rc=N` or `skipped still-running`) for the running program to read on its own loop. It is a
  file because `chan_evt.txt` has one cursor and `touch::poll()` drains it.
- **Nothing is running.** The job loads the program and runs it headless, so `Program.run()` executes
  with no activity and no surface. A program that assumes a canvas is there will find out here.

The generated manifest needs
`<service android:name="dev.ruu.app0.RuuJobService" android:exported="false" android:permission="android.permission.BIND_JOB_SERVICE"/>`.
Without that entry the platform refuses the schedule and every `work_*` call answers with an error
naming it, which is what the device script skips on rather than failing.

Having the entry in the file is not enough. Run 47612820049, on a device, installed and ran and the
platform still answered `Scheduled service ComponentInfo{dev.ruu.bdev/dev.ruu.app0.RuuJobService}
does not require android.permission.BIND_JOB_SERVICE permission`. The attribute is now written on
every job service, each element's attributes are written in ascending resource-id order (the order
aapt uses), and `manifestViolations()` states what each element requires, so a build refuses to
package a manifest that leaves one out (`tests/android_manifest_required.test.js`).

Attribute order is not claimed as the cause of that failure. AOSP's `ResXMLParser::indexOfAttribute`
matches a name against the element's attributes in a linear scan, so a reader that needs them sorted
is not something this tree can point at. Sorting them is cheap and matches aapt, but the run that
would separate order from a missing attribute has not been done: `aapt2 dump xmltree` on the artifact
APK is what settles it.

## androidapi: the dynamic bridge

`import androidapi;` (compiler/stdruu/androidapi.ruu) reaches Android APIs that have no typed
service in the wrapper. A program names a class, a method or a field at run time and the wrapper
performs the call with reflection, so a new device feature does not need a new Java method and a
new `classes.dex`. The typed services above stay the fast path; this is the escape hatch beside
them, and it changes none of them.

| call | what it does |
| --- | --- |
| `create_instance(cls, args)` | constructs one and returns its handle (the same op as `new_object`) |
| `call_method(h, method, args)` | calls one on a handle (the same op as `call`) |
| `context()` / `get_system_service(name)` | the wrapper's Context as a handle, and a service by Android's own name: `get_system_service("notification")` |
| `static_field(cls, field)` | reads a static field: `static_field("android.os.Build", "MODEL")` |
| `static_call(cls, method, args)` | calls a static method: `static_call("java.lang.Integer", "toHexString", Vec::from([arg_int(255)]))` |
| `new_object(cls, args)` | constructs one and returns its handle |
| `call(h, method, args)` / `field(h, name)` / `set_field(h, name, v)` | an instance method or field through a handle |
| `length(h)` / `element(h, i)` / `set_element(h, i, v)` | an array is a handle like any other object |
| `release(h)` / `live_handles()` | frees one; how many are live and what the cap is |
| `signatures(cls)` / `signatures_of(cls, method)` | what the class actually has, as `*max(int,int):int` |
| `set_static_field(cls, field, v)` | writes a static field |
| `run(Vec::from([op_..., op_...]))` | many ops in one exchange |
| `run_ui(Vec::from([...]))` | the same batch, forced onto the wrapper's UI thread |
| `request_permissions(id, permission)` | one permission, answered as an event with three states |
| `transport()` | `"direct"` or `"file"`: which transport calls are using |

Arguments are built with `arg_int`, `arg_long`, `arg_bool`, `arg_decimal`, `arg_string`,
`arg_null` and `arg_handle`; `arg_as(type, value)` forces one parameter's type.

**The value model.** Decided before the code, because this is the real work and the reflection is
not.

- Primitives cross as themselves: boolean, int, long, float, double. A string crosses as UTF-8 text
  with five escapes (percent, space, newline, carriage return, tab), so a string may hold Arabic; a
  NUL byte is refused as `unsupported_type nul_in_string`, because the file channel cannot carry one.
- `null` is bare `n`.
- An array is an object, so it crosses as a handle; `length`, `element` and `set_element` read and
  write it.
- Any other object crosses as a handle: an integer standing for the live Java object in a table
  capped at 128. Handles are not garbage collected and nothing expires them, so a leak appears as
  `too_many_handles` at the call that would have exceeded the cap instead of as silent growth. One
  release path: `release(h)`, and releasing twice is an error rather than a silent no-op.
- An enum return crosses as its name in a string; a `CharSequence` crosses as a string.
- What comes back is a `Ref`, read with `as_int`, `as_string`, `as_bool`, `as_float` or `as_handle`,
  each of which is checked rather than cast.
- Arguments are matched to parameters by score: exact type wins, a widening conversion is worse,
  `null` fits any reference type. A tie answers `ambiguous` with the candidates, and `arg_as(type,
  value)` settles it. Guessing a winner is how a bridge calls the wrong overload.
- `context()` is the wrapper's Activity as a Context - the object behind the handle is the Activity
  itself, so an Activity-only method resolves on it: `screen::lock` calls
  `Activity.setRequestedOrientation` through this handle and needs no extra op. The bridge harness
  asserts that rather than leaving it as a comment. `get_system_service(name)` is
  `getSystemService` on it, with the name Android itself uses (`"notification"`, `"connectivity"`,
  `"bluetooth"`, `"vibrator"`, `"clipboard"`, `"sensor"`, `"telephony"`). Both hand back handles;
  both are released like any other. An APK whose wrapper has no Activity answers
  `internal no_context_host`.

**The thread model.**

- A direct call runs on the Ruu thread. `ruu_bridge_call()` in the program's own `.so` calls
  `Bridge.direct()` in-process, so no other thread is involved and the UI thread is never waited on.
- A call that must run on the UI thread is posted with `post_ui(id, op)` and answered through the
  ring buffer; `run_ui` is the blocking escape through the file channel for the cases that
  genuinely must block.
- A Java thread never calls into Ruu. A listener is a `java.lang.reflect.Proxy` whose handler writes
  one line into a fixed ring buffer (4096 events) and returns the type's default; Ruu drains it on
  its own loop with `next_event(ms)` or `poll_events()`. So a callback cannot run on top of the Ruu
  thread, cannot deadlock it, and cannot hold a lock the UI thread needs.
- Order is per producer. A burst of 1000 arrives complete and in order; between two threads nothing
  is promised except that nothing is lost, and a full buffer reports a `dropped` event with a count
  instead of dropping quietly.
- A listener argument crosses as a value (string, number, bool, enum name, or an object's class
  name), not a handle, so a burst of callbacks cannot exhaust the handle table.
- The permission answer is the one thing that arrives on a Java thread and is not a value: it is
  turned into an event word (`granted`, `denied`, `blocked`) on the UI thread and read like any
  other event.

**R8 and string class names.** The bridge names classes, methods and fields as strings, and a
shrinker would rename them. Nothing in this build shrinks: `compiler/backend/apk` dexes the wrapper
with d8 and runs no R8 or ProGuard pass, so a string in a program is the name at run time. A release
build that ever turns on shrinking would need keep rules for classes a program names at run time,
which cannot be known ahead of time; the bridge and a shrunk build do not mix without keeping the
reflective surface, and a build that shrinks must be tested by running the program, not by reading
the rules.

**One proof on an API with no typed service.** `examples/notify_bridge` posts a notification through
`NotificationManager` with reflection only: `context()`, `get_system_service("notification")`, a
`NotificationChannel` from `create_instance`, a `Notification.Builder`, `build()` and `notify()`.
No Java in the wrapper knows what a notification is. It builds with
`ruu build android examples/notify_bridge --package=dev.ruu.notifybridge --out=build`; it has not been run
on a device here, so it is a proof that it builds and a thing to run, not a result.

**Two transports, one protocol.** The request and the answer are the same text either way; only
the road differs, and `transport()` says which one is in use.

| transport | how | when |
| --- | --- | --- |
| direct | `compiler/backend/android_bridge.c` is compiled into the program's own `.so`. `JNI_OnLoad` caches the `JavaVM`, the `Bridge` class and its `direct` method once at load; `ruu_bridge_call()` attaches Ruu's thread on first use and calls `Bridge.direct(request)` in-process. | every call, when the bridge is there |
| file | `chan_req.txt` in, `chan_resp.txt` out, handled on the wrapper's UI thread and polled every 150 ms. | UI work (`run_ui`), and the fallback when the direct path is not ready |

Host measurements, a desktop JVM and not a phone: reflection with cached ids 82 ns, the text
protocol on top of it 3.2 us, the direct call 3.8 us at the C entry and 19 us end to end from Ruu
(building the request text and parsing the answer included), and the file channel 145 ms mean
(min 100, max 201). The transport was the cost, not the reflection, which is why the direct path
exists. Nothing here is a device number: on ART the direct call will be some other number of
microseconds, and the ratio is what matters.

The class must be resolved in `JNI_OnLoad` and not later: `FindClass` on a thread attached with
`AttachCurrentThread` looks in the system class loader, which cannot see app classes, so
`dev.ruu.app0.Bridge` would not be found there. `JNI_OnLoad` also has to stay a dynamic symbol in
the program `.so`, or the loader never calls it and every call silently falls back to the file.

**One exchange for many calls.** Through the file channel a call costs about 150 to 250 ms, which
is the wrapper's file poll (150 ms) plus the Ruu-side wait (100 ms); the reflection itself is
microseconds. So `run()` sends N ops in one request and gets N answers back, one per line, in
order, each `ok <value>` or `error <code> <detail>`. A batch of 64 ops is one exchange; the cap is
64 and a bigger request is refused whole. A failing op is an error in its own slot and the ops
around it still answer. On the direct path a batch still saves the per-call entry and attach check,
but the reason it exists is the file channel: a screen that reads twenty values pays one trip, not
twenty.

**Callbacks: a ring buffer, not a call into Ruu.** `watch(h, "set", "java.util.function.Consumer", 7)`
builds a `java.lang.reflect.Proxy` for any interface, attaches it by name, and tags what it hears
with event id 7; `proxy(iface, id)` gives the same proxy as a handle for an API that takes a
listener as an argument. When it fires, one `InvocationHandler` writes a line into a fixed ring
buffer (4096 events) and returns the type's default. `post_ui(id, op)` runs one op on the UI thread
and writes its answer into the same buffer. Ruu drains both with `next_event(ms)` / `poll_events()`
on its own loop, so a Java thread never calls into the program: a callback cannot run on top of the
Ruu thread or deadlock it. Order is per producer (a burst of 1000 arrives complete and in order);
between two threads there is no order to promise, only that nothing is lost. A listener argument
crosses as a value (string, number, bool, enum name, or an object's class name), not a handle, so a
burst cannot exhaust the handle table. If the buffer does fill, the drain reports a `dropped` event
with a count instead of losing events quietly. Releasing a proxy handle frees the handle slot; it
does not detach the listener, which lives as long as the object it is attached to.

**Permissions: one function, three answers.** `request_permissions(9, "android.permission.CAMERA")`
posts a request through the Activity and returns the request code; the answer arrives as an event with
id 9 and kind `permission`, whose word is `granted`, `denied` or `blocked`. The three are kept apart
on purpose: `denied` means Android will show the dialog again, `blocked` means it will not (the user
chose "don't ask again", or a policy refused it), and a program that cannot tell them apart asks
again forever while the user sees an app that does nothing when tapped. A wrapper with no Activity
attached answers `androidapi::internal` with `no_permission_host` instead of waiting for a dialog
that was never shown.

**Why a UI call is posted and not called.** A View method must run on the UI thread, and the Ruu
thread must not wait for the UI thread: the moment it holds a lock or a handle the UI thread needs,
that is a deadlock, and the 150 ms poll was never the reason to avoid it. So a UI call is posted and
answered asynchronously through the same ring buffer as the callbacks. `run_ui()` remains the slow,
safe, synchronous escape for the cases that genuinely must block.

**What it will not do.** No callbacks *into* Ruu code: there is no way to run Ruu on a Java thread,
only to be told what happened. No lifecycle: `onPause`, `onResume` and the rest stay the wrapper's
business. Permissions are the exception, because the wrapper can show Android's own dialog:
`request_permissions(id, name)` asks for one and answers as an event whose word is one of the same
four states the channel answers with - `granted`, `denied`, `denied_permanently` or `not_declared` -
so the two routes cannot disagree about what a permission's state is called. No hidden APIs: from Android 9 the platform refuses reflection on non-SDK interfaces, so a hidden
method answers `no_method` even though it exists. The bridge never calls `setAccessible` and reads
only public members, which is why the blocklist arrives as an error and not as a crash. **Threads:**
the direct path runs on the Ruu thread, so a call that insists on the UI thread (a `View`, a dialog,
an `Activity` method) throws there and belongs in `run_ui()`, which goes through the file channel and
the UI thread. A call that does network I/O throws `NetworkOnMainThreadException` on the UI thread
and is not a way around that: use `android::http_get` for network.

**Handles.** An object, arrays included, comes back as an integer handle standing for the live Java
object inside the wrapper. Handles are not garbage collected: the table is capped at 128 and the
next object past it answers `too_many_handles`, so a missing `release()` shows up as an error
instead of silent growth. A handle keeps its object alive, so a held Activity handle holds the
Activity.

**The cap is the contract, not a setting.** 128 is a fixed number in the wrapper (`HANDLE_CAP` in
Bridge.java): it is not a flag, it does not follow the heap, and it does not grow. A program that
walks a big collection keeps a small fixed set of handles and releases each one inside the loop: the
cursor, the row, the value it read, then `release` on the row before the next one. A loop that keeps
every row it has seen needs a different design, not a bigger table: copy what it needs into Ruu
values as it goes (a string, a number, a bool) and release the object. The failure is legible when it
happens: `too_many_handles n=128 cap=128`, at the call that would have exceeded the cap, which is
where the leak surfaced and not necessarily where it started. `live_handles()` before and after a
loop is how a program shows it is not leaking. Raising the number is a wrapper change and a dex
rebuild, so it is a decision and not a runtime option; a program that needs more than a page of live
objects at once should be restructured before that number is touched.

**When the wrapper does not answer.** A request waits 10 s and then returns
`androidapi::no_wrapper` for every op in it. It never blocks forever and never returns a made-up
value. An APK whose `classes.dex` predates this service answers `unknown_service`, which the module
reports with a message naming the stale dex.

**The files stay bounded.** `chan_req.txt` and `chan_resp.txt` are overwritten whole on every
exchange, never appended, so neither grows with the length of the session: each holds one request
and one answer, and a batch is capped at 64 ops. The bridge never writes `chan_evt.txt`.

**Errors.** `core::error_code(e)` is `androidapi::<code>`, one of `no_class`, `no_method`,
`no_field`, `not_static`, `not_instance`, `not_public`, `final_field`, `bad_arg`, `bad_handle`,
`bad_index`, `not_array`, `ambiguous`, `threw`, `too_many_handles`, `unsupported_type`, `bad_op`,
`internal`, `protocol`, `no_dir`, `io`, `no_wrapper`. `threw` carries the platform's own exception
as `<ExceptionClass>: <message>`, e.g. `SecurityException: Permission Denial`. `ambiguous` means two
overloads fitted equally: the bridge refuses to guess which one was meant, and `arg_as()` on one
argument settles it. `no_method` can also mean "it exists but is not public API".

**Ask before you invent.** `signatures("android.bluetooth.BluetoothAdapter")` answers the public
methods that exist on the phone in front of you. A program, or a model writing one, should call it
before reaching for an API it is not sure about: a call to a method that is not there compiles and
then fails at run time, which is worse than knowing in advance.

**Level of proof.** The Java compiles against the API 35 `android.jar` at the same source level
`tools/build-wrapper.sh` uses. The protocol, the value model, batch attribution, the handle cap and
every error code are covered by a JVM harness that runs without a phone (`tests/bridge_jvm.test.js`),
and the direct path is covered end to end by `tests/bridge_host.test.js`: a real JVM, the real
`android_bridge.c`, and a real Ruu program built with `--target=host`, asserting one exchange for a
batch of twelve mixed ops, a failure that stays in its own slot, the handle path, a signature query,
the refusal of a character outside the BMP, and twenty thousand calls through the whole path. The
JNI function tables are generated from a real `jni.h` by `tools/gen-jni-table.mjs` rather than
retyped.

To run those two suites yourself, from the repo root:

    RUU_ECJ=/path/to/ecj.jar node --test tests/bridge_jvm.test.js
    RUU_ECJ=/path/to/ecj.jar RUU_JVM_LIB=/path/to/libjvm.so RUU_ZIG=/path/to/zig \
      node --test tests/bridge_host.test.js

`RUU_ECJ` is only needed when the machine has no `javac` (any ecj jar works, and
`tools/build-wrapper.sh` accepts the same variable). `RUU_JVM_LIB` is `lib/server/libjvm.so`
inside any JDK. `RUU_ZIG` is the zig distribution the llvm backend uses. Each test skips with a
reason when one of them is missing, so a skip is not a pass.

**What has not been proven.** No step of this bridge has run on a device or on ART. Every result
above is host-verified: a desktop JVM, and a host build of the same Ruu program. Specifically:
the permission dialog has only run against a fake host that calls `onPermissionResult` directly, so
"the Activity asks, the user taps, the result fires, the event lands" is unproven, and so is the
mapping from `shouldShowRequestPermissionRationale` being false to `blocked` on the Android version
in use. Non-SDK reflection has never been exercised on a real ART: the `no_method`/`not_public`
answers for hidden members are the platform's documented policy, not something observed here. The
handle cap of 128 is tested at its boundary (the 129th object is an error) but has never been
approached under a real app's object churn, and the event buffer's 4096 cap has never been reached,
so the drop path is implemented and reported but not observed. Every timing in this document is a
host timing: there are no ART numbers, and the thread attach through `AttachCurrentThread`, the
`JNI_OnLoad` ordering against `System.loadLibrary`, and the fallback poster used when no Activity
attaches have all run only off-device. Treat a device run as the first real evidence, and say which
Android version and runtime it used.
## The wrapper keeps its own package

`classes.dex` is the prebuilt wrapper, used verbatim: its classes stay in `dev.ruu.app0`, the
manifest names the activity as `dev.ruu.app0.MainActivity`, and `libprogram.so` exports
`Java_dev_ruu_app0_Program_run`. `--package` sets the app's install identity, label and data
directory and nothing else, so any valid Java package name works and no dex byte depends on it.
A package name is what Android accepts: two or more dot-separated segments, each starting with a
letter and continuing with letters, digits or underscores, up to 255 characters. Upper case and
underscores are allowed by the platform and discouraged by convention; this build accepts them
rather than refusing something a phone would install. The rule lives in one place
(`compiler/backend/apk/manifest-attrs.js` `packageProblem`) and both the flag and `ruu.json` are
held to it, with a message that names the segment at fault. One copy of that rule once demanded
exactly twelve characters, which refused every ordinary reverse-domain name (`dev.ruu.atlas` is
thirteen) until it was fixed.
(An earlier build rewrote the wrapper's string table to move its classes into the app's package
and appended the rewritten `string_data` items after `map_list`, which the dex format forbids;
apps whose package name was not the same length as the placeholder died on the phone with a
ClassNotFoundException before their first line ran. `tests/android_dex.test.js` holds the line:
the dex in an APK must equal the wrapper template byte for byte.)

## The surface, the system bars and coordinates

With targetSdk 35, Android 15 and later draw the window edge to edge: the system no longer insets the
content. The wrapper therefore applies the status-bar, navigation-bar and cutout insets to its root
view as padding, so the surface is the content area, drawing and touch share one origin, and a program
never subtracts anything. `import screen;` reads the numbers (`screen::area()`, `screen::insets()`,
`screen::full_bleed()`, from `files/screen.txt`). `ruu build android ... --full-bleed` asks for the whole
window instead: no padding, `screen::insets()` reports what to keep clear. The wrapper logs the insets
and, for the first twelve touches, the raw and local touch coordinates and the surface origin to
`files/crashlog.txt` and the `ruu` logcat tag (the wrapper's own log; `steps.txt` is the native runtime's and exists only once the program runs).

## Starting a stage without a tap

A normal `ruu build android` opens straight into the program: there is no gate and nothing to tap.
The report gate below is the test harness, built in only with `--report-gate` (it adds an
`assets/ruu_gate` marker the wrapper looks for), and it also shows when the library fails to load,
since the report is then the only place the reason can be read. In a `--report-gate` build the
launch screen is the report gate: the previous run's log, and three buttons that load the
library only, create the surface only, or run the program. The report fills the screen and grows
with the log, so the buttons sit at a height that changes from run to run, and a script that taps
them by y coordinate is guessing. A CI run that guessed wrong tapped the report's text, left the
gate up, and uploaded three identical menu screenshots with nothing in the log about the program
having been asked to start.

The stage can be chosen at launch instead:

    adb shell am start -n <pkg>/dev.ruu.app0.MainActivity --es ruu_mode program

`ruu_mode` takes `program`, `surface` or `library`; `--ez autorun true` is the short form for
`program`. With it the wrapper skips the gate and calls the same code the button would, and writes
`autorun <mode>` to both `files/crashlog.txt` and the `ruu` logcat tag, so a script can wait for that line
instead of sleeping. With no extra, or an unknown value, a `--report-gate` build shows its gate and keeps its
buttons, and a normal build starts the program.

`tools/emu.sh` is the driver the emulator workflow runs. It starts each of the three stages with
that extra, waits for the marker, and falls back to `tap_label` only if the marker never appears,
logging that the extra was ignored (an older APK, or a build without this change).

## Presenting a CPU canvas to the surface

A program that draws into a software canvas (`ruu_gfx_fb_init`) has three calls:

    ruu_gfx_ready()                     // bring EGL up (also done lazily by blit and swap)
    ruu_gfx_blit_rect(x, y, w, h)       // draw the canvas into a rect on the surface
    ruu_gfx_swap()                      // present

`ruu_gfx_blit_rect` is a NEAREST-sampled scaled blit, so an integer upscale is pixel-exact and a
360x640 logical screen fills a 1080x2400 phone as 1080x1920 with the theme background above and
below (aspect is preserved; a non-integer factor repeats or drops single rows, which is why
kit-demo picks an integer k). `ruu_gfx_blit(x, y)` is the 1:1 case and is what a canvas the size
of the surface uses.

Neither blit nor swap needs `ruu_gfx_ready()` first: both bring EGL up themselves. That matters
because the first version only did it in `ruu_gfx_ready`, so a program that drew with
blit/swap alone (kit-demo) ran, reported frames, presented nothing and showed a black screen.
On the host the same program looked perfect, because the shim's blit has no surface to bring up.
The first swap logs `gfx: first swap ok=<0|1> glerr=<n>` and, before it, `gfx first frame:
<w>x<h> px4x4 nonblack=<n> sum=<s>` read back from the framebuffer, so a black screen can be
told apart from a failed bring-up without another rebuild.

A blit that finds no Surface yet is held, not dropped. The wrapper starts the render thread in
`surfaceCreated` and only hands the Surface over in `surfaceChanged`, so a program that draws
exactly once can reach its blit before the window exists. The runtime records the request (the
canvas is still in memory), presents it the moment a Surface is installed - and on every sleep
until then - and does not count that wait as a failed attempt. A Surface that never arrives is not
a silent wait either: after 30 s of waiting the runtime logs one line saying the frame is held, and
a Surface that arrives after that line still gets the frame. That is the guarantee: a draw the
program issued reaches the screen. It is what makes a splash, a static screen or a single-page
utility a legitimate Ruu app rather than a race, and it is the same call that repaints the held
canvas after a rotation.

A program that draws with GL instead of into a canvas has no such hold. An immediate-GL draw issued
before a Surface exists is dropped and cannot be replayed, because there is no EGL surface or
context to record it against - the swap in that case already logs `gfx swap: no EGL surface`. That
is a contract, not an accident: a GL app must repaint when the generation changes, which is what
`frame::begin` does for you (see below).

A program that draws with GL (not a blitted canvas) has to repaint when the wrapper hands it a
new surface: a resize or an inset change calls `nativeSurface` again, which destroys the EGL
surface and leaves the new window empty. `ruu_gfx_ready()` cannot tell you that happened, because
ready() brings the surface up itself, so a poll of it always answers 1 and the "it was down" edge
never occurs (that is exactly how the GPU demo ended up showing a stale frame after a recreate).
Compare `ruu_gfx_surface_gen()` instead: it counts surface changes, so a repaint loop keeps the
value from the last frame it drew and redraws when a later poll sees a different one.

The contract in one line: the generation moves when the framebuffer comes up or changes size, and
a present does not move it. A present must not move it, or an app that polls the generation to
decide whether to repaint would repaint on every frame and never stop. `tests/gfx_surface_gen.test.js`
pins the contract on the host, and `fb/shim_env.c` implements it the same way.

## A project's own files: `assets/`

A file a program needs at run time - a model, a dictionary, a font - lives in `assets/` beside the
entry program. `ruu build android` walks that directory and writes every file into the APK's
`assets/`, keeping the tree, so `assets/fonts/face.bin` is the name the program asks for
(`asset::read("fonts/face.bin")`). The release bundle carries the same files under `base/assets/`,
which is where bundletool copies them into every APK it builds from it. A project with no `assets/`
directory, or an `assets/` directory with nothing in it, packages nothing and builds: neither case
changes a byte of the output.

Proven by `tests/android_project_assets.test.js`: an APK built from `tests/android_assets/project`
lists `assets/data.txt` and `assets/nested/note.txt` in `unzip -l`, the extracted entries carry the
source files' sha256 (`a7b80aca...f63f65d8` for `data.txt`), and the program reads them back and
prints values derived from their contents. Before that function existed, this section's packaging
claim was a sentence naming a function that did not exist, and a 19,072,344-byte model in
`examples/android-llm/assets/` shipped as an APK with no `assets/` entry at all.

The other half is the wrapper's `asset` service, `svcAsset` in `MainActivity`: it opens
`getAssets().open(name)`, seeks for a range, writes the bytes into the app directory and answers
`<file> <bytes>`, refusing a name with `..` or a leading `/` and capping one reply at 64 MiB. Until
25 December 2026 that branch did not exist - the dispatch answered `error unknown_service`, so a
program could ship its assets and read none of them - and `tests/android_asset/fake_asset.js`, the
stand-in the module's tests use, claimed in its header to mirror a Java branch that was not there.

`tools/device-tests-asset.sh` drives `examples/asset-probe` on a device and asserts the length, the
first line, the line count, a 5-byte range, a nested name and `asset::not_found` for a name that is
not packaged, and it names `channel::unknown_service` as its own failure so a stale wrapper cannot
pass. It ran on the emulator in run 52213725493 (job 161466994402, 28 December 2026) and its evidence
file lists what the device printed: `asset_len=800`, `asset_first=ruu asset line 0001`,
`asset_lines=41`, `asset_range=ruu a`, `asset_nested=nested asset, one line`,
`asset_missing=asset::not_found`, six PASS lines and `== 6 assertions, 0 failed, 0 skipped,
0 unproven`. So a program on a phone reads a file out of its own APK's `assets/` and prints what it
read. That is the read half. It says nothing about the model runner.

## The model runner on a phone

`examples/android-llm` loads a GGUF and generates tokens with `llama`, and it draws them rather than
printing them, so a device run of it left nothing in logcat to assert. It now prints every fact it
learns under the wrapper's tag as well: `llm_model_from`, `llm_model_bytes`, `llm_shape`,
`llm_tokens`, `llm_text` (bracketed, so an empty result is visible) and `llm_model_err` when there
are no weights at all.

`tools/device-tests-llm.sh` pushes the committed fixture `tests/fixtures/gguf/stories260K.gguf` to
`files/model.gguf`, checks the bytes that arrived, starts the program and asserts the token line and
the decoded text. It keeps four failures apart: no weights (`llm_model_err`), weights loaded and no
token line, tokens and no text, and no lines at all (unproven). The claim this row makes is the token
text printed on the device - not that a model loads, and not that a file was read out of the APK,
which is the row above. A host run of the same program on the same fixture printed
`llm_tokens=8 ms=1603 per=200` and `llm_text=[ there was a little girl named]`; the device is
expected to print the same text, and a different one is reported as a note rather than a failure.
It is in the battery and has not been dispatched.

## Verifying a debug APK before you hand it to anyone

Debug APKs from this toolchain carry only the APK Signature Scheme v2 block (no v1 META-INF
files, no v3), which is enough at minSdk 24. A malformed v2 block makes Android report the
package as invalid ("الحزمة غير صالحة") and say nothing else, so verify before sending:

    tools/apk-verify.sh out/dev.ruu.gpu-debug.apk

That script runs Google's apksig through uber-apk-signer, not our own signer's code. A verifier
written by the same author as the signer can repeat the signer's mistake; ours did exactly that
once. It prints `signature verified [v2]` and `zipalign verified` on a good build, and names the
fault (for example `Malformed APK Signature Scheme v2 digest record #1`) on a bad one.

Format notes, since they are easy to get wrong: the signed data is a length-prefixed sequence of
length-prefixed digest records, each record being a uint32 signature algorithm id (0x0103 for
RSASSA-PKCS1-v1_5 with SHA-256) followed by a length-prefixed digest. The sequence and every
record inside it carry their own length prefix. The signature is over the signed-data contents
(without the outer prefix), the digest covers the zip entries, the central directory, and the
end-of-central-directory record with its central-directory offset pointing at the signing block.

## Verifying a release bundle with bundletool

An `.aab` is a protobuf manifest in a zip; `bundletool` is Google's own reader for it, and it is
the one check that does not go through our encoder. Get the runnable jar from the GitHub release,
not from Maven Central: `com/android/tools/build/bundletool` there is the library jar with no main
class (`no main manifest attribute`), and `dl.google.com/bundletool-all` does not serve it. The
fat jar is

    https://github.com/google/bundletool/releases/download/1.17.2/bundletool-all-1.17.2.jar

Then, on a bundle this toolchain produced:

    java -jar bundletool-all-1.17.2.jar validate --bundle=out/dev.ruu.app-release.aab
    java -jar bundletool-all-1.17.2.jar build-apks --bundle=out/dev.ruu.app-release.aab \
      --output=out/app.apks --mode=universal \
      --ks=out/release.jks --ks-key-alias=release --ks-pass=pass:... --key-pass=pass:...

`build-apks` needs a keystore to sign the APK set even though the bundle is already signed. The
universal APK is inside the `.apks` zip as `universal.apk`; unpack it and compare its manifest with
the APK `--type=release-apk` produced from the same program: every attribute should match, and the
only additions are bundletool's own `meta-data` (`com.android.dynamic.apk.fused.modules`). That
comparison is how the opt-in `<application>` attributes (`allowBackup`, `largeHeap`,
`windowSoftInputMode`) were shown to survive the bundle-to-APK path.

One trap for the test helpers: bundletool deflates `AndroidManifest.xml`, and `readStoredEntry` in
`tests/helpers/axml-read.mjs` only reads STORED entries. Pull the entry out with `zipfile` and parse
the bytes with `walk()`.

## Rebuilding the wrapper (the dex in the tree is the wrapper)

The Java wrapper in `compiler/backend/apk/wrapper/dev/ruu/app0/` is not compiled at APK build
time. `compiler/backend/apk/wrapper/classes.dex` is a checked-in build artifact, and the APK
builder copies it into every APK byte for byte. A Java change without a rebuild ships nothing,
and the APK looks exactly like the old one: that is how a menu with no autorun branch reached the
emulator while the source in the tree did have it.

    ANDROID_HOME=/path/to/sdk bash tools/build-wrapper.sh

The script finds `android.jar` and `d8` under the SDK, compiles the wrapper with `javac` (or
`RUU_ECJ=/path/ecj.jar`), runs `d8 --release --min-api 24`, writes the dex, prints its sha256 and
fails unless the dex contains `ruu_mode`, `autorun.txt` and `intent action=`. `RUU_DEX_OUT=path`
writes the dex somewhere else, which is how the test compares a fresh build with the committed
one without touching the tree.

`tests/apk_wrapper_dex.test.js` is the line that keeps the two together: it greps the shipped dex
for the strings the wrapper needs, and when a Java compiler and d8 are present it rebuilds and
compares the bytes, failing with "the wrapper source and the shipped dex disagree" when they do
not match. Run it after every Java edit.

## The launch screen: one declaration, two configs

Android has one launch screen and it is the system's. On API 31+ the platform paints
`windowSplashScreenBackground` behind the app icon and hands the window over once the app has drawn;
below 31 it paints the activity theme's `windowBackground`. Nothing holds either one up for longer,
and `windowSplashScreenAnimationDuration` times an animated icon rather than delaying the handover, so
Ruu does not expose a duration: a knob that looked like "splash for two seconds" and did nothing would
be a lie in a config file.

A project declares the colour, and optionally an image, once:

```json
"splash": { "color": "#101418", "icon": "art/launch.png" }
```

The build turns that into one style, `RuuSplash`, written in two configs: the default config carries
the colour as `windowBackground`, and the API 31 config carries the same colour as both
`windowBackground` and `windowSplashScreenBackground`, plus the image as
`windowSplashScreenAnimatedIcon` when the project supplied one. With no image the platform draws the
launcher icon itself, which is what "the system icon" means and needs no resource at all.

The activity theme is the post-splash theme - the platform has no second one - so `android:theme`
points at `@style/RuuSplash`, and the window background is the same colour on both sides of the
handover. A splash that hands over to a different background is a flash, and a flash is worse than no
splash.

What it does not do: a designed first screen. A logo, a wordmark or any text is the program's own
first screen, drawn by the program. A splash that draws something the app then has to draw again is
two screens pretending to be one.

What is verified, and where: a build of `examples/splash-demo`, read back with `aapt2 dump resources`
(the platform's own resource reader, build-tools 35.0.0), prints the type, the entry, both configs and
every item:

```text
type style id=02 entryCount=1
  resource 0x7f020000 style/RuuSplash
    () (style) size=1 parent=0x0103012a
      0x01010054=#ff101418
    (v31) (style) size=3 parent=0x0103012a
      0x01010054=#ff101418
      0x0101062c=#ff101418
      0x0101062d=@mipmap/ruu_splash_icon
```

and `aapt2 dump xmltree --file AndroidManifest.xml` shows `android:theme=@0x7f020000` on
`<application>`. The bundle carries the same entry list through `resources.pb`
(`resourcePbEntries` maps it, `tests/splash_resources.test.js` holds both writers to the same ids and
reads the style's two config values back out of the protobuf). What none of that proves is what a
phone paints: the first frame and the handover need a device, and the device run is the repo lane's.

## App startup: what was measured, and what the number is worth

The measurement below was made by the emulator stage in `tools/emu.sh` together with
`examples/android-min/main.ruu`, both of which live on the branch `perf/startup-floor` and are not in
this tree, so nothing in this tree can reproduce it today. The numbers are that run's, cited with its
run id and its APK shas. The branch is kept rather than merged because the harness changes no build
input and its effect is smaller than its own noise: landing it would add a stage to the emulator job
that cannot resolve the thing it measures.

How it was measured: `adb shell am start -W` reports the activity manager's own `TotalTime`, which is
process start to the first frame the system waits for; a stopwatch around adb would measure the harness
instead. Cold is a fresh process after `am force-stop` with no reinstall; warm is `HOME` then a relaunch
with the process still alive. Three runs each. The harness performs one throwaway launch of each app
after the install and before the cold rounds, so the first reading is not the install; the log of the
run cited below does not print that step, because printing it was added to the harness afterwards,
while the step itself was in the code that run built.

| app | what it is | cold runs (ms) | cold min / median | cold spread | warm min |
| --- | --- | --- | ---: | ---: | ---: |
| `dev.ruu.nogate` | draws a GPU frame | 981 / 897 / 870 | 870 / 897 | 12.8% | 71 ms |
| `dev.ruu.min1` | one line: `print` | 899 / 974 / 747 | 747 / 899 | 30.4% | 73 ms |

Run 47827866087, job 146658739446, on the branch head `af6145d1a`. Device:
`sdk_gphone_x86_64-userdebug`, API 30, abilist `x86_64,x86,arm64-v8a,armeabi-v7a,armeabi`, under KVM
with SwiftShader. This is an **x86_64 emulator, not an ARM64 phone**, and none of these numbers may be
quoted as a device number. APKs: `6c81ca1a` (3,846,756 B) and `2b3cd37d` (1,449,492 B).

**The finding: startup here is a fixed cost.** The two apps are indistinguishable. Their cold ranges
overlap from 870 to 974 ms, their medians are 2 ms apart, and the 123 ms gap between the minima is one
fast run of the smaller app. A program that prints one line and a program that draws a frame cost the
same to start within the noise, so an app's own code is not where a startup fix would come from.
Whatever the floor is made of, the process, the native library load and the wrapper's activity are the
candidates, and splitting them apart is where a measurement on a real ARM64 phone would start.

**The instrument is coarser than the effect anyone would want to claim.** Within one run, cold spread is
12.8% for the app that draws and 30.4% for the one-line app, and warm spread is 70.4% to 124.7%. Between
runs the same app on the same profile has given 771 ms cold and 54 ms warm (run 47682357816, APK
`95a9b27b`, a run whose job concluded failure and which is cited here as superseded, not as evidence)
and 870 ms cold and 71 ms warm (run 47827866087, APK `6c81ca1a`): 13% and 31% apart, which is the same
size as the spread inside a single run. So the honest statement is a range, not a point: cold roughly
750 to 980 ms, with the extremes the runs actually printed, 747 and 981 ms, both in the table above.
Warm minima in this run are 71 and 73 ms, and 54 and 71 ms across the two runs of the app that draws,
with individual warm runs printed as high as 121 and 164 ms. Expect about 110 ms of uncertainty cold
for the app that draws and about 230 ms for the one-line app, and about 50 ms warm for the app that
draws against 90 ms for the one-line app.

**What it would take to see a 100 ms effect.** Three runs cannot: the spread of three is already larger
than the effect. Either many more runs with a median and an interval (ten or more per app, and the two
apps alternated inside one boot so that drift hits both), or a different instrument: `atrace`/Perfetto
app-start tracing, which reports the same interval without adb in the loop, or a release build on a
physical ARM64 device, where the fixed cost that dominates here is not the same cost. The harness on
`perf/startup-floor` now alternates the two apps inside one boot, which is the first of those; the run
count is still three, so the resolution has not changed yet. Until one of them exists, treat a startup
change as unmeasured rather than improved.

## Lifecycle: rotation, multi-touch, queries, the router and deep links

Five things an app used to lose on Android, and what the build now emits for each. The generated
manifest is checked byte for byte on the host (`tests/android_manifest_lifecycle.test.js` reads it
back through the AXML resource map, because an attribute with the wrong resource id is ignored in
silence), and all five are exercised on a device by `tools/device-tests-lifecycle.sh` against
`examples/android-lifecycle`. Each claim below says which level proved it.

### Rotation does not restart the program

The activity carries `android:configChanges="screenSize|orientation|screenLayout|smallestScreenSize|keyboardHidden"`
(0xDA0). Android delivers the rotation to the running activity instead of destroying it, so `main()`
runs once for the life of the process and the program keeps its state.

`screen::poll() -> ?Size` reports the new size once, on the edge: it returns `some(Size)` when
`files/screen.txt` changed since the last call and `none` otherwise. It needs no Java change,
because `publishScreen()` already republishes that file and the native layer bumps the surface
generation. A program that draws on a size change polls it in its frame loop:

    var s = screen::poll();
    match s { some(size) => redraw(size.w, size.h), none => {} }

Host: `tests/screen_resize.test.js`. Device: the script rotates to landscape and back and fails if
`boot` moved, if the pid changed, or if no resize event arrived.

The emulator cannot prove a physical rotation: `settings put system user_rotation` changes the
configuration and the activity lifecycle exactly as a phone does, but no sensor moved.

### Orientation at run time

The build-time choice is the manifest's (`"orientation": "portrait"` in `ruu.json`); a project that
sets it never rotates at all. A program that decides for itself uses `screen`:

    let now = screen::orientation();          // "portrait", "landscape" or "square" ("" with no wrapper)
    screen::lock("landscape");                // or "portrait", "sensor", "sensor-landscape",
                                              // "sensor-portrait"; screen::unlock() follows the device
    let asked = screen::locked();             // what the activity is currently asked to be

    while true {
      match screen::rotation() {              // once per change, carrying the new orientation
        some(r) => { if r.orientation == "landscape" { go_wide(r.w, r.h); } }
        none => { }
      }
      ...
    }

`rotation()` and `poll()` keep separate edges: a program may use either or both, and one consuming
the other's event is exactly the silent drop this chapter is about. Both are read off
`files/screen.txt`, which the wrapper republishes when the surface is laid out again.

`lock()` goes through the reflection bridge (`Activity.setRequestedOrientation`), so no Java method
was added for it and the wrapper's own dex is unchanged.

A rotation the app asks for is the same configuration change a physical one is, so it arrives at the
running activity rather than restarting it. That is the claim, and it is only a claim until a device
shows it: `tools/device-tests-lifecycle.sh` asks for landscape from inside the app and asserts the
orientation event arrived, `boot` is unchanged and the pid is the same. Host:
`tests/screen_orientation.test.js` covers the event and the bad-name refusal; the lock itself cannot
run on the interpreter, because the reflection bridge is extern and needs the native backend.

### The `screenOrientation` id was wrong

`android:screenOrientation` was written with resource id 0x01010227, which is `privateImeOptions`.
PackageParser matches attributes by id, not by name, so the value was ignored and seven portrait
examples (android-arabic-cache, android-arabic, android-image-bench, android-image, android-project,
physlab, todo-app) got a rotation-capable activity instead of a portrait one. The id is 0x0101001e.
Every other id in the generator was checked against platform-35's `android.jar` the same way.

### Multi-touch keeps the single-pointer API

`touch::` is unchanged: `poll() -> Vec<Event>`, `is_down()`, `down_x()`, `down_y()`, `is_tap()`
and `swipe_dir()` still describe one pointer, so an existing app compiles and behaves as it did.
`ptouch` (in the same module) adds the rest:

| call | gives |
| --- | --- |
| `ptouch::count() -> int64` | pointers down in the last event |
| `ptouch::ids() -> Vec<int64>` | their ids, in the order the wrapper sent them |
| `ptouch::centroid() -> Point` | x, y of the mean position |

While a run is being diagnosed, the wrapper also keeps a tally of the `ptouch` lines it wrote in
`files/ptouch.txt` (`down N move N up N cancel N last <kind> <id>`), so an event that never reached
the program can be told apart from one the program never read.
| `ptouch::spread() -> int64` | mean distance from the centroid |
| `ptouch::pinch() -> float64` | ratio against the previous event: >1 spreading, <1 closing |
| `ptouch::rotation_deg() -> float64` | change in the angle of the pointer set, degrees |
| `ptouch::pointers() -> Vec<Pointer>` | the whole set, each with id, x, y, down |

Host: `tests/android_touch_multi.test.js` (three pointers, a pinch, a rotation) and
`tests/lifecycle/touch_multi.ruu` runs the same maths in the interpreter. On a device the script
proves the single-pointer path (`ptrs=1` after a swipe) and that the plumbing does not crash.

**A two-finger gesture stays UNPROVEN on an emulator**, and the script says so in its own summary
rather than counting it as a pass: `adb shell input` injects one pointer, so MotionEvent never
carries two. The wrapper lane has a `sendevent` injector that writes the touchscreen device
directly and may prove it; until a run does, this is a labelled gap, not a tested feature.

### `<queries>`: only the packages a project declares

Android 11+ filters package visibility. Without a `<queries>` element
`PackageManager.getLaunchIntentForPackage` returns null for an installed, callable app, and
`channel::open_app` answers `channel::open no_handler` for no reason the program can see.

A project declares the packages it may look up, in `ruu.json` or on the command line:

    { "queries": ["com.android.settings"] }
    ruu build android main.ruu --queries=com.android.settings

The honest limit: **a package name built at run time cannot be seen**, because it is not in the
manifest when the platform builds the visibility list. `open_app` returns the named error
`channel::open no_handler` for it instead of pretending the lookup worked, and the only fix is to
declare the package. The device script checks the declared case: it writes `files/go_open.txt`,
the example calls `open_app("com.android.settings")`, and a missing `<queries>` entry fails the run
with `open=channel::open no_handler`.

### The router, and the back button

`compiler/stdruu/router.ruu` is a screen stack over one activity:

| call | does |
| --- | --- |
| `router::push(name)` / `push_arg(name, arg)` | add a screen |
| `router::pop()` / `back()` | drop the top screen |
| `router::replace(name)` / `replace_arg(name, arg)` | swap the top screen |
| `router::reset(name)` | the stack becomes one screen |
| `router::depth()`, `top()`, `arg()`, `is(name)`, `names()` | what is on the stack |
| `router::handle_back() -> bool` | one back press, true when the program consumed it |
| `router::poll_back() -> bool` | whether a new back press arrived since the last call |
| `router::own_back()` | mark the presses already handled, without handling them |
| `router::exit()` | ask the wrapper to finish the activity |
| `router::initial_link() -> string`, `poll_link() -> string` | the deep link, or `""`, see below |

The back press reaches Ruu as a counter, not as an event line: the wrapper appends to
`files/back.txt` (a monotonically increasing count) and Ruu remembers how many it has consumed in
`files/back_handled.txt`. Two readers of one event file would steal each other's events, which is
why the touch path's `chan_evt.txt` cursor is left alone.

`router::exit()` calls the wrapper's `finish` service, so the app closes itself from Ruu instead of
leaving a back press that lands on an empty stack and does nothing. Host: `tests/router_stack.test.js`
and `tests/lifecycle/router_stack.ruu`. Device: the script presses back (pop, `boot` unchanged),
presses back on an empty stack (`exit=1`), and checks that the activity has left the activity record,
not that the process is gone: Android keeps a finished app's process as an empty one. The `finish`
service has the stronger device proof, `tools/device-tests-bridge.sh` calling it through a channel
probe with a positive control, the app in front before the close and gone after.

### Deep links

A project declares the links it answers:

    { "links": ["ruudemo://open"] }
    ruu build android main.ruu --links=ruudemo://open

The build writes an intent filter with `VIEW`, `DEFAULT` and `BROWSABLE` and one `<data>` per link
(`scheme`, and `host` and `pathPrefix` when the link has them). A link that arrives:

* at a cold start is written to `files/link.txt` as `"1 <uri>"` by the activity's `onCreate`, and
  `router::initial_link()` returns it;
* while the program is running reaches `onNewIntent` and is appended to the same file with the next
  sequence number, and `router::poll_link()` returns it. That is why the activity is
  `launchMode="singleTop"`: without it the platform would build a second activity instance, the
  running program would never hear about the link, and `configChanges` would not save it either.
  Those two features meet exactly here, and the device script checks it (warm link, `boot` still 1,
  pid unchanged).

**`http` and `https` links are refused**, and the build says so by name: a browser only hands those
to an app whose domain publishes an `assetlinks.json` naming the app's signing certificate, and an
APK built on a phone cannot set that up, so the filter would look right and never fire.

### The JobScheduler service

Every generated manifest declares

    <service android:name="dev.ruu.app0.RuuJobService"
             android:exported="false"
             android:permission="android.permission.BIND_JOB_SERVICE"/>

unconditionally, whether or not a program schedules work: the class is in every app's dex, and a
declaration that is always present cannot disagree with the dex. `exported="false"` with the
BIND_JOB_SERVICE permission means only the platform can bind it, so a background job survives the
app being closed without opening the service to anything else on the device.

## The manifest decisions both writers make

The APK (`compiler/backend/apk/axml.js`) and the AAB (`compiler/backend/apk/proto.js`) are two
encoders over one table, `compiler/backend/apk/manifest-attrs.js`. Neither writer decides what an app
declares; each only encodes what that file returns. The parity test compares the two manifests by
element, by attribute name **and by the resource id each attribute carries**, because PackageParser
identifies a manifest attribute by that id: an attribute written with a name and no id reads
correctly in a dump and is ignored on the device.

| declaration | value | why |
| --- | --- | --- |
| `android:enableOnBackInvokedCallback` | `false` | From Android 16 (API 36) predictive back is the default and `onBackPressed` is not called at all. The wrapper implements back as `onBackPressed`, so without this a project that raises `targetSdk` to 36 loses the back button with nothing failing anywhere. |
| `android:supportsRtl` | `true` | Always on, not an option. An Arabic app that lays out left to right is wrong out of the box, and a default that has to be switched on is one nobody switches on. |
| `android:extractNativeLibs` | `true` | The installer unpacks `lib/<abi>/*.so`. Without it a library can end up never extracted and `System.loadLibrary` fails at run time with nothing at install time to show for it. |
| `android:debuggable` | `true` for `--type=debug-apk`, `false` otherwise | `adb shell run-as` is how a CI run reads the app's own files; a release build must not carry it. The same resolved value now goes to both writers, so a release bundle is not debuggable while the APK is not. |
| `android:requestLegacyExternalStorage` | `true` only when `WRITE_EXTERNAL_STORAGE` is declared | That permission carries `maxSdkVersion="28"`, so 29 is the one level where the flag means anything. |
| `android:allowBackup` | not written unless asked | Whether an app's state follows the user to a new phone is the app author's call. `--allow-backup` / `--no-allow-backup`, or `"allowBackup": true\|false` in `ruu.json`, states it either way; without it the platform default stands. |
| `android:largeHeap` | not written unless asked | `--large-heap`, or `"largeHeap": true`. |
| `android:windowSoftInputMode` | not written unless asked | `--soft-input=<mode>` takes the platform's numeric value (`0x10` is `adjustResize`), or `"windowSoftInputMode": 16` in `ruu.json`. |

The build adds `android.permission.INTERNET` by itself when the program reaches the network by
name (`net::...`, `android::http_get`/`http_post`), so `--permission=android.permission.INTERNET`
is only needed when the network is enabled without a call the scan can see.

A project can also declare components of its own, which no source scan can infer: `"services"` and
`"receivers"` in `ruu.json`, each a list of objects with `name` (a fully-qualified class name),
`exported`, `permission`, and for a service `foregroundServiceType`; a receiver may carry `actions`,
which become its intent-filter. They are written by the same two encoders and held to the same gate:
a filtered receiver without `exported`, or a foreground service without its permissions, fails the
build. A name the wrapper already declares (the job service, the alarm and boot receivers, the
foreground service) is refused rather than merged, so a project cannot shadow the entry the wrapper
needs.

`<uses-feature android:required="false">` is declared for hardware a permission implies: camera,
microphone and location. Play filters a listing by the hardware an app requires and infers it from
permissions, so an app that uses the camera when there is one disappears from most listings unless it
says the hardware is optional.

`<queries>` carries the packages a project declares **and** one `<intent>` per implicit intent the
program's channels can fire: `IMAGE_CAPTURE` for `camcap`, `GET_CONTENT` for `pick`, `SEND` with
`text/plain` for `share`, `VIEW` with `http` and `https` for `open`. Package visibility filters
implicit resolution too, so a `<package>` list alone still lets `startActivityForResult` throw
`ActivityNotFoundException` on a device that has the app.

### A permission the platform does not define

`--permission=android.permission.CAMERA_` builds, installs and runs, and the app quietly lacks camera
access forever: an unknown name is never granted and never listed in settings. The build now warns and
names it:

    warning: android.permission.CAMERA_ is not a permission the Android platform defines
             (checked API 35); it will never be granted. Check the spelling, or drop it.

It is a warning, not an error: a third-party permission (`com.example.permission.X`) is real and
simply not in the platform list. The list is `compiler/backend/apk/platform-permissions.js`, the 316
constants in platform-35's `android.jar`, and a test keeps it identical to
`tests/fixtures/android-permissions-35.txt`.

## Which harness defects a run has shown, and which this tree only guards

Every row names the file and lines it was read from, in a3e278b, so the next person can check a row
instead of re-deriving it - this table exists to save exactly that work, and a row written from a
description rather than from the code is how it stops being trustworthy. Line numbers move when patches
land, so read them from the base: `git show a3e278b:tools/device-tests-bridge.sh`. The unpatched
baseline for every "shown by the run" cell is run 47780404450, head 8af912c6, on branch
before-main-8af912c6: 153 assertions, 0 failed, 4 skipped, 11 unproven, 10 screenshots. Run 47779692871
is sometimes named as that baseline; it was cancelled and has no evidence, so it proves nothing.
"Site in this tree" says whether the code a row is about exists here at all, because a verdict read from
a branch this tree does not have is not a verdict about this tree.

| defect | read from, in a3e278b | site in this tree | shown by 47780404450 | what would prove the ones it does not show |
| --- | --- | --- | --- | --- |
| a logcat stream that never showed the harness marker | `tools/device-tests-bridge.sh:1156-1161` (the marker loop, and the `say` at 1161) | yes - it was a `say`, and it is UNPROVEN now | No. Its `ruu-side-logcat.txt` opens with `harness-logcat-ready` and its "the logcat window starts at step 01" check passes, so the stream saw the marker and the branch was never entered. | A stream that is not attached, or one filtering a tag the harness never writes. The harness writes its own marker, so a one-line change to that filter takes the branch on purpose; no environment knob reaches it today. |
| a refused `pm grant` | `tools/device-tests-bridge.sh:578-583` (both grants and the two `say` lines) | yes - it was a skip, and it is a red now | No. Both grants succeeded: `POST_NOTIFICATIONS granted=1 RECORD_AUDIO granted=1`. | A `pm grant` refused for a permission the APK does not declare, which needs a build without the declaration. Not stageable on this emulator with the APK the device job builds. |
| a "no line at all" verdict over a line that exists | `tools/device-tests-bridge.sh:1238-1250` (`near`, the paired `record_start` line, and the two verdicts at 1249-1250) | yes, and already in the fixed form: the nearest lines are printed, and `record` reports `record_start`'s own verdict | No. The string appears nowhere in its log. | A call that fails before writing its own line. Stageable: revoke RECORD_AUDIO, run `ONLY="ruu_side"`, and the record line does not exist, so the paired verdict is what gets reported. |
| a gps miss after a fix was sent | `tools/device-tests-bridge.sh:1223-1226` (the `case` on the bridge's own gps answer) | yes, and the discrimination is already here: the bridge's own Java gps answering `ok` to the same fix makes it a red, anything else leaves it unproven | Yes, in the unproven half: `chan 156 gps -> timeout`, with the assertion unproven and the bridge's own timeout offered as the explanation. | The red half has not been shown by any run. It needs a run where `adb emu geo fix` is accepted, the bridge's own Java gps answers `ok` to that same fix, and the runtime's call still fails - then the platform had a fix to give and the runtime did not get it. |
| screenshots that are the same picture | `tools/device-tests-bridge.sh:210` (the byte-identical check in `shot_when`) | yes | Yes, and this is the clearest: 10 screenshots, 4 of them the same bytes (`01-save-dialog`, `03-files-settings`, `06-back-counted`, `10-ptouch` all md5 `95b629a029b27171995d12afbf35ff7e`) in a run reporting 0 failed. | The run that showed it. |
| a dump with zero bytes | `tools/device-tests-bridge.sh:1446-1479` (the `getevent` capture, the kernel line count, and the verdict at 1486) | yes, `ptouch-getevent.txt` | Yes: 0 bytes with a live pid, and the line says so. | The run that showed it. |
| a stage's own foreign evidence window being dismissed | not in a3e278b: `grep -c ensure_focus` over the file is 0 | not in this tree | No claim: the guard is not here. | Nothing can be shown here until the guard lands. |
| the window that holds input focus, read by name from `dumpsys activity activities` | `tools/device-tests-bridge.sh:361-368` (`focused_window`, the first `mCurrentFocus` line of `dumpsys window`) | no. This tree reads the first `mCurrentFocus` line of `dumpsys window`, a document with several sections that can carry the line. | No claim about the by-name read. The 32 "input focus is elsewhere" lines of run 47792304857 remain unexplained, because that run kept no `dumpsys window` capture. | A capture showing a stale `WINDOW MANAGER LAST ANR` section ahead of the live one, or a single live line naming the launcher. Until one exists, the by-name reader is a correctness improvement that is UNPROVEN against its motivating run. |

Three rows say the run showed the defect, and those are the only rows where a run demonstrated what the
code guards. The rest are hardening of branches no run has taken, and they are written here as such
rather than as fixes.

The comparison that does not work: the unpatched run against a patched one differs in the bridge build as
well as in the harness, so a count that moves between them mixes a harness change with a product change.
The camera-close claim rests on the patched harness held constant on both sides - run 47779697399 (no
fix) against run 47780058849 (fix in) - where after-frame closes went from 3 deaths in 3 to 0 in 45 and
the two timings that never ran now run. 0 deaths in 180 closes there, and 0 in 1200 in the larger
five-stage run 47800371376, which by the rule of three bounds the per-close death rate under about
0.25%. That is a count and a bound, not a fix.

## The capabilities added in December: ten in, one out

Ten of the capabilities this section used to leave out are now reachable from Ruu. Each one is
four things: a function in `compiler/stdruu/channel.ruu`, a branch of `handleChan` in the wrapper, a
manifest consequence the build derives from the program's own sources, and a test. A program that
calls none of them declares none of it: a calculator does not ask for the contact list, and a drawing
app does not advertise that it accepts a share.

| capability | Ruu (`channel::`) | wrapper | what the build adds to the manifest | test |
| --- | --- | --- | --- | --- |
| receiving a share | `share_seq`, `share_word`, `share_mime`, `share_uri`, `share_subject`, `share_text` | `takeInbound()` on create and on `onNewIntent` writes `share_in.txt` | an `<intent-filter>` on the activity for `SEND`, `SEND_MULTIPLE` and `PROCESS_TEXT` with `DEFAULT` and `text/plain`, and `launchMode="singleTop"` | `tests/capabilities_host.test.js`, `tests/alarm_wrapper.test.js`, `tests/aab_options.test.js` |
| continuous location | `loc_watch(min_ms, min_dist_m)`, `loc_read()`, `loc_stop()` | `svcLoc` holds one `LocationManager` listener and appends to `loc.txt`; `onPause` stops it | `ACCESS_FINE_LOCATION` and `ACCESS_COARSE_LOCATION` | same three |
| video playback | `video_play(src, looping)`, `video_pause`, `video_resume`, `video_stop`, `video_state` | `svcVideo` drives a `VideoView`; a `file` or `content` source is copied into the app's own files first; `onDestroy` releases it | nothing | `tests/capabilities_host.test.js` |
| text to speech | `speak(text)`, `speak_state()`, `speak_stop()` | `svcTts` over `TextToSpeech`, queue depth reported, engine shut down in `onDestroy` | nothing | `tests/capabilities_host.test.js` |
| contacts | `contacts_find(query, limit)` | `svcContacts` over `ContactsContract` | `READ_CONTACTS` | `tests/capabilities_host.test.js` |
| SMS | `sms_send(number, text)`, `sms_inbox(limit)` | `svcSms`: `SmsManager` with the part count, and `content://sms/inbox` | `SEND_SMS` and `READ_SMS`, plus `android.hardware.telephony` as a `required="false"` feature | `tests/capabilities_host.test.js` |
| call state, and who is calling | `call_watch(id)`, `call_read()`, `call_stop()` | `svcCall` over a `CallStateWatch` that subclasses `PhoneStateListener` (a class, so no proxy can be one) and posts into the bridge's own event buffer | `READ_PHONE_STATE` and `READ_CALL_LOG`, plus `android.hardware.telephony` as a `required="false"` feature | `tests/call_watch_host.test.js`, `tests/call_channel_host.test.js`, `tests/call_manifest.test.js` |
| biometric-gated keys | `biokey_create`, `biokey_state`, `biokey_seal`, `biokey_open` | `svcBiokey`: a `KeyGenParameterSpec` with `setUserAuthenticationRequired(true)`, and the cipher handed to `BiometricPrompt` as a `CryptoObject`, so the key is usable only inside an authenticated session | nothing | `tests/capabilities_host.test.js` |
| app shortcuts | `shortcut_set`, `shortcut_list`, `shortcut_remove`, `shortcut_clear`, `shortcut_taken`, `shortcut_seq` | `svcShortcut` over `ShortcutManager`; a shortcut's action comes back as an inbound intent | `launchMode="singleTop"`, for the same reason a share needs it | `tests/capabilities_host.test.js` |
| home-screen widget | `widget_set`, `widget_state` | `svcWidget` stores the text; `RuuWidgetProvider` (an `AppWidgetProvider`) pushes it into the inflated `RemoteViews` | the receiver `dev.ruu.app0.RuuWidgetProvider` for `APPWIDGET_UPDATE` with `android:resource` meta-data, plus `res/xml`, `res/layout` and an `id` entry | `tests/widget_resources.test.js` (APK: `res/` entries, `resources.arsc` types, manifest meta-data) |

Every permission in that table comes from `CHANNEL_NEEDS` in `compiler/backend/apk/build_android.js`,
keyed by the Ruu function name, and is reached only when the program's own sources name the function
(the scan skips `compiler/stdruu`, so the library declaring the functions does not declare anything
for the app). `share_seq` and `shortcut_set` add no permission: what they add is the filter and the
launch mode, which is why `wrapperNeeds()` returns `shareIn` and `singleTop` beside permissions,
receivers and services, and why both encoders take them from the same place.

A share is read, not remembered as an event: `share_seq` is a counter that only goes up, so a program
that reads at its own pace sees each share once. The body is escaped with `%` (newline, pipe and `%`
itself), and `channel::unesc` undoes it, which is the same escaping the rest of the channel protocol
uses.

### A callback whose type is a class: call state, and who is calling

    channel::call_watch(id) -> Result<string>   start the watch; "watching <state> numbers=<0|1>"
    channel::call_read()    -> Result<Call>     state, number, seq, age_ms
    channel::call_stop()    -> Result<int64>    how many callbacks the watch delivered

**Why this one needed a Java class and not the bridge.** Every listener the bridge attaches is a
`java.lang.reflect.Proxy` (`Bridge.makeProxy`), and a proxy can only stand in for an interface.
`PhoneStateListener` is a class; `CallScreeningService` and `NotificationListenerService` are bound
Services the platform binds by class name. A callback of that shape cannot be reached by reflection
at all, so the wrapper subclasses it: `CallStateWatch extends PhoneStateListener` and overrides the
one callback method platform-35 declares, `onCallStateChanged(int, String)`. Nothing about how a
callback reaches a program changed. The subclass writes one line into the same 4096-event ring buffer
a proxied listener writes to (`Bridge.postEvent`: same cap, same `D <n>` dropped count) and Ruu
drains it on its own loop, so no Ruu code runs on a Java thread and there is no second queue. The
line is `<id> L onCallStateChanged s<state> s<number>`, the shape `androidapi::next_event` already
parses, so the language needed no new event path: `event_method(e)` is `onCallStateChanged` and
`event_args(e)` is `[state, number]`, with the number null when the platform gave none.

**What the two permissions do**, in the platform's own words (`developer.android.com`,
`PhoneStateListener.onCallStateChanged(int, String)`):

| permission | refused | granted |
| --- | --- | --- |
| `READ_PHONE_STATE` | `listen()` throws `SecurityException` for an app targeting API 31+, so nothing arrives at all: `call_watch` answers `error perm_denied` and no event is ever posted | the callback fires on every call-state change: `idle`, `ringing`, `offhook` |
| `READ_CALL_LOG` | the state still arrives and the number does not. The documentation: "If application does not have READ_CALL_LOG permission or carrier privileges (see TelephonyManager.hasCarrierPrivileges), an empty string will be passed as an argument" - which reaches a program as null in an event and `""` in `call_read` | the incoming number arrives with the state, which is what a program needs to decide whether this is the contact it cares about |

So an app with only `READ_PHONE_STATE` knows the phone is ringing and not who is calling. That is why
`call_watch` answers `numbers=0|1` when the watch starts: the program learns which of the two it has
before a call, instead of during one it cannot inspect. Both are runtime grants, asked with
`channel::perm_request("android.permission.READ_CALL_LOG")`; `READ_CALL_LOG` is also a
hard-restricted permission for Play, which is a fact about a listing, not about a build.

The watch is not stopped in `onPause`, unlike the location watch. An incoming call puts the dialer in
front of this app, so a watch that stopped with the foreground would never see the one event it
exists for. A call-state registration is a callback rather than a polling loop, so what it costs
while the app is away is one binder callback per state change.

**What proves it, and what does not.** `tests/call_watch_host.test.js` compiles `CallWatch.java`,
`CallStateWatch.java` and `Bridge.java` - the sources the dex is built from - against a stand-in for
`android.telephony` shaped like platform-35's class, and runs `tests/bridge/CallWatchHarness.java`:
both documented answers produce the documented line, one change is one event (a second start replaces
the listener instead of stacking a second registration), the replies are the exact strings the
channel parses, and a stopped watch posts nothing. `tests/call_channel_host.test.js` runs a real Ruu
program against a stand-in wrapper and pins the request text and the reply parsing, including an
escaped number and the three error words. The manifest side is measured on a real APK: a program that
calls `channel::call_watch` builds an APK whose manifest carries both permissions and
`android.hardware.telephony` as a `required="false"` feature (`tests/call_manifest.test.js` holds the
table row; `aapt2 dump badging` on a build of such a program shows the two `<uses-permission>` lines
and `uses-feature-not-required`).

**Proven on a device: run 47990188492, at 7427f00, on the `x86_64` emulator, 16 passed 0 failed 0
skipped 0 unproven, with the emulator console simulating the call (`adb emu gsm call <number>`).** The
assertions the run made, in its own words:

- `onCallStateChanged fired: event id=7 kind=listener text=onCallStateChanged sidle n`
- `states that arrived: sringing soffhook sidle`
- `number granted='15551234567' refused=''`
- the refusal pair: with `READ_CALL_LOG` refused the listener still fired and was given an empty
  string - `seq=2 state=ringing number= age_ms=103` - and the watch answered `numbers=0` rather than
  failing to start

So the two permissions do what the table above says on a real platform, and the number really does
arrive only with `READ_CALL_LOG`. The standing caveat is the ABI: that run was `x86_64`, not an
ARM64 device, so the same program has not been through an arm64-v8a install.

The manifest row for this capability is derived from the program's own `channel::call_watch` call -
no project declares these permissions by hand - which is why a build that calls it carries both
`<uses-permission>` lines and `android.hardware.telephony` as a `required="false"` feature.

### A callback the platform binds: call screening

    channel::call_screen(policy) -> Result<string>   "screening default=<w> blocked=<n>"

`CallScreeningService` is the second callback in Ruu whose type is a class, and the first the platform
reaches by binding a Service it names by class name rather than by calling a listener it was handed.
The system finds it through the `android.telecom.CallScreeningService` action, binds it from the
telecom process, and calls `onScreenCall(Call.Details)` on a binder thread. The user also has to pick
the app as the call screening app in Settings; that is a device grant, not a build fact.

**The shape a program works with.** `onScreenCall` must call `respondToCall` before it returns, so the
decision cannot be a round trip to a program whose loop runs on the UI thread. A program sets a policy
before any call, and the service applies it on the binder thread: `"allow"` or `"block"`, then numbers
to block whatever the default says. Every screened call arrives afterwards as one event in the same
ring buffer the call watch uses - `<id> L onScreenCall s<number|n> s<allow|block>` - so a program that
already drains `androidapi::next_event` reads it with no change, and a call the platform gave no number
for is `n` rather than an empty token. The reply says what the service will do, so a program learns the
wrapper took its policy instead of watching a call go the wrong way; a refused policy
(`error bad_policy`, `error bad_number`) leaves the previous one in force, because a mistyped line must
not quietly widen what gets through. A number is compared after the punctuation a person types is
removed, and a token that is not a number is refused rather than repaired: `+1555010a` is an error, not
`+1555010`.

**What ruu.json and the writer do.** The wrapper's screening service is not something a project
declares - it is declared by the build when a program uses `channel::call_screen`, from the same
`CHANNEL_NEEDS` row that carries every other capability's manifest needs. A project's own `"services"`
in ruu.json still works and takes the same fields: `name`, `exported`, `permission`,
`foregroundServiceType`, and `actions`. Three things have to be in the manifest or the feature is
silent, and the writer now emits all three for a service: the `<service>` element, the
`android:permission="android.permission.BIND_SCREENING_SERVICE"` that only the system holds, and an
`<intent-filter>` with the `android.telecom.CallScreeningService` action. It is `exported="true"`
unlike every other service the wrapper declares, because the system binds it from another app and a
non-exported component cannot be bound from outside its own app at all; the permission is what keeps
that safe. Before this was read back from a built APK, the writer emitted no intent-filter for any
service and this one was exported=false - two defects that look like nothing in the source and would
have shipped a service the platform could never bind.

**What proves it, and what does not.** `tests/call_screen.test.js` runs 30 cases on a plain JVM
against `CallScreen.java` (no `android.*` import): the policy and its refusals, the decision a call
gets, the event line, the bind's Intent check, and the lifecycle numbers where a second bind replaces
rather than stacks. `tests/call_screen_manifest.test.js` builds a real APK from a program that calls
`channel::call_screen` and asserts the three manifest facts out of `aapt2 dump xmltree`. The wrapper's
dex builds with `RuuCallScreen` in it, which is that subclass against the real platform-35
`android.jar` rather than a stand-in. **Not proven: that a phone binds this service and screens a
call.** That needs the app chosen as the screening app on a device and a call put through it.

### What is not there: push

**Push (FCM) is not there, and cannot be in this build.** A `FirebaseMessagingService` needs the
`firebase-messaging` AAR on the classpath, and a `google-services.json` turned into string resources
by the gradle plugin at build time. The wrapper's dex is ECJ over `android.jar` alone
(`tools/build-wrapper.sh`), and this build has no dependency resolution at all: no gradle, no maven,
no AAR ingestion anywhere under `compiler/backend/apk`. The APK also writes a resource table with
exactly one entry, the launcher icon (`build_android.js` writes
`res/mipmap-xxxhdpi/ic_launcher.png` and nothing else into `res/`), so a library that brings its own
resources cannot be packaged either. `channel::notify` is therefore the whole notification story: a
local notification the program posts itself, with no server-side delivery. An app that needs push has
to be built by gradle with the Firebase plugin; that is not this build, and no function here pretends
otherwise.

### Home-screen widgets: built, not yet verified on a device

**Home-screen widgets are there for an APK. They are built but not yet verified on a device.** A widget is four pieces:
`res/xml` holding the `AppWidgetProviderInfo`, `res/layout` holding the `RemoteViews` tree the launcher
inflates, an `id` entry for the view the program updates, and a `<receiver>` for `APPWIDGET_UPDATE`
whose `android:resource` meta-data points at the first. The resource table used to hold exactly one
entry (the launcher icon), so none of that could be expressed; it now carries several types, and
`compiler/backend/apk/resources.js` writes them.

What a program gets:

    channel::widget_set(text) -> Result<int64>   store the text and ask the launcher to redraw now;
                                                 the reply is how many copies are on the home screen
    channel::widget_state()   -> Result<int64>   how many copies the launcher has bound, 0 if none

The widget shows text, because that is what a `RemoteViews` widget can do: the launcher inflates the
layout in its own process, so no Ruu code runs there. A program writes the text it wants shown and the
wrapper pushes it; with no widget placed, `widget_set` answers `ok 0` and stores the text anyway,
which is not an error, and a launcher that refuses an update is one widget that does not change
rather than an exception in the program. The update period is 30 minutes, which is the platform's
floor: anything smaller is silently rounded up, so the writer refuses to write a number that lies.
`widget_set` refuses text with a newline in it, because the channel is line-based and a truncated
sentence in a widget is worse than a refused call.

A bundle carries the widget too. `base/resources.pb` gets the three entries with `FileReference`
type 2 (compiled XML) for the two documents and an empty `Id` message for the view id, and the
manifest proto carries the receiver's meta-data with `android:resource`. That is checked the way a
bundle should be checked: `bundletool build-apks --mode=universal` on a bundle this build produced,
then the APK bundletool emitted is parsed back - the receiver, the meta-data with attribute id
`0x01010025` pointing at `0x7f010000`, both `res/` documents, the asset file, and ids that agree with
it. `bundletool validate` also accepts the bundle.

One limit is stated rather than implied: **nothing here proves a launcher shows the widget.** That
needs a phone. `tools/widget-device.sh` builds the demo and prints the five steps (install, place,
update, screenshot twice); the accumulated device build carries it, and the screenshots are the proof.

### What proves it

`tests/capabilities_host.test.js` compiles the wrapper's own helper classes with ECJ and runs
`tests/bridge/CapabilitiesHarness.java` on a JVM: the share protocol round-trips, a location fix
parses and a zero fix does not, a video source's scheme decides between `url`, `content`, `file` and
`unsupported`, an empty or oversized speech request is refused, a contact row survives a pipe and a
newline, an SMS part count is right at 160, 306 and 307 characters, a sealed blob is versioned and a
truncated one is refused, and a shortcut id with a space is refused. The manifest half is asserted
where the other manifest decisions are: `tests/alarm_wrapper.test.js` for the filter, the
`android:mimeType` resource id and the launch mode in the APK, and `tests/aab_options.test.js` for
the bundle carrying the same attributes, value for value, as the APK.

What is not proven here is behaviour on a device: this machine has no `adb`, no emulator image and no
attached phone, so the eight are proven at the level the rest of these suites use (the wrapper's own
Java, the encoded manifest, the packaged dex) and not by a handset exercising the sensor, the
speaker or the keystore. The device script is `tools/device-tests-bridge.sh`, and the check for a
capability on a real phone is the one it already runs for the channels that were there before.

## A project's own files: `assets/`

A file a program needs at run time - a model, a dictionary, a font - lives in `assets/` beside the
entry program. `ruu build android` walks that directory and writes every file into the APK's
`assets/`, keeping the tree, so `assets/fonts/face.bin` is the name the file is packaged under. The
release bundle carries the same files under `base/assets/`, which is where bundletool copies them
into every APK it builds from it. A project with no `assets/` directory, or one with nothing in it,
packages nothing and builds: neither case changes a byte of the output.

The entries are STORED, not deflated, and that is load-bearing. `compiler/backend/apk/zip.js` writes
method 0 in both the local header and the central directory, which is what makes a seek inside a
packaged file possible at all; a deflated entry's payload has no fixed offset. The cost of not
compressing is exactly the size of the files: a probe APK is 1,386,124 bytes without assets and
20,457,162 with a 19,072,344-byte model, and the agents example's APK goes from 2,085,592 to
21,157,936 bytes.

Proven by `tests/android_apk_assets.test.js`: a real APK is built, its central directory is read
back, the entries are asserted present and STORED, and one is extracted and read through the
stand-in bridge `tests/android_asset.test.js` provides, so the bytes asserted are the bytes that were
in the package. A project file whose name collides with a build-time marker is refused with the
colliding name in the message rather than packaged twice.

**STATED LIMITATION, and it is the read half: this tree packages the files and nothing in the
wrapper can open them yet.** The wrapper's dispatch list is "loc video tts contacts sms biokey
shortcut widget app_icon app_icon_rgba apps_list app_apk call" and has no `asset` service, so a
program that ships a model in `assets/` cannot read it on a phone today - `asset::read` answers
`asset::no_wrapper` there. The service that closes this (a seek over `getAssets().open`, a 64 MiB cap
on one reply, a refusal of ".." and a leading "/", plus a device script that names
`channel::unknown_service` as its own failure) is written and measured on the branch
`feat/android-assets` and is not on main; it lands as its own row. Until it does, the honest
statement is: the file is in the APK, and the APK cannot read it.
