# WindDeck release checklist

## Versioning

WindDeck uses its own version series. Proposed first independent pre-release:
`0.1.0-rc.1` (Git tag `v0.1.0-rc.1`), subject to the maintainer choosing
the actual release commit and confirming that version metadata is consistent.
An ordinary stable `0.1.0` must not be published before its acceptance gates.

Do not publish the preceding Tabby-derived nightly or patch checkpoint as a
WindDeck release. Artifact filenames, embedded application metadata, About
version, source tag and release notes must all match the independent release.

## Candidate gates

| Gate | Required evidence |
|---|---|
| Source provenance | Full source tree and exact release commit/tag; no proprietary assets, credentials or company logs; root and app lockfiles reproducible. |
| Source regression | Exact test totals, failures/skips, test environment, new feature tests; do not reuse old candidate totals as new-package results. |
| Native Windows build | Locked dependency/native binary build, exact app identity, nonempty setup and portable artifacts, build/packaging logs. |
| Production startup | Normal-mode Angular bootstrap marker, visible UI controls and actual renderer DOM, alive window, no safe-mode fallback or bootstrap failure. Inspect complete logs. |
| Integrity | Independent artifact SHA-256, manifest and ZIP CRC; x64 executable/runtime/serial/SSH/PTY module presence; exact license notices and source references. |
| Identity isolation | WindDeck title, shortcut, icon, protocol and AUMID; isolated profile data and SSH credential namespace; no old Tabby install, registry or profile modifications in a disposable same-account fixture. |
| Installer/portable | Windows 10 and 11 x64 clean install, startup, uninstall, portable state and explicit settings persistence; no unexpected app overwrite. |
| Workbench UI | DPI 100/125/200%, light/dark, tabs/splits/sidebar, active-session navigation and status correctness, keyboard/right-click behavior. |
| Physical serial | Dedicated adapter and simulated/real serial peer; reconnect, unplug, text/HEX, exact bytes, optional CH340 recovery, no duplicate COM lease. |
| XMODEM | Independent peer plus authorized real U-Boot receiver, exact file hash/size with documented padding, cancellation and recovery; never implicitly send flash commands. |
| Logging | Raw-byte integrity, optional text, local-midnight rotation without reconnecting, close/flush/storage faults, real continuous test. |
| SSH | Authorized/local fixture, password/key/fingerprint/reconnect, explicit profile persistence, transfer and working-directory behavior when claimed. |
| Distribution | Complete notices; independent support/release destinations; signing status and remaining limitations disclosed; no upstream analytics/showcase/updates implied. |

## Known pre-release evidence (do not overstate)

- Earlier fixed Tabby-derived engineering baseline: 141 cloud tests,
  168 Windows CI checks and real normal-renderer smoke, artifact integrity
  independently checked.
- Separate WindDeck identity-only source candidate: 153/153 software tests,
  tree `c48dce6a916e47f919c0f645039f8731dd4d5202`.
- Initial full-source snapshot: repository links updated; focused identity tests re-run (12/12), see [source provenance](SOURCE-PROVENANCE.md).
- Neither count is a substitute for the exact, later independent WindDeck
  full-source package gate or native Win10/11/hardware acceptance.

For a pre-release, publish an explicit tested/not-tested table and warn
users about unsigned binaries. List artifact SHA-256 hashes and the
corresponding source commit. If a hardware or GUI gate is not done,
state the limitation rather than labeling it passed.
