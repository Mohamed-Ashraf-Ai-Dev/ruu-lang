# What the six CI lanes actually cost, measured

Source: run 52153966868, the post-merge certification of #655 at head
82ed98676ab38339d702b497f8c788a750d8ac4c, 27 Dec 2026. Times are the job's own
`started_at` -> `completed_at` from the Actions API, UTC.

| job | started | completed | duration | limit | headroom |
|---|---|---|---|---|---|
| test lane 1 of 6 (node 22) | 18:50:30 | 19:31:21 | 40m51s | 180m | 139m |
| test lane 0 of 6 (node 22) | 18:42:22 | 19:17:54 | 35m32s | 180m | 144m |
| test lane 2 of 6 (node 22) | 18:52:40 | 19:27:19 | 34m39s | 180m | 145m |
| test lane 3 of 6 (node 22) | 18:40:34 | 19:15:13 | 34m39s | 180m | 145m |
| test lane 5 of 6 (node 22) | 18:40:34 | 19:14:31 | 33m57s | 180m | 146m |
| test lane 4 of 6 (node 22) | 18:53:15 | 19:17:04 | 23m49s | 180m | 156m |

Whole run: 18:40:26 -> 19:31:37 = 51m11s. The limit column is the lane timeout, 180 minutes, `ci.yml` line 442 - a hang guard, not a budget - and it is the only limit any of these numbers is measured against. 33 jobs, 25 success, 8 skipped, 0 failed.

## What this settles

- The lane timeout is 180 minutes (`ci.yml` line 442). The slowest lane measured is
  lane 1 at 40m51s, 23 per cent of its limit. No lane on this run came near the limit.
- Lane 0 is not the slowest lane. Lane 1 is, by 5m19s.
- A lane that "timed out" at 70 minutes did not hit a time limit. A job whose steps
  carry no conclusion, that ends inside its own timeout with its log later unavailable,
  is a runner shutdown (exit 143), not a verdict about the change.

## The gaps in the numbers

- Six lanes from one run is one sample. Lane durations move with queue wait: the
  `started_at` above is when the runner picked the job up, not when the run was created,
  so the run's wall clock includes queue time that no lane owns.
- Nothing here measures a lane under a different test mix. The four-minute spread
  between lane 4 and lane 1 is the shape of the split, not a per-test cost.
