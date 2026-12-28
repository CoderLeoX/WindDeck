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
