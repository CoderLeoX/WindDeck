# Bounded Find across current log pages

The current text log preview already keeps a 64 KiB window anchored to the
writer's current text slice and byte length. Direct page jump seeks in that
snapshot. It does not load the entire log, chase growth or inspect a pathname
supplied by the user.

In **Find in snapshot**, **Scan earlier** and **Scan later** explicitly examine
up to 16 adjacent pages in the chosen direction. Each read remains at most
64 KiB (including the 512-byte overlap); even a no-match scan reads at most
1,048,576 bytes. Only the matching page, or the last examined page, becomes
visible. Local Find then offers its usual exact Unicode selection and copy.
You may continue scanning with another click. A slice-edge result means no
match in the pages just examined, not that all historical files were searched.
Overlapping adjacent pages can repeat a match.

The current valid path, size anchor, generation and file identity checks are
shared with ordinary page navigation. A single outstanding-operation lock
covers the whole scan, including between awaits. The initial explicit Refresh
may flush admitted bytes; page scans do not flush or alter writer state.
Closing/replacing the preview or rotating the file invalidates the operation;
a stale result cannot select, copy or update a different pane. Older closed
slices remain available through the existing Open log directory workflow.
No hidden full-file traversal, automatic serial transmission, or changes to
log bytes, timestamp formatting, daily/size rotation or RAW writers are made.

Isolated Linux validation (2027-01-02, 4 GiB + 19 bytes sparse fixture,
12 samples per run, three runs): direct old-page seek P95 0.290–0.597 ms;
complete absent-literal 16-page/1 MiB scan P95 8.355–10.413 ms. The physical sparse fixture remains under
1 MiB allocated. Real 1,366,116-byte (about 1.30 MiB) writer-owned Unicode boundary fixture verifies
unchanged SHA-256 of both RAW and text, exact full 128-unit literal, edge/no-hit
progress, and exactly one initial flush. Source tests cover close/reopen,
active midnight rotation, stale anchor, file replacement and same-size edit.

The actual Angular/Pug/xterm browser fixture exercises two explicit scans,
retains the old page and jump operations, checks exact Unicode selection,
held keyboard focus crossing and zero unintended TX. Browser proof is isolated;
Windows packaged and physical device acceptance remain separate.
