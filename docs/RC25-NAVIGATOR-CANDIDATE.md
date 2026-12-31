# RC25 session address navigation candidate

The Windows workbench adds a **Browse sessions** button beside the existing session
address and Locate control. The scope choices follow the publicly documented
[WindTerm AddressBar button menu](https://kingtoolbox.github.io/2020/06/20/addressbar-button-menu/):
current folder, sibling folder level, same protocol, and all SSH/serial sessions.
This is an independent interaction design; no WindTerm code, binary or assets are used.

- Focus rows identify exact already-open pane objects; duplicate display titles
  have ordinals. Locate rows identify exact saved profiles, without connecting.
  Locate is disabled when the normal session tree is hidden or filtered.
- Labels show the protocol, folder, and only the existing safe host/COM endpoint
  helper. No authentication fields, shell commands, or profile settings are shown.
- The modal presents a snapshot. Before applying any choice it rechecks the
  source pane, selected live/saved object, profile ID, endpoint, folder ancestry
  and scope. Replaced/deleted/ambiguous profiles cannot substitute. No write,
  reconnect, session creation, or modification of folder-collapse preferences.
- At most 200 matching rows are rendered. Further entries remain searchable.
- Native buttons and keyboard release handlers preserve form focus, including
  overlapping Escape/Enter/Space, lost focus, forced teardown, and deferred
  terminal focus. All trusted physically held editing keys are tracked by code, including printable input; only held key identities (no component references) survive destruction until trusted release or a fresh same-code stroke.

Independent source and Chromium Angular/NgbModal/xterm regression covers scoped
counts, mixed protocol, same-name targets, exact focus and Locate, stale rows,
hidden/filtered sidebar, 200-row cap/refinement, held launcher/modal keys,
outside xterm focus and forced modal closure. No unintended TX, no save or
connection creation; deliberate terminal input is observed exactly once.
Windows same-package native acceptance is required before release.

WindTerm's full named tab-group split/merge and live move-between-groups behavior
remains separate. Current Tabby pane attach callbacks are root-lifetime rather
than detach-lifetime; moving live panes across roots requires a dedicated
ownership/rollback fix, not a broad combine-all-tabs shortcut.
