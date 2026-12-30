# Find open sessions

A Windows user with many terminal tabs or split panes can use **Session → Find open sessions**, or the magnifier beside **Open sessions** in the session tree. The menu remains available in Focus layout and a narrow window even when the tree is hidden.

The finder searches current terminal leaf titles, profile names, protocol and validated SSH/COM addresses. It neither imports stored profiles nor starts, reconnects or sends input to a session. Same-title leaves are listed separately with original duplicate ordinals. Type a nonempty unique match and release Enter to switch to that exact leaf; when there are multiple matches, click a specific row (or focus a row and activate it with Enter/Space). Escape first clears the search, then closes the dialog. A closed leaf is never replaced by a same-title candidate.

The original saved-session search, session address Locate action, connection toolbar and Focus layout preferences are unchanged. While the finder is open, existing global terminal hotkeys are temporarily suspended; once the modal is hidden, the selected leaf is focused and the previous hotkey state restored. The search is ephemeral and does not index credential fields or saved key paths.

Public behavior reference: https://kingtoolbox.github.io/2021/03/11/tabbar-search-tab/ . This independent implementation uses WindDeck and Tabby components only.

Tests:

- `node --test tabby-core/test/openSessionFinder.test.mjs`
- `CHROMIUM_EXECUTABLE=/path/to/chromium node tabby-core/test/openSessionFinder.browser.mjs` (requires test-only esbuild, playwright-core, Angular, NgbModal, Pug, Sass and Bootstrap dependencies)

The browser fixture uses true Chromium keyboard and click events and actual Angular/NgbModal with synthetic terminal objects and production hotkey handlers, without opening any physical serial or remote SSH session. It is not an installed Windows application test.
