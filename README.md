# WindDeck

**An open-source terminal workbench for embedded systems and everyday
engineering.**

[简体中文](README.zh-CN.md) · [Build from source](docs/BUILDING.md) ·
[Contributing](CONTRIBUTING.md) · [License and credits](NOTICE.md)

WindDeck focuses on the practical workflow of embedded Linux, RTOS and IPC
engineers: serial console access, SSH, file transfer, and uninterrupted
diagnostic logging. It is an independently maintained application with its own
identity and development direction.

It builds on the open-source [Tabby](https://github.com/Eugeny/tabby) codebase.
[WindTerm](https://github.com/kingToolbox/WindTerm) inspired some interaction
goals; WindDeck is not WindTerm, is not affiliated with its authors, and does
not use its proprietary implementation or assets.

## What we're building

| Area | Development status |
|---|---|
| Serial workbench | COM profiles, text/HEX input and output, explicit reconnect/recovery, and port-ownership safeguards. Software regression-tested; physical adapter tests pending. |
| Continuous recording | Raw-byte recording, optional readable timestamped text, date-based file rotation without reconnecting, and explicit recording errors. Simulated and temporary-file tests passed; real 24-hour recording pending. |
| XMODEM | XMODEM-128 upload with CRC/checksum, progress, cancellation and explicit receiver preparation. Tested with independent software peers. Real U-Boot transfer pending; download, 1K and Y/ZMODEM are not promised. |
| SSH | The existing open-source SSH transport and profile capabilities form the baseline. Local/loopback tests exist; full Windows server, SFTP and GUI acceptance are separate work. |
| Workbench UI | Session tree, profile filter, tabs and split panes. Open-session navigation and current-session status are being validated for the next independent candidate. |

No boot or flash command is issued automatically by the XMODEM tool. Recording
is opt-in. The independent source candidate separates application profiles
and SSH credential storage, with upstream analytics and update feeds disabled.
The binary must pass its isolation checks. Always keep copies of important logs
and configuration.

## Project status

WindDeck is under active development. **Windows x64 is the first target**;
Windows 10/11 native installation and physical-device acceptance are not yet
complete. Shared Linux source and tests are being explored, but there is no
claim of a supported Linux or macOS release yet.

A preceding engineering candidate built from the pinned Tabby-derived source
passed 141/141 cloud software tests and 168/168 Windows CI checks, plus a
normal-renderer launch and artifact-integrity check. The separate WindDeck
identity-only source candidate passed 153/153 software tests (tree
`c48dce6a916e47f919c0f645039f8731dd4d5202`). These are source/baseline
results. The initial independent repository updates its own repository links and re-runs the 12 identity tests (12/12); see [source provenance](docs/SOURCE-PROVENANCE.md). These are **not a qualification of an independently branded binary**. Its
own Windows build, application isolation, install/uninstall and hardware
gates must pass before we call a release ready.

## Download and try

When the first independent RC is published, the Releases page will identify
the exact version, source commit, platform, SHA-256 manifest and tested scope.
Do not treat a development artifact or an unsigned installer as a stable
release.

For an RC, start with the portable build in an isolated test account or VM.
Use a fresh, adjacent `data-winddeck` directory for portable state, check
the supplied SHA-256 manifest, and use a dedicated test serial adapter or
loopback SSH service. Do not overwrite an existing terminal installation or
reuse its credentials.

## Build and contribute

This repository hosts the complete WindDeck source, not just a collection
of patches. See [build instructions](docs/BUILDING.md)
and [contribution guidance](CONTRIBUTING.md). Please use a fresh clone and
locked dependencies, and test on synthetic fixtures before real hardware.

We welcome focused issues and pull requests with reproducible steps,
minimal changes, clear evidence and tests. Never attach company device logs,
passwords, SSH keys or proprietary source.

## License and acknowledgements

WindDeck continues the MIT-licensed Tabby source foundation. The
[original MIT copyright and permission notice](LICENSE) remain intact.
See [NOTICE](NOTICE.md) and [third-party notices](THIRD-PARTY-NOTICES.md) for
the upstream source identity and independently licensed dependencies.

WindDeck is an independent project; references to WindTerm, Tabby and other
projects identify their respective work and do not imply endorsement.
