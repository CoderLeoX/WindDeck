# WindDeck RC6 validation

**Candidate:** `0.1.0-rc.6`, Windows x64, unsigned.
**Result:** 361/361 actual Windows source regression tests and 11/11 actual
Windows package acceptance roles passed. The final aggregation independently
verified all evidence against the same immutable original candidate package.
This is software/package acceptance, not physical serial certification or a
stable release.

## Exact tested source and packages

- [Source commit](https://github.com/CoderLeoX/WindDeck/tree/a78df4f22825af9712ae9be6c3a4378f7e0ae750):
  `a78df4f22825af9712ae9be6c3a4378f7e0ae750`
- Source Git tree: `fc7e47096e6ac34a21a5713c2f49c0059c3bf0a2`
- Original package artifact: 18101490390, SHA-256
  `fff0a7b0064d51b68d2bac3016152cff14d0c34e2ab04ab7581a3d68bb6289ac`
- [Verified candidate package artifact 18100093781](https://github.com/CoderLeoX/WindDeck/actions/runs/52418588910/artifacts/18100093781),
  354,957,687 bytes. Re-archived ZIP SHA-256
  `0146688593380fb2c56ebc2b1d130e3c50796d355fab32603467dc4b9ec513f0`.
  Its three package/manifest members and license files derive from the same
  original candidate. The final aggregation did not rebuild the software.

| File | Bytes | SHA-256 |
|---|---:|---|
| `winddeck-0.1.0-rc.6-setup-x64.exe` | 169,402,305 | `0f9f7b47236564396752a35d21f634af1b4caedd9152331206e23eed3350db83` |
| `winddeck-0.1.0-rc.6-portable-x64-with-crt.zip` | 186,159,436 | `922f5288ff53f2796ccd6470cb89f6111581cb528ebc84e785136c575b35e11b` |

The archive includes SHA256SUMS and license/notices. Use a fresh independent
portable `data-winddeck` directory or the independent installer, and verify
SHA-256 before running. GitHub Actions artifacts are time limited.

## Actual verified behavior

| User-facing area | Evidence |
|---|---|
| Workbench and QuickBar | Actual normal-mode Windows renderer; visible 1280 and 800 CSS-pixel layouts; real command confirmation/cancel, command echo, persistent editor across real restart; zero layout exceptions. |
| Session tree | Actual direct creation/cancel, group hierarchy, native context menu, endpoint/folder search, IME/Enter handling, narrow restore and new-process persistence. |
| SSH | Actual isolated localhost PTY and bidirectional renderer echo. Six GUI RSA scenarios: explicit one-time RSA SHA2-512 key after trusted host fingerprint, default no local identity/password fallback, agent unavailable, cancel, host rejection and disabled verification without local identity offer. No automatic private-key scan. |
| Serial | Packaged native Windows enumeration (one port on runner); actual profile GUI with synthetic deny-only opens, per-connection COM/baud values, 8N1 defaults, cancel and error display, unchanged saved Ask profile. No physical serial open or RX/TX claim. |
| XMODEM | Independent Windows receiver under synthetic transport: CRC 32,905 bytes, checksum 513 bytes and actual CAN cancellation, exact payload/log-byte assertions. |
| Logging | Actual packaged SSH RX/raw/text logging, proper close and handles released, TX-only/password absent. Source regression includes local date/size rotation and error behavior. |
| SFTP | Actual local synthetic SSH peer: two shells with strict fingerprint re-verification, bidirectional 135,789/301,031-byte copies with SHA-256, cancel and no-clobber. Empty-file completion, pending final block cancellation, 32-byte partial failure and preserved collision checked in real GUI. |
| NSIS / portable | Actual unsigned setup install/uninstall and independently isolated old-terminal co-existence on a Windows CI runner. |

### Evidence links

- [Actual Windows source/build run 52414833685](https://github.com/CoderLeoX/WindDeck/actions/runs/52414833685)
- [Actual package acceptance 52417147914](https://github.com/CoderLeoX/WindDeck/actions/runs/52417147914)
- [Exact same-package RSA native-picker retry 52417766392](https://github.com/CoderLeoX/WindDeck/actions/runs/52417766392)
- [Exact same-package SFTP/session-tree retry 52418104381](https://github.com/CoderLeoX/WindDeck/actions/runs/52418104381)
- [Final independent aggregation 52418588910](https://github.com/CoderLeoX/WindDeck/actions/runs/52418588910)
- [Final validation evidence artifact 18099914177](https://github.com/CoderLeoX/WindDeck/actions/runs/52418588910/artifacts/18099914177)

Earlier failed fixture runs are retained rather than treated as success.
The Windows pipe-reading test harness, actual native picker control
identification and asynchronous DOM wait conditions were corrected in
validation-only branches. The final candidate product source and all member
hashes stayed fixed across these package retries.

## Behavior inspiration and maintenance boundaries

WindTerm is a reference for user-visible terminal workbench interaction:
session trees, direct command groups, persistent logging, serial parameters
and dual-pane workflow. Public documentation and tool-assisted behavior
analysis (including REA) help identify the target behavior and formulate
acceptance checks. Implementations use WindDeck/Tabby source and independently
licensed components, not copied closed code or proprietary artwork.
The original [MIT license](../LICENSE), [notices](../NOTICE.md), and
[third-party component notes](../THIRD-PARTY-NOTICES.md) remain in place.

## Still open

- Hands-on Windows 10/11 validation in the intended use environment, actual
  user SSH endpoints, physical USB-UART RX/TX, USB hotplug, and real U-Boot
  transfer.
- Actual continuous 24-hour physical recording and complete platform/DPI
  matrix; system default log viewer association.
- Remote SFTP CLOSE error injection (the delayed successful CLOSE was tested).
- Code signing, complete formal release dependency/license inventory and
  distribution review; maintainer approval of the release tag.

A later docs-only commit records these results; the binary provenance remains
the exact frozen source commit above, not the newer documentation commit.
