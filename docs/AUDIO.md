# audio: what `sound` does today, against what a game needs

`import sound;` (compiler/stdruu/sound.ruu) plays sound files through Android's MediaPlayer, in
Ruu over the wrapper's `sfx` channel service. The module header documents the API and its rules;
this page is the honest inventory: what works, what is missing, and which of it has actually run
on a phone.

## The surface

| call | what it does |
| --- | --- |
| `sound::load(path) -> Result<Sound>` | one player per Sound, decoded by the platform; carries `duration_ms` |
| `sound::play / pause / stop` | resume, keep the position, pause and rewind to 0 |
| `sound::retrigger()` | restart from 0 in one wrapper call: the seek and the start happen in the same request, so a sound that fires again while it is still playing does not pay two poll cycles for it |
| `sound::seek_ms(ms)`, `sound::position_ms()` | the playback head, both ways |
| `sound::is_playing()` | the platform's playing flag |
| `sound::set_volume(0.0..1.0)`, `sound::set_looping(bool)` | per sound |
| `sound::free()` | releases the player |
| `sound::play_once(path, volume)` | a transient player per call, released when the sound ends |

Wrapper side (`MainActivity.java`, `handleSfx`): one `MediaPlayer` per handle, a `HashMap` of them,
each request answered on its own thread, `play_once` builds a player, plays, and releases on
completion. Android mixes players in the platform mixer, so overlap is not something the wrapper
arranges: it falls out of having more than one player.

## What a game needs, and where it stands

| a game needs | state |
| --- | --- |
| more than one sound at once | yes by construction: one player per Sound, and a transient player per `play_once`. Not yet exercised with two sounds at once on a device. |
| looping | `set_looping` -> `MediaPlayer.setLooping`. Called on the device run; whether a loop wrapped is not visible in the one frame we have. |
| volume | per sound, 0.0..1.0 in 1/1000 steps. Set to 0.5 at load on the device run; the audible level is not something a screenshot can evidence. |
| stop | `pause` + `seekTo(0)`, exercised on the device run (the bench toggles play/stop every 4 s). |
| latency | unknown on a device. A call costs one channel round trip (3-6 ms on host after the poll fix) plus the MediaPlayer operation; `load` and `play_once` decode synchronously inside that call. |
| a second sound starting while the first plays | same as overlap: separate players. Unproven on a device. |
| a fire-and-forget trigger | **missing.** The Ruu side waits for the wrapper's reply, so a trigger stalls the calling frame for a round trip plus, for `play_once`, a full decode. |
| rapid retrigger (10 shots a second) | **half there.** `sound::retrigger` restarts a loaded sound in one call, so the pool shape is now `load` once per voice and `retrigger` per hit: no allocation and no decode. What is still missing is a trigger that does not wait for the reply (below), and the pool itself: nothing in the API hands out a voice from a set yet, so a program keeps its own array of Sounds. |
| pitch / rate, panning, fades, ducking music under effects | **missing.** MediaPlayer has `setPlaybackParams`; nothing exposes it. |
| gapless looping (music) | **not guaranteed.** `setLooping` has an audible gap on many devices; gapless needs a different mechanism. |
| audio focus (an incoming call, another app) | **missing.** No `AudioManager` focus request, so the app plays over whatever else is playing and does not duck or pause for a call. |
| knowing a sound ended | **missing** as an event. Poll `position_ms` / `is_playing`; a finished non-looping sound reports its duration and `is_playing` false. |
| a master / mixer volume | **missing.** Volume is per sound only. |
| assets | the program writes the bytes into its files dir with `fs::write_bytes` and passes the path; there is no packaged asset stream. Fine for a few sounds, and it is a decode per load. |

## What has actually run where

- **On the device** (realme 14 5G, Android 16, the v0.2.0 build, the user's screenshot at
  2026-12-05 23:43): the program wrote a 1.5 s 8 kHz WAV into its files dir, the wrapper decoded
  it, playback started, and `position_ms` reported 1374 ms, which the app's own HUD drew as
  "SND PLAY 1374MS". That one line proves the whole path on the phone: fs write, wrapper decode,
  MediaPlayer, channel reply, HUD. Volume 0.5 and looping were set on that player before it played.
- **On the host**: the argument checks and the error mapping, against a stand-in responder. The
  wrapper does not run on the host at all, so nothing about MediaPlayer is host-measured.
- **On the host, against the stand-in**: `retrigger` restarts a sound that is 120 ms in back to
  under 60 ms and leaves it playing (tests/android_sound.test.js), and the check fails when the
  stand-in ignores the command, so it is not a green over nothing.
- **Compiled only**: everything else in the table above, including `retrigger`'s real wrapper
  branch: `seekTo(0)` + `start()` on a decoded MediaPlayer has never run on a phone.

## The two changes that would make it a game's audio

1. **A trigger that does not block the frame.** `sound::trigger(path, volume)` writes the request
   and returns without waiting for the reply (`channel::send`). The pooled half of this is done:
   `load` once per voice, then `sound::retrigger` per hit, which is one call and no allocation.
   What is left is the wait: a call still costs a round trip on the frame that fires it. This is
   the difference between a shot that fires on the frame it happened and one that costs that frame
   a round trip.
2. **SoundPool for short effects.** MediaPlayer's start latency is tens of milliseconds and it is
   the wrong API for a sub-second effect; SoundPool is built for exactly that. Keep MediaPlayer for
   music, where its latency does not matter and its streaming does.

## The number that decides how much of this matters

Time from a tap to audible, on the device, for `play_once` against a pooled player. Until that is
measured, "audio latency is a problem" and "audio latency is fine" are both guesses.
