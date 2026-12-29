# Session-tree pane links (isolated RC7 candidate)

Base: WindDeck RC7 source `7d5535406d1ac3bd76b3450c807d6eb60767f74e`.

## Workflow gap and change

RC7 has a dedicated Session/View/Tools menubar, protocol-specific Quick Connect
and connection toolbar, saved profile tree, separate Open sessions list,
focused-session read-only status, and QuickBar groups. The saved session tree
does not visibly tell the user which saved profiles already have panes or which
profile owns the focused pane. Returning to a saved connection means mentally
correlating the separate list, and reopening an already open profile may
instead start another connection. This is particularly inconvenient when a
remote terminal has changed its title or two saved devices use the same name.

This candidate adds a Windows-only open-pane count and current marker next to
the saved profile, with a separate keyboard-accessible native button. One
activation returns to its existing pane; repeated activation cycles multiple
existing panes for that exact profile. The label says "open pane", not
"connected": an existing disconnected/reconnecting terminal can be selected
without invoking reconnect. Single-click on a saved name, double-click/Enter
new session, explicit Play action, tree arrow traversal, and the separate
Open sessions list are unchanged. Shortcut activation never launches, closes,
reconnects, or sends input.

The identity is the exact nonempty pair of saved profile type and ID; builtin
and template rows are excluded, unnamed ID-less quick connections stay in
Open sessions, and display title, endpoint, credentials and auth settings are
not used. A stale badge will only choose pane objects that still exist and
were shown by that badge. It cannot select a newly substituted pane (even the
same profile), select an unrelated same-named profile, or launch another
serial/SSH instance. A moved split pane is re-resolved through the existing
focus path. The index is built once per tree render, not by traversing the
workspace for every saved row.

Public behavioral inspiration: [WindTerm – Manage Sessions](https://kingtoolbox.github.io/2023/11/15/manage-sessions/).
No closed source, UI assets, icons, or branding are copied. This is original
WindDeck/Tabby source under the existing MIT license/NOTICE.

## Validation

Run with the repository's development dependencies and Node 24:
```sh
node --test tabby-core/test/profileTreeProfileLinks.test.mjs \
  tabby-core/test/profileTreeOpenSessions.test.mjs \
  tabby-core/test/profileTreeOpenSessions.template.test.mjs
```

The optional real-browser fixture requires development dependencies plus
test-local esbuild and an installed Chromium:
```sh
CHROMIUM_EXECUTABLE=/path/to/chromium \
  SCREENSHOT_PATH=/tmp/profile-links.png \
  node tabby-core/test/profileTreeProfileLinks.browser.mjs
```
The fixture compiles the actual Pug and SCSS and mounts them with Angular 15.
It extracts the actual source handlers/adapter and supplies synthetic tab and
profile objects. Trusted CDP mouse/keyboard events verify exact matching,
multiple-pane cycling, keyboard navigation, existing launch gestures, pane
closure, and no launch on focus. Screenshots show this source-template
fixture, not an actual packaged WindDeck installation; the fixture uses
minimal local styles and no company data, endpoint, port, or native transport.

The production candidate is not a Windows build or full WindTerm visual
parity claim. Still required: Windows packaged GUI verification, DPI/resize
checks in the full workbench, real SSH/serial acceptance, richer direct
session management actions (move/duplicate, explicit labels), further compact
toolbar/status density, and visual parity refinement. Do not merge/release
solely on this source fixture's success.
