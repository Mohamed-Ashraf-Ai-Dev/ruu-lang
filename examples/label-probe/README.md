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
