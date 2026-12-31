# RC24 intelligent Ctrl+C correction (independent source candidate)

An independent actual Chromium xterm audit of exact RC22 `6a51ec02` and RC23 `14d46309` produced identical safety failures on each of SSH, serial and local terminal paths with the real default Windows Ctrl+C binding:

- No selection: two interrupts (hotkey 03 then native xterm 03).
- Selected text: exact copy and selection cleared, but native xterm still emitted 03. Copying could accidentally interrupt the remote task.
- Unbound Ctrl+C: one native 03 as expected; ordinary text field and log-browse lock: zero TX.

The completed-match keydown now consumes intelligent Ctrl+C locally instead of allowing xterm's duplicate raw interrupt. The no-selection action reuses the same ordinary frontend input stream as existing navigation hotkeys. That stream reaches the active terminal and explicitly selected multifocus targets once; the selected-text copy branch is unchanged and does not broadcast or send. Unbound keys, partial/rebound chords, existing named conflict resolution and manual intentional broadcast semantics remain unchanged. There is no default-key remap or new command.

The actual xterm browser test exercises the production keydown/keyup patches, real default binding, actual BaseTerminalTab hotkey/input/copy logic and the real MultifocusService against synthetic peer sinks. Nested split A/B and cross-root A/B/C each get exactly one interrupt, locked/unselected peers zero; selected text copies exact and all peers stay at zero; the bound action fires only once per distinct physical press, including held-copy after selection clears; auto-repeat generates no further TX, keyup no extra. Fresh intentional press emits one per eligible target; unbound native auto-repeat is unchanged. Rebound F6, incomplete/full two-stroke binding, named duplicate winner, unbound raw input, absent eligible focus and form/browse lock are included. Browser clipboard service callback is synthetic to avoid user data; actual xterm text selection and copied text are verified.

No SSH connection, physical COM, Windows native product or user settings were opened. This is an independent correction requiring exact package acceptance, not a modification of RC22/RC23/main.

An independent held-key challenge found copy could still clear the selection and turn a later repeat of the same gesture into an interrupt. A completed bound action now retains physical-key ownership until release (or a fresh same-key press after a lost release), including the completion of a multi-stroke binding whose chord history has already been cleared. No other keyboard action has its repeat behavior changed.
