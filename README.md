# WindDeck

**An open-source terminal workbench for embedded systems and everyday engineering.**

[简体中文](README.zh-CN.md) · [Build from source](docs/BUILDING.md) ·
[RC31 verification](docs/RC31-VALIDATION.md) · [Contributing](CONTRIBUTING.md) ·
[License and credits](NOTICE.md)

WindDeck brings serial console access, SSH, file transfer and continuous
diagnostic logging together in an independently maintained Windows-first
workbench for embedded Linux and RTOS engineers.

It builds on the MIT-licensed [Tabby](https://github.com/Eugeny/tabby) source
code. [WindTerm](https://github.com/kingToolbox/WindTerm) inspired the user
experience and practical workflows. Public documentation and tool-assisted
behavior analysis (including REA) inform feature requirements, not copied
proprietary implementations, assets or branding. WindDeck is independent and
is not affiliated with either project.

## Current candidate: 0.1.0-rc.31

The validated Windows x64 candidate uses frozen source commit
[`960e51c`](https://github.com/CoderLeoX/WindDeck/tree/960e51c4176f15d491af285e0a3334edfc29c271).
It passed **753/753 source tests, 2/2 capture-health checks, 20 actual Windows
Chromium/JIT groups and 22/22 same-package native acceptance gates**, including
93/93 Workbench checks. Actual independent installer and portable startup,
SSH loopback, native serial enumeration and software-simulated serial peer
tests passed. This is an unsigned candidate, not a hardware-certified or
stable release. See [RC31 validation](docs/RC31-VALIDATION.md) for exact scope.

| Area | Behavior and tested limits |
|---|---|
| Serial | Per-connection port and baud, Ask every time, cancel without opening, clear errors, ownership, paced send, RX hex and reconnect safeguards. Native Windows enumeration and synthetic peer tests; physical UART/USB adapter RX/TX and hotplug remain open. |
| SSH and address bar | Saved sessions, Quick Connect, explicit host-key/identity choices, password fallback, pane-level Disconnect/Connect/Reconnect. DNS or IPv4 with optional SSH port, confirmation defaulting to Cancel, and local editor focus. Editing a valid current SSH endpoint prefills and selects the exact host/port without opening a connection. Browse sessions by folder, sibling-level, protocol or all, then Focus an exact live pane or Locate an exact saved session without launching. Local WindTerm session import previews and explicitly saves supported safe fields only, excluding credentials, scripts and autoconnect. The address bar uses ordinary defaults/history, not isolated/private connection mode; IPv6 and URL credentials are not supported there. |
| Workbench | Session tree and groups, endpoint search, open-session finder, tabs, four-direction splits and spatial pane focus via View, per-pane controls, focus layout, fullscreen, safe same-strip tab drag/reorder with outside release cancellation, stale order guard and pinned boundaries, dock side and tab position, saved split layouts with no inline credentials/history copied. Actual Windows workbench 93/93. |
| Terminal input and search | Intelligent Ctrl+C copies selected text without TX or sends one interrupt per distinct press; held repeat is suppressed. Split/root broadcast respects locked panes and its red indicator preserves terminal geometry and existing selection. Multi-pattern literal Mark, persistent per-pane colored highlights, enable/remove/recolor, per-row direct literal Find with safe option restoration, and local focus. |
| QuickBar | Persistent command groups, reordering, group filter, versioned data-only group import/export, literal/escaped commands and explicit target confirmation. Right-click or pencil edits or removes one exact saved command without sending, with explicit draft Save/Cancel and stale-config protection. Explicit literal multiline commands offer LF/CRLF/CR and byte preview. The opt-in picker can be bound to F6; the unbound key retains ordinary terminal behavior. |
| File transfer | Dual-pane SFTP with editable address, history, filter and refresh; pane-local navigation, keyboard isolation, SHA-256 copies, no overwrite and cancel verification. |
| Continuous logging | Manual or profile-enabled automatic recording, opt-in RAW RX, optional timestamped text, configurable filename/timestamp formats, date/size rotation, pause/resume, native per-pane Log menu, current writer-owned bounded 64 KiB persisted text-log pages (previous/next/tail/direct page number), literal Find/Match case, selection and copy without terminal TX. A separate bounded logical RX-record timestamp view supports 1024 records, per-pane literal Find, case-sensitive selection, frozen snapshot with explicit refresh and local clipboard/zero TX; it is not a physical screen-line timestamp gutter. RC31 real Windows synthetic SSH/serial gates passed. Separately, the prior RC24 immutable package passed an actual 30-minute synthetic serial logging soak (14,257 frames, exact bytes, same-writer reconnect, Stop freeze). The separate [RC25 actual UTC-midnight 30-minute synthetic COM293 soak](docs/RC25-MIDNIGHT-SOAK.md) passed (14,327 frames, exact bytes, old-day file freeze and new-day growth, zero TX). The RC31 ordinary logging writer path is unchanged. Physical UART and Windows 10 remain unverified. |
| Explicit serial file transfer | A clearly labeled File transfer toolbar/panel lists upload X/Y/Z and receive X/Y, no automatic protocol detection. XMODEM-128/1K upload (CRC/checksum), atomic no-clobber XMODEM download and explicit single-file YMODEM upload/download; native synthetic peers verified positive/negative cases, cancellation, emergency Disconnect and late-frame quarantine. Explicit single-file ZMODEM upload (up to 64MiB, CRC16/32, bounded retries/cancel and default-Cancel exact target) also passed the Windows synthetic peer. ZMODEM download/automatic detection/streaming, YMODEM batch and physical UART remain open. |

Automatic inherited ZMODEM detection is disabled because rejecting a remote
init can itself transmit protocol bytes into an unarmed session. Use explicit
XMODEM/YMODEM file transfer, manual ZMODEM upload or SFTP where applicable.

XMODEM does not issue boot or flash commands automatically. Recording is
opt-in. SSH identity choice is explicit; WindDeck does not silently import
another terminal's SSH identities. Keep important logs and configurations
backed up.

## Download and try

The [RC31 Windows x64 candidate artifact](https://github.com/CoderLeoX/WindDeck/actions/runs/53133421437/artifacts/18400126638)
is the exact package used in the acceptance gates, not a final release.
It contains an unsigned setup EXE, portable ZIP, SHA-256 manifest and license
notices. GitHub Actions artifacts can expire and may require sign-in.

- Setup: `winddeck-0.1.0-rc.31-setup-x64.exe`
- Portable: `winddeck-0.1.0-rc.31-portable-x64-with-crt.zip`
- [Exact checksums, test results and remaining gates](docs/RC31-VALIDATION.md)
- [Prior RC30 validation](docs/RC30-VALIDATION.md) · [Prior RC29 validation](docs/RC29-VALIDATION.md) · [Prior RC28b validation](docs/RC28-VALIDATION.md) · [Prior RC27 validation](docs/RC27-VALIDATION.md) · [Prior RC26 validation](docs/RC26-VALIDATION.md) · [Prior RC25 validation](docs/RC25-VALIDATION.md) · [Prior RC24 validation](docs/RC24-VALIDATION.md) · [Prior RC22 validation](docs/RC22-VALIDATION.md) · [RC19 validation](docs/RC19-VALIDATION.md) · [RC6 validation](docs/RC6-VALIDATION.md)

For isolated
evaluation, verify SHA-256 and use a fresh portable directory with its own
`data-winddeck` folder or the independent installer. Do not overwrite another
terminal application's configuration, credentials or logs. Use a dedicated
safe serial adapter and isolated SSH test endpoint.

Windows 10, physical UART, real user SSH endpoints and complete DPI/platform
coverage remain open. WindDeck aims for familiar WindTerm workflows, not
identical implementations or a claim of complete interaction parity.
No stable or signed release, supported Linux/macOS package, or approved
release tag is implied.

## Build and contribute

This repository contains the WindDeck source, not just a patch set. See
[build instructions](docs/BUILDING.md), [contribution guidance](CONTRIBUTING.md)
and [release checklist](docs/RELEASE-CHECKLIST.md). Use a clean checkout,
locked dependencies and synthetic fixtures before testing real hardware.

We welcome focused issues and pull requests with reproducible steps, minimal
changes, evidence and tests. Never include company device logs, passwords,
SSH keys, private server details or proprietary source.

## License and acknowledgements

WindDeck continues the MIT-licensed Tabby source foundation. The
[original MIT copyright and permission notice](LICENSE) is preserved.
See [NOTICE](NOTICE.md) and [third-party notices](THIRD-PARTY-NOTICES.md) for
source provenance and independently licensed components.

References to WindTerm, Tabby and other projects acknowledge their respective
work and do not imply endorsement.
