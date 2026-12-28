# Focused connection controls (candidate)

The existing serial and SSH tab-local controls remain unchanged. The Windows
workbench now exposes Connect/Reconnect and Disconnect for the exact focused
SSH/serial tab or split pane, and a read-only phase indicator. No local shell,
other profile, hidden tab or broadcast path is targeted.

The new shortcut synchronously checks state and captures the pane, then calls
its existing reconnect/disconnect implementation. It does not touch native
open/close, SSH generation or multiplex leases, serial close deadlines,
XMODEM cancellation, recording close or CH340 recovery. A new initialization
counter only observes existing initialization. Serial recovery suggestions
continue to mean an explicit user-directed action in its existing toolbar,
not a guarantee that the adapter is CH340 or that recovery succeeded.

New actions are disabled while initializing, connecting, disconnecting,
closing, recovering, authenticating, baud-changing, or transferring.
A live native serial stream is required for the connected state. Connected SSH with explicit close/auto-reconnect session-end behavior (or an
explicitly terminated automatic session) shows a reason and requires explicit
Disconnect followed by Connect. Source-level reproduction shows the legacy
connected reconnect invokes the session-end hooks synchronously: close
behavior calls tab destruction; reconnect behavior starts two initializers.
The new shortcut does not change profile behavior or repair the legacy
local toolbar; it conservatively avoids those cases.

Source tests exercise active pane capture, concurrent/invalid actions,
initialization cleanup, and actual protocol state predicates. Integrated
Windows GUI and physical serial validation remain required.
