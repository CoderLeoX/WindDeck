# WindDeck

**An open-source terminal workbench for embedded systems and everyday engineering.**

[简体中文](README.zh-CN.md) · [Build from source](docs/BUILDING.md) ·
[RC17 verification](docs/RC17-VALIDATION.md) · [Contributing](CONTRIBUTING.md) ·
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

## Current candidate: 0.1.0-rc.17

The Windows x64 build uses frozen source commit
[`3cca6a1`](https://github.com/CoderLeoX/WindDeck/tree/3cca6a1b9f3eb60edb1aca94a6003581862eeb3b).
It passed **524 TAP source regression tests and 2 capture-health checks**.
The same immutable package has passed targeted workbench, connection, logging
and SFTP acceptance. All **15/15 legacy package acceptance jobs** and independent targeted
serial logging checks also passed. It is an unsigned candidate, not a stable or hardware-certified
release. See [RC17 validation](docs/RC17-VALIDATION.md) for exact scope.

| Area | Verified behavior and limits |
|---|---|
| Serial | Per-connection port and baud, Ask every time, cancel without opening, clear errors, ownership and reconnect safeguards. Native Windows enumeration and synthetic peer tests; physical UART/USB adapter RX/TX and hotplug are still open. |
| SSH | Saved-session and Quick Connect, explicit host-key/identity choices, password fallback, pane-level Disconnect/Connect/Reconnect, PTY and bidirectional echo against isolated localhost peers. No automatic private-key scanning. Real user endpoints remain outside this gate. |
| Workbench | Session tree and groups, endpoint search, tabs, four-direction splits, pane connection controls, focus layout, fullscreen, narrow-window recovery and persistence. Layout hotkeys stay local; exact tested shortcuts no longer send terminal bytes. |
| QuickBar | Persistent command groups, editing, scoped confirmation/cancellation and actual terminal TX/echo, with prior regression scope retained in the acceptance checklist. |
| File transfer | Dual-pane SFTP with explicit path entry, Back/Forward/Up, Refresh and filter; failed or stale responses cannot pollute navigation history. Bidirectional copies verified by SHA-256; no overwrite, cancellation without side effects and reconnect verified. |
| Continuous logging | Opt-in raw RX and optional timestamped text, configurable filename/timestamp formats, date/size rotation, pause/resume and current log path/close. RC17 simulated date rollover and size rotation passed; earlier RC15 was also exercised across a natural midnight. Physical UART recording and exact RC17 long-duration natural-midnight testing remain open. |
| XMODEM | XMODEM-128 upload with CRC/checksum, cancellation and synthetic receiver verification. While transfer is held, emergency Disconnect remains available; ordinary reconnect/baud changes are guarded. Real U-Boot/USB bridge testing remains pending. Download, 1K, Y/ZMODEM are not promised. |

XMODEM does not issue boot or flash commands automatically. Recording is
opt-in. SSH identity choice is explicit; WindDeck does not silently import
another terminal's SSH identities. Keep important logs and configurations
backed up.

## Download and try

The [RC17 Windows x64 candidate artifact](https://github.com/CoderLeoX/WindDeck/actions/runs/52802680160/artifacts/18263388499)
is the exact package used by the acceptance gates, not yet a final release.
It contains an unsigned setup EXE, portable ZIP, SHA-256 manifest and license
notices. GitHub Actions artifacts can expire and may require sign-in.

- Setup: `winddeck-0.1.0-rc.17-setup-x64.exe`
- Portable: `winddeck-0.1.0-rc.17-portable-x64-with-crt.zip`
- [Exact checksums, test results and remaining gates](docs/RC17-VALIDATION.md)
- [Earlier RC6 verified scope](docs/RC6-VALIDATION.md)

This candidate has passed the documented scoped software/package acceptance;
for isolated evaluation, verify SHA-256 and use a fresh portable directory
with its own `data-winddeck` folder or the independent installer. Do not
overwrite another terminal application's configuration, credentials or
logs. Use a dedicated safe serial adapter and isolated SSH test endpoint.

RC17 has also passed 13/13 isolated hands-on Windows 11 checks; Windows 10,
physical UART and complete DPI/platform coverage remain open. WindDeck aims
for familiar WindTerm workflows, not identical implementations or a claim
of complete interaction parity. No stable or signed release, supported
Linux/macOS package, or approved release tag is implied.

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
