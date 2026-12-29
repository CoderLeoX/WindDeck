# WindDeck

**An open-source terminal workbench for embedded systems and everyday engineering.**

[简体中文](README.zh-CN.md) · [Build from source](docs/BUILDING.md) ·
[RC6 verification](docs/RC6-VALIDATION.md) · [Contributing](CONTRIBUTING.md) ·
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

## Current candidate: 0.1.0-rc.6

The RC6 Windows x64 candidate was built from frozen source commit
[`a78df4f2`](https://github.com/CoderLeoX/WindDeck/tree/a78df4f22825af9712ae9be6c3a4378f7e0ae750)
and passed **361/361 source regression tests** and **11/11 actual Windows
package acceptance jobs**, including its final immutable-artifact evidence
verification. It is an unsigned release candidate, not a stable or
hardware-certified release.

| Area | Verified behavior and limits |
|---|---|
| Serial | Device and baud settings, Ask every time, cancellation without opening, clear enumeration failure, ownership and reconnect guards. Actual Windows native enumeration and GUI with a synthetic deny-only port adapter; physical UART/USB adapter RX/TX remains pending. |
| SSH | Actual packaged GUI authentication, PTY and bidirectional echo against an isolated local server. Explicit one-time RSA-SHA2-512 key selection after Host Key verification, password fallback, cancellation, and no automatic private-key scanning. Real user server acceptance remains pending. |
| Workbench | Session tree and groups, direct creation and endpoint search, tabs/splits, active connection controls, narrow layout and real restart persistence. |
| QuickBar | Persistent command groups, editing, scoped direct confirmation/cancellation, actual terminal TX and echo. |
| File transfer | Dual-pane SFTP, bidirectional copy verified by SHA-256, no overwrite on collision, actual reconnect, delayed zero-byte completion, cancellation and visible partial-file errors against an isolated peer. |
| Continuous logging | Opt-in raw RX and optional timestamped text, date/size rotation, current-log path and close/flush behavior. Actual packaged SSH RX logging verified; real 24-hour and physical serial recording remain pending. |
| XMODEM | XMODEM-128 upload with CRC/checksum, cancellation and independent receiver verification, including real Windows software-peer tests. Real U-Boot/USB bridge testing remains pending. Download, 1K, Y/ZMODEM are not promised. |

XMODEM does not issue boot or flash commands automatically. Recording is
opt-in. SSH identity choice is explicit; WindDeck does not silently import
another terminal's SSH identities. Keep important logs and configurations
backed up.

## Download and try

[**RC6 verified unsigned Windows x64 candidate**](https://github.com/CoderLeoX/WindDeck/actions/runs/52418588910/artifacts/18100093781)
contains the setup EXE, portable ZIP, SHA-256 manifest and license notices.
GitHub Actions artifacts can expire and may require GitHub sign-in.

- Setup: `winddeck-0.1.0-rc.6-setup-x64.exe`
- Portable: `winddeck-0.1.0-rc.6-portable-x64-with-crt.zip`
- [Exact tested scope, member hashes and evidence](docs/RC6-VALIDATION.md)

Try the portable build first in a fresh isolated directory with its own
`data-winddeck` folder, or use the independent installer. Verify SHA-256 before
running; do not overwrite another terminal application's data, credentials,
or logs. Use a dedicated known-safe serial test adapter and an isolated SSH
test endpoint. The installer/portable co-existence gate passed on a Windows CI
runner; separate hands-on Windows 10/11 and real hardware tests remain open.

The candidate is unsigned. There is no stable release claim or supported
Linux/macOS package yet. A formal release requires a maintainer-approved
source/version tag, distribution review and explicitly documented tested
scope.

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
