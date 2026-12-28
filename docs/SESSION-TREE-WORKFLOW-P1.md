# Session tree daily workflow candidate

Based on f72b1a0 (RC5 source). The existing RC5 Windows workbench screenshots
show the two tree actions Quick connect and Manage profiles. This candidate
keeps the layout and expands the second action into a New session menu with
New SSH session, New serial session, New session folder, and Manage profiles.
A genuine saved folder also offers the respective creation actions in its
existing context menu. Existing profile/group edit, launch gestures,
collapse/width settings and application hotkeys remain unchanged.

Create reuses the existing settings modals, provider defaults and native
profile/group store. A new session begins as a blank explicit SSH/serial
draft, never as a copy of a recent or imported connection. Save persists the
profile; cancel does not; creation never opens a connection.

Search matches names, the explicit safe SSH host/port or Windows COM endpoint,
and existing folder labels. It never indexes passwords, authentication
settings, key paths or arbitrary device/file paths. Old results are removed
during an asynchronous query. Enter in the actual focused search box opens
only the latest unique result on an explicit non-repeat keypress, never an
empty/ambiguous query or IME composition. Escape clears the search.

Public WindTerm behavior reference: https://kingtoolbox.github.io/2023/11/15/manage-sessions/
This implementation uses only original WindDeck/Tabby UI and provider code,
not WindTerm proprietary assets. Integrated Windows GUI verification remains
required before release.
