# WindDeck

**An open-source terminal workbench for embedded systems and everyday engineering.**

[简体中文](README.zh-CN.md) · [Build from source](docs/BUILDING.md) ·
[RC25 verification](docs/RC25-VALIDATION.md) · [Contributing](CONTRIBUTING.md) ·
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

## Current candidate: 0.1.0-rc.25

The validated Windows x64 candidate uses frozen source commit
[`8c800f7d`](https://github.com/CoderLeoX/WindDeck/tree/8c800f7d2334a58cf1a84ff6a79a7293732051a0).
It passed **668/668 source tests, 2/2 capture-health checks, 12 actual Windows
Chromium/JIT groups and 22/22 same-package native acceptance gates**, including
78/78 Workbench checks. Actual independent installer and portable startup,
SSH loopback, native serial enumeration and software-simulated serial peer
tests passed. This is an unsigned candidate, not a hardware-certified or
stable release. See [RC25 validation](docs/RC25-VALIDATION.md) for exact scope.

| Area | Behavior and tested limits |
|---|---|
| Serial | Per-connection port and baud, Ask every time, cancel without opening, clear errors, ownership, paced send, RX hex and reconnect safeguards. Native Windows enumeration and synthetic peer tests; physical UART/USB adapter RX/TX and hotplug remain open. |
| SSH and address bar | Saved sessions, Quick Connect, explicit host-key/identity choices, password fallback, pane-level Disconnect/Connect/Reconnect. DNS or IPv4 with optional SSH port, confirmation defaulting to Cancel, and local editor focus. Browse sessions by folder, sibling-level, protocol or all, then Focus an exact live pane or Locate an exact saved session without launching. The address bar uses ordinary defaults/history, not isolated/private connection mode; IPv6 and URL credentials are not supported there. |
| Workbench | Session tree and groups, endpoint search, open-session finder, tabs, four-direction splits, per-pane controls, focus layout, fullscreen, tab ordering and pinned boundaries, dock side and tab position, saved split layouts with no inline credentials/history copied. Actual Windows workbench 78/78. |
| Terminal input and search | Intelligent Ctrl+C copies selected text without TX or sends one interrupt per distinct press; held repeat is suppressed. Split/root broadcast respects locked panes. Multi-pattern literal Mark, persistent per-pane colored highlights, enable/remove/recolor and local focus. |
| QuickBar | Persistent command groups, reordering, group filter, versioned data-only group import/export, literal/escaped commands and explicit target confirmation. Right-click or pencil edits a single saved command without sending, with explicit draft Save/Cancel. The opt-in picker can be bound to F6; the unbound key retains ordinary terminal behavior. |
| File transfer | Dual-pane SFTP with editable address, history, filter and refresh; pane-local navigation, keyboard isolation, SHA-256 copies, no overwrite and cancel verification. |
| Continuous logging | Opt-in RAW RX, optional timestamped text, configurable filename/timestamp formats, date/size rotation, pause/resume, native per-pane Log menu, current slice/preview and copy. A separate bounded logical RX-record timestamp view supports 1024 records, per-pane literal Find, case-sensitive selection, frozen snapshot with explicit refresh and local clipboard/zero TX; it is not a physical screen-line timestamp gutter. RC25 real Windows synthetic SSH/serial gates passed. Separately, the prior RC24 immutable package passed an actual 30-minute synthetic serial logging soak (14,257 frames, exact bytes, same-writer reconnect, Stop freeze). Natural-midnight long-duration and physical UART remain unverified. |
| Explicit serial file transfer | XMODEM-128/1K upload (CRC/checksum), atomic no-clobber XMODEM download and single-file YMODEM upload; native synthetic peers verified positive/negative cases, cancellation, emergency Disconnect and late-frame quarantine. YMODEM download, physical U-Boot/USB bridge and manual ZMODEM remain open. |

Automatic inherited ZMODEM detection is disabled because rejecting a remote
init can itself transmit protocol bytes into an unarmed session. Use explicit
XMODEM/YMODEM upload or SFTP where applicable.

XMODEM does not issue boot or flash commands automatically. Recording is
opt-in. SSH identity choice is explicit; WindDeck does not silently import
another terminal's SSH identities. Keep important logs and configurations
backed up.

## Download and try

The [RC25 Windows x64 candidate artifact](https://github.com/CoderLeoX/WindDeck/actions/runs/53046088920/artifacts/18364586179)
is the exact package used in the acceptance gates, not a final release.
It contains an unsigned setup EXE, portable ZIP, SHA-256 manifest and license
notices. GitHub Actions artifacts can expire and may require sign-in.

- Setup: `winddeck-0.1.0-rc.25-setup-x64.exe`
- Portable: `winddeck-0.1.0-rc.25-portable-x64-with-crt.zip`
- [Exact checksums, test results and remaining gates](docs/RC25-VALIDATION.md)
- [Prior RC24 validation](docs/RC24-VALIDATION.md) · [Prior RC22 validation](docs/RC22-VALIDATION.md) · [RC19 validation](docs/RC19-VALIDATION.md) · [RC6 validation](docs/RC6-VALIDATION.md)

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
