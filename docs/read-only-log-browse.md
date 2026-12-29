# Read-only log browsing (SSH and Serial)

Open the terminal context menu or command palette and choose **Browse logs with manual input locked**. The yellow **Log browsing · Manual input locked · Resume input** control indicates the selected pane is locked; use it to resume normal input and jump to the live tail. Optionally assign a shortcut under Hotkeys: **Toggle manual input lock for log browsing**. No existing key binding changes by default.

- Arrow Up/Down, Page Up/Down, Home and End browse locally; existing selection, copy, search and mouse scrolling also work. The view does not automatically follow new output.
- Ordinary keyboard data (including Ctrl+C without selection), clipboard paste, QuickBar, CLI paste, broadcast and serial Send bytes are rejected by the browsing pane. Pending clipboard/CLI/QuickBar approvals cannot become valid again after a lock/unlock cycle. Unlocking itself does not send a terminal command. Previously queued bytes are not recalled.
- The lock is per terminal pane, not a saved profile or a global setting. It remains in force if that pane disconnects and reconnects, while other panes remain independent.
- This is not a physical zero-TX switch. Existing automatic login scripts, automatic reconnect and connection maintenance can continue independently of the manual input lock.
- Already configured RX logging continues at the transport layer. Viewing history neither pauses recording nor increases the retained in-memory scrollback limit; older content may be evicted as usual during long sessions. Existing disk logs remain the durable record.
- This mode is unavailable during an active XMODEM/blocked transfer or alternate-screen application; start an XMODEM transfer only after resuming normal input. It is a read-only diagnostic feature for ordinary log output, not a full-screen application's interactive mode or a complete Vim-style local editor. Terminal input protocol replies are gated as well while browsing.

Reference for the interaction goal: WindTerm's publicly documented [Remote Mode and Local Mode](https://kingtoolbox.github.io/2020/06/21/keyboard-modes/). This implementation uses WindDeck's own terminal and input paths.
