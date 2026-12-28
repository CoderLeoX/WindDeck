# QuickBar persistent workspace candidate

Built on RC3 source 330eded. This is a WindDeck-native implementation of
the publicly documented WindTerm workflow (grouped, saved command
buttons), using the existing MIT Tabby terminal and WindDeck QuickBar
schema; no upstream proprietary source, images, or brand assets are used.

- Persistent bottom command panel; fold/unfold is saved in configuration.
- Buttons grouped by group name; editor creates/removes/renames groups
  and commands, changes literal single-line text and optional Enter.
  Empty groups are retained in config. The editor is a detached draft,
  Cancel makes no changes; unsupported data is not automatically dropped.
  Concurrent edits in another window are not overwritten.
- Shows the exact eligible focused tab/pane and session endpoint. Every
  button click still previews literal text, shows that target, defaults
  to Cancel, and sends only after explicit confirmation.
- Same existing target capture with same-session identity, disconnect,
  focus and restart checks; XMODEM/ZMODEM, login/auth scripts,
  alternate screen and input translation safeguards are unchanged.
  A configuration change during the confirmation also cancels the send.
- No broadcast, automatic execution, macros, multiline commands, HEX
  or arbitrary control bytes. No command is sent just by saving.

Source-level tests and real Pug/Angular compilation are required, followed
by integrated Windows actual GUI acceptance. No claim of physical serial
or Windows package validation is made by this candidate.
