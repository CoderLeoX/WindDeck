# Search and colored mark result bounds

Ordinary text search finds a literal; **Regular expression** enables raw JavaScript
regex syntax. **Mark** treats a pipe-separated list of up to 16 terms as literals
(escape a literal pipe or backslash). Entering Mark does not change the ordinary
regex preference; the regex button is visibly disabled, and the original
ordinary query and regex preference return on leaving Mark.

A malformed ordinary regex is rejected before the xterm SearchAddon, clears the
previous search decorations/result (and prior search selection if present),
and displays **Invalid regex**. It remains editable and valid input resumes
normal search. This is syntax validation, not a runtime bound on the complexity
of a user-authored regex.

For all three search modes, the xterm SearchAddon tracks and highlights at most
1,000 matching results. At the limit the result count reads **1000+** with a
tooltip explaining it is a lower bound, not the exact total. Navigation may
still reach a selection outside the tracked set; its index is **–**, never an
invented index of 1. The cap is a property of the upstream SearchAddon 0.16
default, not a new scrollback retention limit.

Pinned colored marks use their existing bounded viewport/recent-history scan:
up to 2,048 recent rows (plus the visible neighborhood), 250,000 cells and
512 color spans, with oldest rows marked on demand while scrolling. Displayed
counts refer to painted literal matches in this bounded scan (partial counts
if not all rows/cells/spans can be considered), not a global count. Existing
longest matching literal precedence and overlapping-span semantics are not
changed. No global terminal overlays or unbounded scans were added.

Validation: source entry-point suite retains its prior cases and adds capped
count and invalid-regex checks. Actual production Angular/Pug SearchPanel with
xterm SearchAddon and PinnedMarks runs a >1,100 matching/10,000-row scenario
through literal, regex and Mark controls, navigation outside the cap, malformed
regex recovery, pane switch, resize, painted partial counts, and original
per-pattern color/keyboard/renderer tests. This is isolated Chromium evidence;
exact Windows package/native acceptance is separate.
