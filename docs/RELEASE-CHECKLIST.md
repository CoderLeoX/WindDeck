# WindDeck release checklist

## Versioning

WindDeck uses its independent version series. The current software-verified
candidate is `0.1.0-rc.6`, built from frozen source commit
`a78df4f22825af9712ae9be6c3a4378f7e0ae750` using a runner-local version tag.
This is not a public release tag. A maintainer must choose and approve the
actual release commit/tag and ensure every embedded version, artifact
filename, SHA-256 manifest and release note identifies the same candidate.

Do not publish an older Tabby-derived nightly or checkpoint as a WindDeck
release. Do not label an ordinary stable `0.1.0` before its release gates
are satisfied.

## Candidate and release gates

See [exact RC6 validation](RC6-VALIDATION.md) for the frozen source and actual
Windows package evidence. The table distinguishes the RC6 software checks
from still-open release/hardware checks.

| Gate | Required evidence and RC6 state |
|---|---|
| Source provenance | Full source tree and exact commit; no proprietary assets, credentials or company logs; root and app lockfiles. RC6 exact source and functional projection locked; maintainer-approved release tag remains open. |
| Source regression | Exact test totals, fail/skip and test environment. RC6 actual Windows 361/361, zero fail/skip, including real independent Python XMODEM peers and Pug/Angular compilation. |
| Native Windows build | Locked native dependencies, app identity, setup and portable artifacts. RC6 actual Windows x64 native rebuild, webpack, prepackage and unsigned build passed. |
| Production startup | Normal Angular bootstrap, visible actual DOM, no safe-mode fallback, alive window, no bootstrap/renderer failure. RC6 actual normal workbench and SSH/serial GUI passed. |
| Integrity | Original artifact SHA-256, independent member manifest, safe archive paths, x64 runtime/native modules, exact license notices. RC6 package/member SHA checks and 11-role evidence binding passed. Complete release inventory remains open below. |
| Identity isolation | Independent title, shortcuts, icon/protocol/AUMID; config and credential separation; no old Tabby/Terminus install, registry or profile modifications. RC6 actual CI isolation and co-existence passed. |
| Installer/portable | Clean install/start/uninstall and independent portable state; no unintended overwrite. RC6 actual Windows CI installer/portable gates passed. Separate hands-on Windows 10 and Windows 11 systems still require verification. |
| Workbench UI | DPI 100/125/200%, light/dark, tabs/splits/sidebar, current session/connection, keyboard/right-click/IME. RC6 real UI, 1280/800 CSS widths, persisted tree and QuickBar, real restart verified; complete DPI/platform matrix remains open. |
| Physical serial | Dedicated, known-safe real adapter pair; RX/TX byte accuracy, reconnect/unplug, text/HEX, no duplicate COM lease. RC6 native enumeration and synthetic GUI passed, physical PL2303/CH340/UART remains open. Never open an identified production recorder merely to test. |
| XMODEM | Independent peer, known payload/hash/padding, cancellation/recovery. RC6 Windows software peer CRC/checksum and CAN passed. Authorized real U-Boot receiver and electrical interface remain open; never implicitly send flash commands. |
| Logging | Raw-byte integrity, timestamped text, local-midnight and size rotation without reconnect, storage errors, close/flush. RC6 source/temporary-file checks and actual packaged SSH RX/flush passed. Physical serial and real continuous 24-hour test remain open; system default log viewer association unverified. |
| SSH | Authorized local fixture, fingerprints, password/RSA/agent decisions, cancellation, reconnect, echo, file transfer and working-directory behavior. RC6 actual six-case synthetic RSA UI, local SSH/SFTP and strict reconnect passed; real user server acceptance remains open. |
| SFTP completion | Wait for actual completion incl. empty file, cancellation and partial failures, no clobber, verify bytes. RC6 actual synthetic peer gates passed; remote CLOSE error injection was not performed. |
| Distribution | Complete dependency/component/license inventory, source obligations and required notices; independent support/release destinations; signing status and remaining limitations disclosed. RC6 candidate retains Tabby MIT and relevant Clink/Electron/Chromium notices; formal distribution/licensing review and signing remain open. No proprietary WindTerm implementation or assets are included. |

## Candidate download

- [RC6 verified unsigned Windows x64 artifact](https://github.com/CoderLeoX/WindDeck/actions/runs/52418588910/artifacts/18100093781)
- [Actual verified evidence scope and file hashes](RC6-VALIDATION.md)
- [Source provenance](SOURCE-PROVENANCE.md)
- [Third-party notices](../THIRD-PARTY-NOTICES.md)

This is a candidate artifact, not an automatically published GitHub Release.
GitHub Actions artifacts expire. Prefer an isolated portable directory and
verify its SHA-256 before testing.

## Formal release decision

1. Review candidate source and documentation against the exact frozen product
   tree. Do not merge temporary validation-only branches or package test
   overlays into the product branch as feature changes.
2. Complete the explicitly outstanding hardware/platform/manual gates for the
   scope being claimed. Record any exclusions rather than labeling them
   passed. Run further integrated tests if product code changes.
3. Verify distribution components and licensing obligations, decide signing,
   preserve reproducible SHA-256 and final evidence, and obtain maintainer
   approval for a public tag/release.
4. Document exactly which source commit and candidate were built and tested.
   A documentation-only update must not be presented as a new binary build.
