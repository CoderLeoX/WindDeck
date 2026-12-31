# Read-only log browsing (SSH and Serial)

Open the terminal context menu or command palette and choose **Browse logs with manual input locked**. The yellow **Log browsing · Manual input locked · Resume input** control indicates the selected pane is locked; use it to resume normal input and jump to the live tail. Optionally assign a shortcut under Hotkeys: **Toggle manual input lock for log browsing**. No existing key binding changes by default.

- Arrow Up/Down, Page Up/Down, Home and End browse locally; existing selection, copy, search and mouse scrolling also work. The view does not automatically follow new output.
- Ordinary keyboard data (including Ctrl+C without selection), clipboard paste, QuickBar, CLI paste, broadcast and serial Send bytes are rejected by the browsing pane. Pending clipboard/CLI/QuickBar approvals cannot become valid again after a lock/unlock cycle. Unlocking itself does not send a terminal command. Previously queued bytes are not recalled.
- The lock is per terminal pane, not a saved profile or a global setting. It remains in force if that pane disconnects and reconnects, while other panes remain independent.
- This is not a physical zero-TX switch. Existing automatic login scripts, automatic reconnect and connection maintenance can continue independently of the manual input lock.
- Already configured RX logging continues at the transport layer. Viewing history neither pauses recording nor increases the retained in-memory scrollback limit; older content may be evicted as usual during long sessions. Existing disk logs remain the durable record.
- This mode is unavailable during an active XMODEM/blocked transfer or alternate-screen application; start an XMODEM transfer only after resuming normal input. It is a read-only diagnostic feature for ordinary log output, not a full-screen application's interactive mode or a complete Vim-style local editor. Terminal input protocol replies are gated as well while browsing.

Reference for the interaction goal: WindTerm's publicly documented [Remote Mode and Local Mode](https://kingtoolbox.github.io/2020/06/21/keyboard-modes/). This implementation uses WindDeck's own terminal and input paths.

### Find in the persisted text-log tail

In the SSH or Serial recording panel, choose **Preview latest text log**, then **Find in snapshot**. Enter a literal query (up to 128 UTF-16 code units); **Match case**, **Previous match**, and **Next match** operate only on the displayed, read-only snapshot. Next/Previous wrap and select the matching text for native copy. A `4096+` count means the first 4096 non-overlapping matches are available in this snapshot.

- Search does not read any additional files, modify recorded data, or send terminal commands. It searches only the latest 64 KiB of the current writer-owned text-log slice, not the entire log/directory or terminal history. Unicode case-insensitive matching uses literal Unicode simple folding (not a regex query); CRLF/CR are displayed using the native textarea's LF representation.
- **Refresh preview**, slice rotation, changing recording controller, or hiding the preview clears the Find query and results. Refresh explicitly reads the current bounded tail. A query is pane-local and not saved to profiles or history.
- To examine earlier slices or bytes, use **Open log directory** and an external text editor. No automatic filesystem scan or arbitrary filename input is added.
