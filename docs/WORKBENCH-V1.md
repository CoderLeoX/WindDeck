# WindDeck workbench v1 (candidate)

Windows-first interaction slice, branched from next-enhancements aaf4b133.
This is a new WindDeck layout based on the MIT-licensed Tabby engine and
publicly documented WindTerm interaction ideas; no WindTerm binaries, source
fragments, private assets, artwork, or branding are used.

## Acceptance paths

- The dedicated Session/View/Tools menu and labeled connection toolbar stay
  separate from terminal tabs. SSH and Serial open the existing selector
  restricted to that protocol, including existing profiles and typed addresses.
  The ordinary combined connection selector remains available.
- The left session tree uses existing nested groups, filter, double-click or
  Enter, right-click and open-session navigation. Its width and group collapse
  state use the existing saved preferences; temporary narrow windows retain
  those preferences. The existing narrow-window guard and fullscreen behavior
  remain unchanged.
- The center uses native Tabby tabs and split panes; toolbar split controls
  invoke the same focused-pane command handlers.
- The bottom command strip gives access to the existing command palette and
  saved QuickBar commands. The QuickBar routes to the active terminal's original
  confirmation and stale-target checking path; no direct-send shortcut added.
- The status bar remains read-only and describes the focused serial/SSH
  session. Existing light/dark/system themes and plugin/config isolation remain.

Public behavior reference:
- https://github.com/kingToolbox/WindTerm
- https://kingtoolbox.github.io/2023/11/15/manage-sessions/
- https://kingtoolbox.github.io/2020/08/22/quickbar/

This candidate is source/template tested, not a released or physically
validated Windows installer. Real COM-port and SSH endpoint acceptance,
keyboard/focus checks, 125%/150% DPI and screenshots on Win10/11 are required
before release. Visual and workflow parity beyond this first shell (dual
file manager, transfer panel, reconnect controls and richer QuickBar grouping)
is not claimed.

## RC16 interaction shortcuts

The Windows Session menu exposes Duplicate, Rename, Pin/Unpin and Close tab
through the existing context-sensitive commands. View exposes all four pane
split directions and the reversible focus layout. For new/default Windows
hotkey configurations, Alt+Enter toggles the focus layout and F11 retains
fullscreen. Existing personalized hotkey settings are not rewritten; users
who explicitly assigned Alt+Enter to fullscreen can reassign it in Settings.
The focus layout stays transient, and all terminal input remains handled by
the existing hotkey service. This is based on the public WindTerm tab and
focus interaction documentation, not its implementation or private assets.

- https://kingtoolbox.github.io/2021/06/28/ui_tab/
- https://kingtoolbox.github.io/2021/06/28/ui_focus_mode/
