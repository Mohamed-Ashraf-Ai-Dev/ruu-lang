# label-probe

A throwaway app for the device half of the label table and for the wrapper's cold start. Fake
text only, so every number and every screenshot it produces can be published.

It draws 100 label rows through the same kit + kitfont path a real app uses, one row in ten in
Arabic, then measures the same drawing sequence at 100 and 1000 rows so a frame cost can be read
per row. Every line it prints starts with `LABEL`.

    host:   ruu run examples/label-probe/main.ruu
    device: ruu build android examples/label-probe/main.ruu --type=debug-apk --out=out
            tools/device-label-table.sh          (see its header for the env it wants)

Lines: `LABEL cold` (app's own timings for the first frame), one `LABEL row` per row, `LABEL done`,
`LABEL scale` twice (100 and 1000 rows), `LABEL apps_list`.

## Two traps this probe paid a run to find

1. **`kit::leaf` defaults `fg` to `0xFFFFFF`.** The light theme's background is `0xFAFAFA`, so a
   leaf that is not given a text colour draws white on near-white and the first frame is a blank
   page. Run 48005012777 photographed exactly that. Set `lb.fg = th.fg` on every leaf you expect
   to read, or give the row a background.
2. **A row is a container; its text is in its child leaf.** Printing `row.text` prints an empty
   string for every row, which reads like "the labels have no text" when nothing is wrong with the
   text at all. Read `row.children[0].text`, and print the leaf rect beside the row rect if you
   want to see a label spill its row as a number.

Related: the app bar is laid out as its own root and drawn over the content, so a content root
that starts at `y=0` puts its first rows under the bar. The probe adds a spacer of `tk.appbar_h`.

## Why it is worth a run

On 8 Dec 2026 this probe produced the first device evidence that the mask-face fix works: in one
frame, an Arabic row right-aligned and a Latin row left-aligned, no Latin letter inside an Arabic
row, and the leaf rect printed inside the row rect so "the label fits its row" is a number rather
than an opinion (leaf 1056x19 at ly=y+4 inside a 27 px row). That is the whole point: a shared
glyph id drawn from two faces in one process is the mask-cache case, and this app shows it on a
device with fake text, so the screenshot and the numbers can be published.

## One number not to compare across runs

frame_ms moved 45% between two runs of identical code on the same emulator: 3223 ms at 34901ee1 and
4678 ms at 4c736644, both 100 rows. A frame time from this emulator means nothing against another
run's; a ratio inside one run means something. That is why the sweep prints 100 rows and 1000 rows
from one build in one run, and why the driver waits for `LABEL scale rows=1000` (bounded) before it
reads the log and fails the run if fewer than two scale lines arrive. A frame that never reported
must never read like a frame that had.
