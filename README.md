# WindDeck

**An open-source terminal workbench for embedded systems and everyday engineering.**

[简体中文](README.zh-CN.md) · [Build from source](docs/BUILDING.md) ·
[RC19 verification](docs/RC19-VALIDATION.md) · [Contributing](CONTRIBUTING.md) ·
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

## Current candidate: 0.1.0-rc.19

The Windows x64 candidate uses frozen source commit
[`ae305022`](https://github.com/CoderLeoX/WindDeck/tree/ae305022be6b93c57afe81ad4dc6079d74914661).
It passed **539/539 TAP source regression tests and 2/2 capture-health checks**; all final cloud gates passed on the original package (legacy 15/15, workbench 48/48, SFTP 12/12 + 16/16, native logging and connection/address). Two independent hands-on Windows 11 checks passed: targeted address focus 6/6 and previous desktop regression 13/13.
This is an unsigned candidate, not a stable or hardware-certified release.
See [RC19 validation](docs/RC19-VALIDATION.md) for exact scope.

| Area | Behavior and tested limits |
|---|---|
| Serial | Per-connection port and baud, Ask every time, cancel without opening, clear errors, ownership and reconnect safeguards. Native Windows enumeration and synthetic peer tests; physical UART/USB adapter RX/TX and hotplug remain open. |
| SSH and address bar | Saved-session and Quick Connect, explicit host-key/identity choices, password fallback, pane-level Disconnect/Connect/Reconnect. The address bar accepts a DNS name or IPv4 address with optional SSH port, shows an explicit confirmation defaulting to Cancel, requires global host-key verification to be enabled at launch, and uses ordinary saved defaults/history. The native confirmation returns focus to its still-current address editor after Cancel, so subsequent editing keys do not leak to the terminal. It is not an isolated/private connection mode; IPv6 and URL credentials are not supported. |
| Workbench | Session tree and groups, endpoint search, tabs, four-direction splits, per-pane controls, focus layout, fullscreen, narrow-window recovery and persistence. Layout hotkeys stay local; 48/48 actual package workbench checks passed. |
| QuickBar | Persistent command groups, editing, scoped confirmation/cancellation and terminal TX/echo. |
| File transfer | Dual-pane SFTP with editable address, history, filter and refresh. Focused file panes support keyboard Back/Forward/Up, F5 Refresh, Alt+D address entry, Home/End first/last item and Enter to open folders. Known terminal-send/copy/paste/clear actions, including user-remapped keys, stay out of the terminal while filer focus is active. Real Windows SFTP test observed 0 unintended shell bytes and verified normal terminal input, SHA-256 copies, no overwrite and cancellation without side effects. |
| Continuous logging | Opt-in raw RX and optional timestamped text, configurable filename/timestamp formats, date/size rotation, pause/resume and current log path/close. Native terminal-leaf Log menu exposes current-pane recording actions directly; the actual package menu passed 10/10 on each of SSH and synthetic serial. RC19 repeated simulated date/size rotation; RC15 proved natural midnight separately. Physical UART recording and RC19 long-duration natural-midnight testing remain open. |
| XMODEM | XMODEM-128 and 1K upload with synthetic CRC/checksum, cancellation and synthetic receiver verification. While transfer is held, emergency Disconnect remains available; ordinary reconnect/baud changes are guarded. Real U-Boot/USB bridge testing remains pending. Download and Y/ZMODEM are not promised. |

Automatic inherited ZMODEM detection is disabled because rejecting a remote
init can itself transmit protocol bytes into an unarmed session. Use explicit
XMODEM/SFTP; YMODEM and manual ZMODEM remain future work.

XMODEM does not issue boot or flash commands automatically. Recording is
opt-in. SSH identity choice is explicit; WindDeck does not silently import
another terminal's SSH identities. Keep important logs and configurations
backed up.

## Download and try

The [RC19 Windows x64 candidate artifact](https://github.com/CoderLeoX/WindDeck/actions/runs/52823634258/artifacts/18272061074)
is the exact package used in the acceptance gates, not a final release.
It contains an unsigned setup EXE, portable ZIP, SHA-256 manifest and license
notices. GitHub Actions artifacts can expire and may require sign-in.

- Setup: `winddeck-0.1.0-rc.19-setup-x64.exe`
- Portable: `winddeck-0.1.0-rc.19-portable-x64-with-crt.zip`
- [Exact checksums, test results and remaining gates](docs/RC19-VALIDATION.md)
- [Prior RC17 validation](docs/RC17-VALIDATION.md) · [RC6 validation](docs/RC6-VALIDATION.md)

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
