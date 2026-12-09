# Camera-loop device artifacts

Files from the device runs, stored verbatim and gzipped, so the host tests replay a round the device
actually produced instead of a stub written to agree with the instrument.

- `round-14-logcat.txt.gz` - run 48028821324, job 147348263734, evidence artifact 16154254481,
  `camera-loop/round-14-logcat.txt`. The round that lost iteration 33's close line and the HAL's
  disconnect line for it: 60 opens, 59 closes, 59 "disconnected client" lines, and the program's own
  done line saying 60 of 60. Run at integration head ae6dbdb7, before the dump capture existed.
- `round-1-logcat.txt.gz` - run 48036396873, evidence artifact 16158646212,
  `camera-loop/round-1-logcat.txt`. A clean round of the same build: 60 opens, 60 closes, done line
  60 of 60, app PID 11511.
- `round-1-camera-service.txt.gz` - run 48036396873, evidence artifact 16158646212,
  `camera-loop/round-1-camera-service.txt`, the `dumpsys media.camera` of that clean round: an empty
  list (`[]`), a full 150-entry event-log ring, and the cached "Dumpsys from previous open session"
  section below it that carried the phantom client in the first device run.
- `round-1-camera-service-transient.txt.gz` - derived from the file above, because no device has
  produced this shape on purpose: its ring marker is removed and one extra CONNECT and DISCONNECT
  pair for the app's PID is added, so the round's count comparison runs (51 against 51) instead of
  being skipped for a full ring. It is the "an extra session was opened and released again" case,
  which must PASS: a client released before the dump has released the camera.

No dump exists for round 14 of 48028821324, so the blind-case test rewrites the dump's PID to the
round-14 PID to pair the two files as one round. Nothing else in any file here is edited.
