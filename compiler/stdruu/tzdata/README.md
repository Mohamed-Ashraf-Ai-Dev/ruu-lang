# The tzdata this repository's clock is generated from

These five files are the input `tools/tzgen.py` reads to write `compiler/stdruu/tz_table.ruu`. They are
in the repository so that the guard in `tests/tz_zone_time.test.js` checks the repository rather than
the machine it runs on. Reading the host's `/usr/share/zoneinfo` made that test a guard on the runner
image: it went red once because the image's tzdata had moved ahead of the committed table, and it would
have gone red again for the same non-reason. A gate that cries wolf is worse than no gate.

## What is here

| file | zone |
| --- | --- |
| `UTC` | UTC |
| `Africa/Cairo` | Africa/Cairo |
| `Europe/London` | Europe/London |
| `America/New_York` | America/New_York |
| `Asia/Kolkata` | Asia/Kolkata |

Each file is the TZif v2 file `zic` produced from the IANA release's source for that zone. `VERSION`
holds the release they came from, and `tz::tzdata_version()` prints it, so a build can say which rules
it is using.

## Where they came from

- Release: **2026f**, released 2026-10-27, confirmed current on <https://www.iana.org/time-zones>.
- Source: <https://data.iana.org/time-zones/tzdata-latest.tar.gz>, sha256
  `01b4a91cec5167ed48c11e8ab78f2048cead78ce94b0cafcad0ae8c5a3044d3d`, whose `version` file reads `2026f`.
- Compiled with the release's own source: `zic -d out africa antarctica asia australasia europe
  northamerica southamerica etcetera backward factory`, then the five files copied here.

The five zones were chosen for the reasons in `docs/STDLIB.md`: Cairo moves its clocks at local
midnight, so a whole hour of local times does not exist on the spring date; Kolkata is at +05:30, which
no hours-based arithmetic gets right; London and New York cover both directions of a DST change; UTC is
the reference.

## Updating

1. Download the release tarball from <https://data.iana.org/time-zones/> and check its sha256.
2. Confirm on <https://www.iana.org/time-zones> that it is the current release. A runner's zoneinfo is
   evidence about the runner, not about the world.
3. Compile it with its own `zic` into a temporary directory, as above.
4. Copy the five files over these, write the new release in `VERSION`, and record the tarball's sha256
   above.
5. `python3 tools/tzgen.py > compiler/stdruu/tz_table.ruu`, then run
   `node --test tests/tz_zone_time.test.js`. A pinned instant that moved is the whole point of doing
   this: it is a zone whose rules changed, and the test is where that becomes visible.
