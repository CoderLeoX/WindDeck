# QuickBar direct removal

WindTerm's public 2.2 release notes describe per-command Modify/Remove shortcut
menu operations. WindDeck already has a direct Modify editor; removing a
single command previously required finding the item in the full QuickBar
editor. This addition keeps the existing local editor and does not add a
new command execution route.

Right-click a command or use its pencil, check **Remove this saved command**,
review the original saved name, and explicitly Save. Cancel/Escape discards
the draft, and clearing the checkbox returns to the unsaved edit draft.
There is no command transmission, confirmation of command execution, or
automatic action. The command can be removed while disconnected. Existing
optimistic exact raw-config checks and ambiguity/blacklist checks apply;
unrelated raw entries and field presence are retained. Removing the last
command preserves the configured empty group (manageable in the full editor).

The existing editor key-ownership rules are unchanged, including local
held keys from the pencil, outside/blur capture, trusted release, and
orphaned input quarantine on forced destruction.

Verification (synthetic config and SSH/serial byte sinks):
- `node --test tabby-terminal/test/quickBar.test.cjs tabby-terminal/test/navigationHotkeys.test.mjs tabby-core/test/hotkeysFormFocus.test.mjs tabby-core/test/selectorStartupDependency.test.mjs`: 43/43.
- `CHROMIUM_EXECUTABLE=/tmp/chromium node tabby-terminal/test/quickBarModify.browser.mjs`: actual Angular JIT, NgbModal and xterm, previous edit regression plus removal cancel, stale commit, held/outside/forced teardown, exact config, reload persistence and deliberate surviving command bytes.
- Native Windows installed-package proof is still separate; this is not a claim of complete WindTerm macro/replay or shortcut-menu parity.
