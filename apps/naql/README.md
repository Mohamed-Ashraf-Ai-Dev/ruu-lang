# naql — نقل

Send a file from this phone to another device on the same network, and receive one. A Ruu Android
app: `ruu build android apps/naql/main.ruu`.

- `main.ruu` — the app: frame loop, touches, the system keyboard, the transfer state machine.
- `ui.ruu` — every pixel, drawn from the state. RTL by construction, one palette, one type scale,
  one spacing scale (in `state.ruu`).
- `proto.ruu` — NAQL/1: a header line, the bytes, and the receiver's digest of what it wrote.
- `fonts.ruu`, `amiri_data.ruu`, `plex_data.ruu` — the app's two faces (Amiri for Arabic, IBM Plex
  Sans for Latin and digits), shipped with the app so the screen measured on a desk and the screen
  the phone draws are the same glyphs.
- `naql_host.ruu` — the same protocol with no screen, for moving a file between two processes.
- `shots.ruu` — the app's screens drawn at 1080x2400 on a desk, for looking at them first.
- `host_bridge_stub.c` — the host has no Android wrapper; linked into host builds only.

Proved so far, with the numbers, in the commit that added this directory.
