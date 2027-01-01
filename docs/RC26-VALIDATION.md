# WindDeck RC26 validation (Windows x64)

RC26 is an unsigned engineering candidate, not a formal signed release or hardware certification. The exact package was accepted through actual isolated Windows CI with synthetic peers and user-visible operations. The goal is familiar practical WindTerm-style workflow, not a claim of complete feature or interaction parity.

## Frozen identity and artifact

- Product commit: `749c2703dda0b512201f114c3fcb704ea771cc49`, tree `f7544d2c34034d35fdfc0cd63317b998a4137fc0`.
- Functional source projection: 1,088 mode/blob/path entries, SHA-256 `e857a8908102c82d453b1612a1e8b1a34405eefa948d3122a84726aab50c2d8f`.
- Exact independent CI commit `46ec37f60c178bea90d9ab085bb43fe830412e0a`, tree `311ea4ded8c5c274ed43e080f50bc6853f1d46c1`; [build run 53054011492](https://github.com/CoderLeoX/WindDeck/actions/runs/53054011492), official success.
- [Candidate archive 18367801771](https://github.com/CoderLeoX/WindDeck/actions/runs/53054011492/artifacts/18367801771), 356,030,845 bytes, SHA-256 `e754a9a6298aac73bdaea7640a3b663c700b96dbc8ad3529319b22ac0cacf219`.
- [Source evidence 18367262125](https://github.com/CoderLeoX/WindDeck/actions/runs/53054011492/artifacts/18367262125), 95,938 bytes, SHA-256 `f6767ca0df141b0b4754a60da1e11c2e3e827a5f26a1f73c16e02f66e52a0c39`.
- Immutable native binding SHA-256 `9657044a0df1fa5fd2ebd9500c2d68d8a118f77f37d0f5a72988da2a7ec39045`, tying every gate to that exact candidate and source evidence.

| Exact candidate member | Bytes | SHA-256 |
|---|---:|---|
| winddeck-0.1.0-rc.26-setup-x64.exe | 169,910,414 | `ff0119c160e1ce2a30ba9ba6a1cc126861e40d6a43609d24f2e8f0291547ea97` |
| winddeck-0.1.0-rc.26-portable-x64-with-crt.zip | 186,751,603 | `07b4e8289f3791f6bfeddcfd02491e25a2e468862c1c511435bb1cfb0a4a8fa0` |

The six candidate members in SHA256SUMS were independently checked against their actual bytes, including exact upstream MIT and bundled Clink notices. The packaged portable includes required CRT and real SelectorService module metadata (Injector + NgbModal; no eager HotkeysService dependency). RC26 was not published as a release tag.

## Source and actual Windows regression

- 669/669 exact TAP source cases, 2/2 capture-health checks, 14 real Windows Chromium/JIT groups, no skips/failures; independently audited 71 source evidence files.
- Same-strip Angular CDK drag actual pointer: valid inside drag changed order once; outside release changed none. Six stale cases (pin mutation, swap, close other, transient mutation/restore, object replacement, removal), pin boundary clamp, vertical ordering, and deliberate terminal positive control all passed.
- Persisted writer-owned 64 KiB text-log tail literal Find: 65,534-byte snapshot, 4,096 match cap, six explicit reads, native local copy, UTF-16 normalized selection, no unintended TX, query-edit p95 7.69 ms in the exact source fixture (not a physical device performance claim).
- Direct QuickBar Remove: 10 trusted source browser events over inherited 97 edit events, exact raw-config optimistic check, cancel/forced teardown/held keys no unintended TX, preserve unrelated command and explicitly empty group, exact reload persistence.

## Same-package native acceptance

All 22 distinct actual native gates officially passed against the identical immutable package; all 22 evidence archives were independently SHA-256 and source/binding checked. Startup was staged first: actual installed identity/coexistence and real portable renderer normal/isolated identities passed before dependent gates and additional fan-out.

| Workflow | Actual gates | Result |
|---|---:|---|
| [Legacy 53056920784](https://github.com/CoderLeoX/WindDeck/actions/runs/53056920784) | 15 | PASS |
| [Connection/address 53057319893](https://github.com/CoderLeoX/WindDeck/actions/runs/53057319893) | 3 | PASS |
| [SFTP keys 53057357891](https://github.com/CoderLeoX/WindDeck/actions/runs/53057357891) | 1 | PASS |
| [Native log and serial 53057378399](https://github.com/CoderLeoX/WindDeck/actions/runs/53057378399) | 2 | PASS (targeted recording job retry only after GitHub artifact finalize ECONNRESET; first actual test step passed) |
| [Workbench 53057336336](https://github.com/CoderLeoX/WindDeck/actions/runs/53057336336) | 1 | PASS: 83/83 real GUI checks, layoutErrors=0 |

Final Workbench evidence independently confirmed:

- Seven genuine CDK pointer gestures, including horizontal/vertical reorder, outside release cancellation, same-slot no-op and two pinned boundary cases. Eleven exact persisted recovery orders, final roots [1,2,0], exact active peer unchanged, no new connections or unintended TX. The deliberate positive control sent only byte 0x76 to synthetic peer A22.
- Persisted log-tail Find actual native 65,534-byte bounded snapshot, 4,096+ cap, exact literal/case/wrap and CJK clipboard, explicit refresh/rotation clears query, three actual trusted held query-to-terminal events consumed locally, exact raw append/rotation, no unintended TX.
- Direct QuickBar Remove actual offline Cancel no save, right-click local draft, six trusted held-key events crossing to actual terminal consumed, explicit Save changes only intended command and no TX, read-only export exact survivor, native default Cancel and explicit intended survivor byte sequence ending 0x03 to one selected peer only, all other/previous peers untouched; actual process restart preserved deletion and offline survivor, no auto session.
- Inherited package-native synthetic serial XMODEM-1K upload, atomic no-clobber receive, single-file YMODEM upload, intelligent Ctrl+C held selected/no-selection and cancellation guards passed, no physical COM open/RX/TX tested.

### Independent archive SHA-256 (all 22)

| Run | Artifact | Bytes | SHA-256 |
|---:|---|---:|---|
| 53056920784 | [18368715069](https://github.com/CoderLeoX/WindDeck/actions/runs/53056920784/artifacts/18368715069) | 84,598 | `ea8a7e0b1e7094511d81c474180ea8ce430eda364955687cbc6fe17bae8d85cd` |
| 53056920784 | [18368515218](https://github.com/CoderLeoX/WindDeck/actions/runs/53056920784/artifacts/18368515218) | 89,273 | `8b978bbc504d192d8c6d0f4f0da150070c7c1c7f7d07d9053a50b4e53ccf4ca1` |
| 53056920784 | [18368515213](https://github.com/CoderLeoX/WindDeck/actions/runs/53056920784/artifacts/18368515213) | 85,286 | `e5600c31eb73608e4856c91dd0ee8c326410d0480101159e6330ab0e6b82f05c` |
| 53056920784 | [18368485717](https://github.com/CoderLeoX/WindDeck/actions/runs/53056920784/artifacts/18368485717) | 1,095,842 | `508febfd27d051e9a4f0bf02481fb89b4ac0af3111263d639cc142e23475ef6e` |
| 53056920784 | [18368440770](https://github.com/CoderLeoX/WindDeck/actions/runs/53056920784/artifacts/18368440770) | 133,222 | `9c05365120a3f9ecccff39f0d9830c63954495f9e915e39ffd31ccd42bf51a48` |
| 53056920784 | [18367913215](https://github.com/CoderLeoX/WindDeck/actions/runs/53056920784/artifacts/18367913215) | 1,553,890 | `6bc20c5b981bdce81b97d5fc1b01714a99acdd0b267254e65bf8d5b2b9a447e6` |
| 53056920784 | [18367792183](https://github.com/CoderLeoX/WindDeck/actions/runs/53056920784/artifacts/18367792183) | 2,071 | `6bcaba5917569baade13d026def30d14e1bb11d5b8402d7f70bbca4688555195` |
| 53056920784 | [18367582733](https://github.com/CoderLeoX/WindDeck/actions/runs/53056920784/artifacts/18367582733) | 2,254 | `dbf82c31a3a98e383c134924937b18c2f1a29ea9a02719033f4fce28415d0f3d` |
| 53056920784 | [18367409247](https://github.com/CoderLeoX/WindDeck/actions/runs/53056920784/artifacts/18367409247) | 1,199,428 | `a53bdeaed5b4a191a849c936aebc6fcfe854fe5016d55ac2da96c7a15ab3bd0f` |
| 53056920784 | [18367268415](https://github.com/CoderLeoX/WindDeck/actions/runs/53056920784/artifacts/18367268415) | 86,278 | `29ea66ebdae7f38f19aa35736249a8f00e7ebad0ed7e820bbfb25ed2ca3502fc` |
| 53056920784 | [18366909280](https://github.com/CoderLeoX/WindDeck/actions/runs/53056920784/artifacts/18366909280) | 85,486 | `b711af3e92821750967e3e4e216497a462f126f9860851e81d932995fb7e3373` |
| 53056920784 | [18366853843](https://github.com/CoderLeoX/WindDeck/actions/runs/53056920784/artifacts/18366853843) | 1,701,155 | `89d60b07d80313b4847c5630fa15c746ef41355a22d3f865310de2b3082c8083` |
| 53056920784 | [18366704133](https://github.com/CoderLeoX/WindDeck/actions/runs/53056920784/artifacts/18366704133) | 2,573,713 | `ee62a2d1cc5948e3b2ece2bdbe5759d164b6f7f59b8b53c544de4274c5da1c12` |
| 53056920784 | [18366649236](https://github.com/CoderLeoX/WindDeck/actions/runs/53056920784/artifacts/18366649236) | 1,701,207 | `a76ef6fdf5ef494cd1d6ab2247267630c496aabbdeef22c2af9df062922463d5` |
| 53056920784 | [18366159787](https://github.com/CoderLeoX/WindDeck/actions/runs/53056920784/artifacts/18366159787) | 2,288 | `4de859f1e260424db679a30debd1d8d6344168a52146d67fbbce8a29f3c202b9` |
| 53057319893 | [18368560183](https://github.com/CoderLeoX/WindDeck/actions/runs/53057319893/artifacts/18368560183) | 197,709 | `7ebf391a049b79aaeb719aff3e706a52e1aadc5798bf257e913aa4c07a74070f` |
| 53057319893 | [18368057513](https://github.com/CoderLeoX/WindDeck/actions/runs/53057319893/artifacts/18368057513) | 110,912 | `8236f79a998707b441e88ae44a947972ca89e492ad9d952da9937f42ea281367` |
| 53057319893 | [18367714004](https://github.com/CoderLeoX/WindDeck/actions/runs/53057319893/artifacts/18367714004) | 2,573,426 | `5d483bec19c9f75e387d244864196bac4afbd107f40d2072f30955dc72b68439` |
| 53057357891 | [18368435280](https://github.com/CoderLeoX/WindDeck/actions/runs/53057357891/artifacts/18368435280) | 157,237 | `0ac19916b47e4f221163cb3d6c58b779dab62ffab1d418f3027c3a84f5d3a48d` |
| 53057378399 | [18368086881](https://github.com/CoderLeoX/WindDeck/actions/runs/53057378399/artifacts/18368086881) | 3,993,743 | `6e8015d077b51598dd6d47df5a5387d018e0fc2a73bc67b20cbd1a330c8f3ed1` |
| 53057378399 | [18367962865](https://github.com/CoderLeoX/WindDeck/actions/runs/53057378399/artifacts/18367962865) | 1,912,338 | `f5cae201e92998987f2a704785cae3ebe17a83c1f6ed6ca6017e11628f9199cf` |
| 53057336336 | [18368198175](https://github.com/CoderLeoX/WindDeck/actions/runs/53057336336/artifacts/18368198175) | 4,771,980 | `6cb13d25655e6af41be14f79ceefb743145ed95805030d2e28d750a16fa63ecb` |

## Long-duration logging and remaining real-world gates

Separately, the exact prior RC24 package passed an actual native synthetic COM293 30-minute soak (run 53044264011, 1,800.042 s, 14,257 frames, 7,299,584 RAW bytes and 7,770,065 timestamped text bytes, exact per-file/per-generation hashes, same writer on reconnect, zero TX, Stop freezes files, all handles released). It did not cross midnight. An earlier long SSH attempt did not complete a natural-midnight soak because of runner resource-sampling timeout; no recorded-byte loss was observed in the actual partial trace. A separate strict actual UTC-midnight RC25 COM293 run [53056667968](https://github.com/CoderLeoX/WindDeck/actions/runs/53056667968) subsequently passed its actual 30-minute soak and independent archive replay. Recorded 14,327 exact 512-byte frames (7,335,424 RAW bytes; 7,808,215 timestamped text bytes), real UTC date transition 2026-12-31 23:59:59.924 to 2027-01-01 00:00:00.051, 22/22 file hashes, all14 old-day files frozen across 12 after-midnight checkpoints, 33 zero-TX checkpoints, same-writer reconnect, Stop exclusion/freeze and all handles released. See [RC25-MIDNIGHT-SOAK.md](RC25-MIDNIGHT-SOAK.md) for exact package scope and supporting artifact. RC26 changes the log-tail reader, not the underlying recording writer. This is evidence on the exact RC25 package, not a physical UART or Beijing-local-time test.

Physical UART/USB bridge/hotplug, user-owned SSH targets, Windows 10 and complete DPI/platform acceptance remain open. No physical terminal screen-line timestamp gutter (bounded logical RX records and persisted tail are distinct). YMODEM receive and manual ZMODEM are not included in this RC26 package. Automatic inherited ZMODEM remains intentionally disabled to prevent unauthorized protocol TX.

The package is an unsigned Windows x64 engineering candidate for isolated evaluation. No stable release, complete interaction parity, supported Linux/macOS binary, hardware certification, or complete licensing assessment implied.
