# WindDeck RC27 validation (Windows x64)

RC27 is an unsigned engineering candidate, not a signed stable release or hardware certification. It adds explicit single-file YMODEM receive (CRC) with a user-chosen local destination, default-Cancel confirmation, no-clobber atomic completion, bounded length/time and protocol drain isolation. It retains the practical WindTerm-inspired workbench rather than claiming complete parity.

## Frozen identity and artifact

- Product commit `a5087d805efca99e8757aa29544eb40f909afea2`, tree `49fbd557f763f5831504f6e70b55a5eb05e7f361`, functional projection 1,093 mode/blob/path entries SHA-256 `fd276b050d8cc4aeefac9eb393203dc6d69d9021f047e56f3bfd27da348af008`.
- Independent CI `17fbb8729fab0d38f347130f7895ef5573c66192`, tree `b840be3a8824052718452a33922ea0db64c8edec`, [build 53062240254](https://github.com/CoderLeoX/WindDeck/actions/runs/53062240254) official success.
- [Candidate archive 18371650584](https://github.com/CoderLeoX/WindDeck/actions/runs/53062240254/artifacts/18371650584), 356,094,041 bytes, SHA-256 `271f4251a2c5ee1fff8d18d302cfe02643ff55f91eecbb43c7be423162478d34`.
- [Source evidence 18371800037](https://github.com/CoderLeoX/WindDeck/actions/runs/53062240254/artifacts/18371800037), 102,050 bytes, SHA-256 `e1aec6507a128e8e5f0291c04826626c056357b595aa5247d021c44a78b418a3`.
- Immutable native release binding SHA-256 `e3455cda10c60fe107551bb9903f0a7d563499dff4c298d438e63eb971a060fd`.

| Exact candidate member | Bytes | SHA-256 |
|---|---:|---|
| winddeck-0.1.0-rc.27-setup-x64.exe | 169,940,902 | `c41e79f1b191d97386a2c73b7021f0a597f6ce8fc1ba225aad4b7055cc1e41b2` |
| winddeck-0.1.0-rc.27-portable-x64-with-crt.zip | 186,785,524 | `d36d372e4126bd80506c80c531d46bd8dbcea4d0a42c41f144e6d6560d000bd4` |

All six SHA256SUMS candidate members were checked against actual bytes. The portable contains the required CRT and the bundled SelectorService metadata guard (Injector + NgbModal, no eager HotkeysService dependency).

## Source and Windows browser regression

- 705/705 TAP source cases, 2/2 capture-health checks, 16 real Windows Chromium/JIT groups; no skipped or failed case; 74 evidence files independently audited.
- Independent Linux complete serial regression 236/236, including real independent GNU sb PTY receive, and 18/18 YMODEM receiver protocol cases. Independent held-final-drain/cancel/recorder and cross-feature browser challenges passed. Windows eligible candidate test group 212/212; the seven Linux-only native registrations (three preexisting, four YMODEM/GNU sb) are covered by the separate Linux regression, not claimed as Windows tests.
- Actual Windows receiver JIT 25 trusted events, actual Angular/Pug and producer transfer controller, default Cancel, stale away/back and active cancellation, no unarmed TX; exact local bytes [0,4,24,255,26]. New serial workbench fit verified at 1280x762, 1024x762, 800x762 and 800x600.
- Initial [build 53060330207](https://github.com/CoderLeoX/WindDeck/actions/runs/53060330207) failed one test assertion before handshake because the test used the noncanonical temporary-directory alias rather than the real selected path. The unchanged product canonicalizes the selected parent. Two independent Node22.24 exact-source reproductions with a directory alias confirmed the same stack; exact full displayed canonical destination field comparison passed and retained all original actual wire, file and no-overwrite assertions. The successful retry changed only CI fixture overlay; frozen product was unchanged.

## Same-package native acceptance

All 22 distinct actual native gates officially passed with the same immutable package/source binding; 22/22 evidence archives independently verified for SHA-256 and exact source/package binding. Actual installation and real portable startup were completed before dependent/native fan-out.

| Workflow | Actual gates | Result |
|---|---:|---|
| [Legacy 53065345512](https://github.com/CoderLeoX/WindDeck/actions/runs/53065345512) | 15 | PASS |
| [Connection/address 53065809971](https://github.com/CoderLeoX/WindDeck/actions/runs/53065809971) | 3 | PASS |
| [SFTP 53065792620](https://github.com/CoderLeoX/WindDeck/actions/runs/53065792620) | 1 | PASS |
| [Native recording 53065846424](https://github.com/CoderLeoX/WindDeck/actions/runs/53065846424) | 1 | PASS |
| [Native serial retry 53068006790](https://github.com/CoderLeoX/WindDeck/actions/runs/53068006790) | 1 | PASS (same package; only failed serial job retried; already green recording explicitly skipped) |
| [Workbench 53065829293](https://github.com/CoderLeoX/WindDeck/actions/runs/53065829293) | 1 | PASS (83/83 real GUI checks, layoutErrors=0) |

The first native serial attempt of 53065846424 passed old X/Y upload, X receive, Ctrl+C and YRX unarmed/held-key/real file chooser cases, but the test required a shorter endpoint text than the exact owned native dialog actually showed; endpoint=false, prompt and full destination true, no protocol started. Diagnostic artifact 18371289190, 4,196,912 bytes, SHA-256 `b45b44f1699dd2842e1369341c8a09a8217fbae532440ec0da6ce582641ef6d8` retained. The isolated fixture correction matches the complete `Session: Serial open port: COM296 at 115200 baud` field exactly and rejects conflicting/incorrect fields; no owner, default-Cancel, complete canonical destination or product changes. Only the serial gate was retried. All 21 prior green gates were retained.

### New native YMODEM receive exact proof

- Final archive [18373150326](https://github.com/CoderLeoX/WindDeck/actions/runs/53068006790/artifacts/18373150326), 4,268,065 bytes, SHA-256 `80d86fa3b53ebad186446f823763cabd038a26ecad1be39fdcceebe605319bde`. Independently revalidated by integration and serial owners.
- 12/12 actual YRX checks; 17 actual process-owned native dialog actions (8 selected file destinations, 7 explicit Receive, 1 chooser cancel, 1 default confirmation Cancel), exact confirmed endpoint/path/cap/default Cancel, five synthetic COM296 opens at 115200.
- Independent Python CRC peer, exact received 1,025-byte file SHA-256 `6f3ffe215809bd9f15d621207f962185c1f3a44eafe9114e1ebb4bdd45d6c18b`; exact decimal control sequence [67,6,67,21,6,6,21,6,67,6]. CRC retry, atomic destination race no-overwrite and overcap only initial C proven.
- Cancel button, Ctrl+C, held final-ACK drain error, and late binary cases avoid committing a file or producing extra TX, quarantine exact late bytes (20/20,20/20,151/151), all native resources released. Unarmed 23/23 bytes, only intentional ordinary [13], no unexpected TX or faults.
- Ordinary log RAW exactly 31 bytes SHA-256 `fb71ebb970b1e62dbf85a87bc59f4e6baf5996d1040fc681dd5c421be10019b4`, exact text SHA-256 `093000a482b5b4c5f3719c64bb138ed8d193d789408d9f2d05340d83b0fb3ecc`, 534 protocol bytes excluded, layout errors 0, cleanup 8/8. This is the actual packaged Windows application against isolated synthetic native serial boundaries, not physical UART.
- The inherited 83/83 actual Workbench checks preserve safe CDK tab gestures, log-tail native CJK Find/copy/refresh/rotation, QuickBar removal and restart persistence, persistent Mark, saved layouts, keyboard routing, independent exact target/no unintended TX.

### Independent native archive SHA-256 (all 22)

| Run | Artifact | Bytes | SHA-256 |
|---:|---|---:|---|
| 53065345512 | [18372190244](https://github.com/CoderLeoX/WindDeck/actions/runs/53065345512/artifacts/18372190244) | 85,573 | `6455409fa16183270a6627bc3a5f879727723fd7f4c40aa5db448a6116a5ccf2` |
| 53065345512 | [18371885712](https://github.com/CoderLeoX/WindDeck/actions/runs/53065345512/artifacts/18371885712) | 134,762 | `3246a9681cd754e347966bf539328c5cc4dc626ffea03870c3fdcbea37dd5b91` |
| 53065345512 | [18371770943](https://github.com/CoderLeoX/WindDeck/actions/runs/53065345512/artifacts/18371770943) | 2,290 | `3c2b591d49f7fa1ae95e80f81a727e0b26cd9471fb5b9e658908302af50ad69f` |
| 53065345512 | [18371621331](https://github.com/CoderLeoX/WindDeck/actions/runs/53065345512/artifacts/18371621331) | 2,254 | `5e64b118436733f687cecabcf3af9ca7376bd00410cf353a5595521d0e91e9db` |
| 53065345512 | [18371581987](https://github.com/CoderLeoX/WindDeck/actions/runs/53065345512/artifacts/18371581987) | 2,622,678 | `3f11576c0c27b6d1d0499e7183a08fd2faa247a474e2eef6563124b0e23dfbf3` |
| 53065345512 | [18371551436](https://github.com/CoderLeoX/WindDeck/actions/runs/53065345512/artifacts/18371551436) | 85,272 | `dc98122855990f789918c62038e2efbd80767f9a9163d1ff789e7ef1b22016e2` |
| 53065345512 | [18371442989](https://github.com/CoderLeoX/WindDeck/actions/runs/53065345512/artifacts/18371442989) | 85,424 | `299f7c9f4e3af6c7bcd07612866b026eb9c7e6d48265d5f3f7e0599704d92b59` |
| 53065345512 | [18371417158](https://github.com/CoderLeoX/WindDeck/actions/runs/53065345512/artifacts/18371417158) | 1,700,943 | `160ce49a7887986e58a70622b75de97aabce8d31952e553df5b51e9212916278` |
| 53065345512 | [18371397159](https://github.com/CoderLeoX/WindDeck/actions/runs/53065345512/artifacts/18371397159) | 1,098,021 | `16fec604ff486145d03bb3f4f8f89cbd84424bf30ba557a7d5afb88207e4c63e` |
| 53065345512 | [18371244059](https://github.com/CoderLeoX/WindDeck/actions/runs/53065345512/artifacts/18371244059) | 90,517 | `0ee5d7b668249d5c4d99e7dafb67bce2bd00b53d803b9cd56fafc18f51f13c14` |
| 53065345512 | [18371222069](https://github.com/CoderLeoX/WindDeck/actions/runs/53065345512/artifacts/18371222069) | 1,563,590 | `af57fd50cb8a464d8dee4a37c6dc294fd86eb0e5f71b7cd6470e7809419c1b13` |
| 53065345512 | [18371191878](https://github.com/CoderLeoX/WindDeck/actions/runs/53065345512/artifacts/18371191878) | 1,200,865 | `4f4f3b08c582cea93d122b4c58aad649a0e6e915a940cbe3258896bfb8063565` |
| 53065345512 | [18370893258](https://github.com/CoderLeoX/WindDeck/actions/runs/53065345512/artifacts/18370893258) | 2,071 | `065cbea7e10c256881e27c19a5a241e4176c687a5fb42cb485f982a82e826eb2` |
| 53065345512 | [18370867703](https://github.com/CoderLeoX/WindDeck/actions/runs/53065345512/artifacts/18370867703) | 1,700,280 | `319a2a508031f5e93f9d6f71789b52fc36388afce3c122edeffa503ba149a1f6` |
| 53065345512 | [18370628117](https://github.com/CoderLeoX/WindDeck/actions/runs/53065345512/artifacts/18370628117) | 84,892 | `518c3d03bf43eb0831c6ad60c8422ba4cea208471be5811cbe6307ed32afad37` |
| 53065809971 | [18371950756](https://github.com/CoderLeoX/WindDeck/actions/runs/53065809971/artifacts/18371950756) | 199,042 | `a8a344709765874caa095b42e919392b166b2bf87fbde27529df254ccd5d44cb` |
| 53065809971 | [18371890992](https://github.com/CoderLeoX/WindDeck/actions/runs/53065809971/artifacts/18371890992) | 2,613,514 | `bdca38ff2a656a0af852d045bec920216bd2746422288ff2c504e5e7f8302270` |
| 53065809971 | [18370882836](https://github.com/CoderLeoX/WindDeck/actions/runs/53065809971/artifacts/18370882836) | 109,898 | `e082012521436cdbd50703c2bc09f84b545a5bb7e99fc6364e4a56e9e580a30d` |
| 53065792620 | [18370957490](https://github.com/CoderLeoX/WindDeck/actions/runs/53065792620/artifacts/18370957490) | 150,736 | `2787f4bf38343c323e7761d727c11beb93c1e15041dd686a1fcac31db5e3dee1` |
| 53065846424 | [18371088516](https://github.com/CoderLeoX/WindDeck/actions/runs/53065846424/artifacts/18371088516) | 1,918,205 | `4222ce1e27f452467b3d4a664409bf8ba68cd5447c7f73d8c3f4c032a49162ef` |
| 53065829293 | [18372580346](https://github.com/CoderLeoX/WindDeck/actions/runs/53065829293/artifacts/18372580346) | 4,739,757 | `e29ebfa14d802d4cc7e1623e407335b5df90310c9468df5b482c1fe284d4a11b` |
| 53068006790 | [18373150326](https://github.com/CoderLeoX/WindDeck/actions/runs/53068006790/artifacts/18373150326) | 4,268,065 | `80d86fa3b53ebad186446f823763cabd038a26ecad1be39fdcceebe605319bde` |

## Long-duration logging and remaining real-world gates

The separate [actual UTC-midnight RC25 30-minute COM293 soak](RC25-MIDNIGHT-SOAK.md) is preserved. It verified 14,327 exact 512-byte frames, 7,335,424 RAW bytes, 7,808,215 timestamped text bytes, 22/22 exact file hashes, UTC date transition in 127ms, 14 old-day files frozen and new-date growth, same writer on reconnect, 33 zero-TX checkpoints, Stop freeze and handles released. The RC27 ordinary logging writer logic is unchanged; this long-soak proof remains scoped to the exact RC25 package. It is not a physical UART or Beijing-local-time test. Prior RC24 long serial and RC19 long SSH evidence remain in their corresponding validation records.

Physical UART/USB bridge/hotplug, real U-Boot interoperability, user-owned SSH endpoints, Windows 10 and complete DPI/platform matrices remain open. RX timeline and persisted-tail views are not a physical screen-line timestamp gutter. YMODEM batch receiver and manual ZMODEM are not included. Automatic inherited ZMODEM remains intentionally disabled to prevent unauthorized protocol TX. No stable/signed release, complete parity, supported Linux/macOS binary or hardware certification is implied.
