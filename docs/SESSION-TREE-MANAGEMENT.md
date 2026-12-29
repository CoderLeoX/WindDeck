# Safe Session Tree management (candidate, next milestone only)

Parent: `da79b7d796d46239ad3fea32e0b16f36b35a90af` (RC8 unified session-entry candidate).
Adapted from the independent `bd5e2d7` management candidate; retains RC8 workbench and recording behavior.
WindTerm's public [Manage Sessions](https://kingtoolbox.github.io/2023/11/15/manage-sessions/)
describes direct Session Tree shortcut management. This original WindDeck
candidate reuses existing Tabby profile store and settings interfaces; it does
not reproduce WindTerm proprietary implementation or assets.

## Scope and guarantees

- Saved custom SSH/serial rows gain **Duplicate endpoint (review settings)**,
  **Move to folder**, **Hide profile**, and **Manage profiles** in their native
  context menu. Existing Run/Edit remain separate. The Manage profiles action reuses the same existing settings tab as the workbench toolbar. These are profile
  management actions, not pane duplication, connection, reconnect or close.
- Duplicate is intentionally *not* a complete profile clone. It copies only
  explicitly configured SSH host/port, or Windows COM/baud/data/stop/parity/
  flow-control values, plus the visible name/icon/color and original folder.
  It never reads or copies the source's username/password, saved key refs,
  scripts, recording paths/settings, proxies, forwarding, authentication or
  arbitrary plugin options. It opens the existing settings editor; Cancel
  inserts nothing, explicit Save uses the existing new-profile ID generation.
  Existing destination group/global defaults still apply; those values are
  not copied from the source. The existing provider editor can inspect or
  manage its normal credential store as part of user-directed editing. This
  is not a promise to isolate endpoint-keyed credentials between profiles.
  If the user selects another folder in the duplicate editor, the same
  conservative group-default guard applies.
- Move shows full folder paths; same named children in different parents are
  distinguishable. Duplicate absolute paths are disabled, invalid IDs/cycles/
  missing parents excluded. A real folder named "Ungrouped" is distinct from
  the no-folder target. Existing profile and destination are resolved again
  after confirmation; renamed/removed/ambiguous target or a changed source
  group aborts. The native prompt defaults to Cancel. To avoid a silent
  change of inherited endpoint/auth/automation settings, **either source or
  destination's nonempty/malformed provider group overrides block direct
  move**, with guidance to use the existing Edit profile path instead. Safe
  move updates only the saved group field and saves existing config; no
  provider settings rewrite, connection or pane close.
- Hide confirms with Keep as the default/cancel. It uses the existing
  profileBlacklist through a small shared existing ProfilesService setter.
  The existing Settings Show action restores the same ID. Hiding does not
  delete profile, credential, hotkey or live pane. Builtins/templates,
  unsupported provider, stale or duplicate IDs, hidden/stale rows, and
  non-Windows desktop do not receive the new management actions.
- No new data model, profile store, native service, credential storage,
  protocol path, global hotkeys, or settings modal implementation. The old
  configuration schema and original pane-link actions are preserved.

## Known existing credential risk, deliberately not expanded

The existing `ProfilesService.deleteProfile` calls the SSH provider deletion
hook. `tabby-ssh/src/services/passwordStorage.service.ts` identifies secrets by
host/port/account, not by saved profile ID. Two profiles of the same endpoint
and account may therefore share a stored credential. Exposing Delete in the
new tree menu would broaden this pre-existing side effect. This candidate
does **not** add tree Delete or change password storage, the existing Settings
Delete behavior, or existing full-clone semantics. Delete needs an independent
credential-sharing review rather than being bundled with UI parity.

## Verification (source candidate, not packaged Windows)

```sh
node --test tabby-core/test/profileTreeManagement.test.mjs
```

Optional Chromium fixture (dev dependencies plus test-local esbuild):
```sh
CHROMIUM_EXECUTABLE=/path/to/chromium \
  SCREENSHOT_PATH=/tmp/session-menu.png \
  FOLDERS_SCREENSHOT_PATH=/tmp/session-folders.png \
  node tabby-core/test/profileTreeManagement.browser.mjs

```
The source regression includes a real local TCP loopback: duplicate Save, Move, Hide and Settings Show leave the listener at zero connections; explicit Run follows the existing tree and ProfilesService entry points through a synthetic provider adapter and connects exactly once. This exercises endpoint preservation and launch routing, not SSH authentication or the native serial transport.

The fixture mounts the actual Pug/SCSS with Angular 15 and compiles actual
component and ProfilesService methods with production-like ES2016
transpilation. Trusted Chromium mouse events invoke the actual right-click
handler, then synthetic platform adapters expose the native menu callbacks,
editor Save/Cancel and confirmation responses. The existing Settings Show
source method restores the hidden profile. The shared profile manager is also opened twice without duplicating its settings tab; explicit Run still launches separately. Menu/editor/confirmation styling
and transport/backend effects are explicitly stubbed; screenshots are not
Windows native menu screenshots. No real endpoint, company data, COM port,
credentials, or connection is touched.

Follow-up required before release: packaged native Electron menu/Settings
editor integration on Windows, accessibility, malformed imported profile
regression, and real auth/serial acceptance. This branch remains an isolated
post-RC8 candidate; do not merge merely on fixture success.
