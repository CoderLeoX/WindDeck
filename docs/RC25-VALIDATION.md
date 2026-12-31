# RC25 exact verification

All **22/22 actual same-package Windows acceptance gates** passed, including
**78/78 Workbench native checks**. Each accepted archive was independently
SHA-256 checked and matched the exact immutable RC25 package/source binding.

## Exact source and packages

- Product: [8c800f7d2334a58cf1a84ff6a79a7293732051a0](https://github.com/CoderLeoX/WindDeck/tree/8c800f7d2334a58cf1a84ff6a79a7293732051a0); source tree `71f7c10b5b2f890f09dacf71b0920bb153b89689`.
- Functional projection: 1084 tracked mode/blob/path records,
  SHA256 `475cddaa921789bb429f02a0dbe611112d271ef1d9e1a99f5c8031f7480939a2`.
- Build CI: `af02ea97d8f8d678f2627350790327a66efbaed0`,
  [Windows build 53046088920](https://github.com/CoderLeoX/WindDeck/actions/runs/53046088920).
- Source evidence: [18364052770](https://github.com/CoderLeoX/WindDeck/actions/runs/53046088920/artifacts/18364052770),
  94,687 bytes; SHA256 `6baddcc420e7e4eccc7eccfcf68d0c29161f1fbe872123095039243ab8303911`.
- Candidate archive: [18364586179](https://github.com/CoderLeoX/WindDeck/actions/runs/53046088920/artifacts/18364586179),
  355,996,140 bytes; SHA256 `8dd9bf660061d8b01cd756c677148978cad648c5b1b9670a043735c613d66ecc`.
- Exact native release binding: `1a05d68bd49b85a8d338230c65ba37279731e5e89aa6bf50de023def7f653b23`.

| Package | Bytes | SHA-256 |
|---|---:|---|
| `winddeck-0.1.0-rc.25-setup-x64.exe` | 169893484 | `f92bafd83921e6a64ffe170f5847d7b70588780db6a24b6d819c9c6f9af10ca2` |
| `winddeck-0.1.0-rc.25-portable-x64-with-crt.zip` | 186733415 | `a7b1da7b9a848dbcc670bc8053414e1f4cd4d921d070e41ff766547d2409241a` |

Independent SHA verification covered the complete candidate archive,
installer, portable archive, manifest, bundled CRT and license/notice files.
This unsigned Windows x64 engineering candidate does not have a formal release
or remote version tag.

## Source and Windows JIT gates

668/668 top-level TAP tests, 2/2 capture-health model/lifecycle gates and 12
actual Windows Chromium/JIT groups passed. New exact groups:
- Session Navigator: folder/sibling-level/protocol/all scope, 200 displayed
  rows maximum, exact live Focus/saved Locate, no hidden/filtered Locate,
  held local keys/cancel/forced close do not leak TX, deliberate terminal
  input still works.
- RX record Find: local literal query, case switch, bounded immutable snapshot,
  actual whole timestamped record copy, cyclic previous/next, explicit Refresh,
  1024 retained records only, independent pane/generation, held printable
  and cross-key focus safeguards, no unintended TX. Actual Windows Find p95
  7.92 ms over 1024 records / 177,227 UTF-16 units.
- QuickBar single-command edit: explicit right-click/pencil, offline saved
  command modification, draft cancel/save, stale identity rejection, held
  opener/local keys suppressed, only explicit confirmed send writes to the
  selected peer. Actual Windows JIT 97 trusted events and only the deliberate
  echo NEW + CR bytes, other peer empty.

Actual packed SelectorService metadata excludes eager HotkeysService and
retains Injector/NgbModal; this preserves the RC24 startup fix.

Earlier same-source CI attempts failed only strict fixture conditions:
[53043048085](https://github.com/CoderLeoX/WindDeck/actions/runs/53043048085)
mistakenly expected 115 instead of actual 113/113 top-level TAP in the
next-enhancements group; [53044404240](https://github.com/CoderLeoX/WindDeck/actions/runs/53044404240)
used an outdated address focus test mock. The corrected mock retained all
old assertions and separately verified visible/hidden Navigator/editor
ownership. Product source/tree remained identical.

## Native Windows exact package acceptance

- [Legacy 15](https://github.com/CoderLeoX/WindDeck/actions/runs/53048825705):
  actual independent portable GUI and installer co-existence first; remaining
  13 gated on both. All passed.
- [Pane/address 3](https://github.com/CoderLeoX/WindDeck/actions/runs/53049193332): passed.
- [SFTP keyboard 1](https://github.com/CoderLeoX/WindDeck/actions/runs/53049211041): passed.
- [Native serial/log 2](https://github.com/CoderLeoX/WindDeck/actions/runs/53049242176):
  passed, including synthetic COM293 intelligent Ctrl+C, XMODEM receive
  and YMODEM upload independent CRC, explicit cancellation, RAW/text/native Log.
- [Workbench](https://github.com/CoderLeoX/WindDeck/actions/runs/53049226984):
  passed, 78/78 exact native interaction flags, layoutErrors=0.
  The real Navigator displayed 200 of 211 matching sessions (folder 3,
  level 211, protocol 210); it located exact saved SSH and serial profiles
  without connecting, focused exact live B peer, preserved filter and hidden
  state, and sent only one deliberate terminal byte 0x76. RX Find retained
  1024 matches and refreshed to 1023 after new input; 10 case-switch and
  five Enter/Escape trusted events and a held printable guard verified zero
  unexpected TX and exact whole-record clipboard. Direct QuickBar Modify
  retained unrelated item, rejected held opener and outside-terminal repeat
  (six trusted events), persisted through actual process restart, and native
  default Cancel/explicit Send transmitted exactly 54 bytes (selected marker
  plus 0x03) to the intended peer only.

All accepted native archives were independently SHA-verified and their
embedded exact source/package/run binding matched the immutable candidate.
Full independent native archive list, each with exact candidate/source binding:

| Run | Artifact | Bytes | SHA-256 |
|---:|---:|---:|---|
| 53048825705 | [18365465058](https://github.com/CoderLeoX/WindDeck/actions/runs/53048825705/artifacts/18365465058) | 2254 | `b5060783cee4c6be10e85e72b63898f875c9fe43ea849f2cc653461121c81298` |
| 53048825705 | [18365280698](https://github.com/CoderLeoX/WindDeck/actions/runs/53048825705/artifacts/18365280698) | 1553702 | `16e98908e1732ccac4fff1c7d6b674b515106157d54d095bf37837c53026ac0c` |
| 53048825705 | [18365105469](https://github.com/CoderLeoX/WindDeck/actions/runs/53048825705/artifacts/18365105469) | 90943 | `373fc92d6a371fe6b39e06d3bf80fec0a09b684094567e2db9adbe1cba54d40a` |
| 53048825705 | [18365021475](https://github.com/CoderLeoX/WindDeck/actions/runs/53048825705/artifacts/18365021475) | 1097691 | `566b6efcef479948c53e03b4889654e713afa5c2b4746341ce88486f96816061` |
| 53048825705 | [18364785844](https://github.com/CoderLeoX/WindDeck/actions/runs/53048825705/artifacts/18364785844) | 2385 | `1ed08c2454c26f02d5b3fd7d42ef856128e2f672131c50f6d9e7e67d1c0153cc` |
| 53048825705 | [18364716295](https://github.com/CoderLeoX/WindDeck/actions/runs/53048825705/artifacts/18364716295) | 2554217 | `c75f1a3133f869b1ad902596014e4ce6464b41110ff27637276616ee3e95a87e` |
| 53048825705 | [18364671590](https://github.com/CoderLeoX/WindDeck/actions/runs/53048825705/artifacts/18364671590) | 84692 | `239d89eb4e890c7fdd4429eb75ebe466ed102c7b139c5de97f536d6e3eeca6c8` |
| 53048825705 | [18364652385](https://github.com/CoderLeoX/WindDeck/actions/runs/53048825705/artifacts/18364652385) | 84796 | `470b36abde852d8515188493f8e8f8af019a303a5588798ee466561234974a05` |
| 53048825705 | [18364521436](https://github.com/CoderLeoX/WindDeck/actions/runs/53048825705/artifacts/18364521436) | 1700935 | `585840d6465906b52ccc12bb1ac07b9e3a9f17dfac98835e40e3ed0d3f8538a0` |
| 53048825705 | [18364243797](https://github.com/CoderLeoX/WindDeck/actions/runs/53048825705/artifacts/18364243797) | 86045 | `8ab4ce3877b9c4b4add6d25fe24df200acad7fcc229dd10d329fdc01107ec86e` |
| 53048825705 | [18364169051](https://github.com/CoderLeoX/WindDeck/actions/runs/53048825705/artifacts/18364169051) | 2071 | `32145ccc0205345ff4c23f3c12ff0364825e1fc376eb3984bd3adf74425f550f` |
| 53048825705 | [18363733121](https://github.com/CoderLeoX/WindDeck/actions/runs/53048825705/artifacts/18363733121) | 1700585 | `0110c26dd69840b4e513e09fcd9ebcc078be08765fa798321ea97a464acf3f41` |
| 53048825705 | [18363539092](https://github.com/CoderLeoX/WindDeck/actions/runs/53048825705/artifacts/18363539092) | 85249 | `abaf5591a978483fbfd245449d4f2f8b30740cd41baf062f40386c18f92b78f3` |
| 53048825705 | [18363154895](https://github.com/CoderLeoX/WindDeck/actions/runs/53048825705/artifacts/18363154895) | 1200758 | `c9a8959f39cbfa76154c0b6b8a6ebf70d38e63c16c3fbb1a5b36bdda53b8ad59` |
| 53048825705 | [18362774940](https://github.com/CoderLeoX/WindDeck/actions/runs/53048825705/artifacts/18362774940) | 135437 | `ddd574ec6c1a2a54c5a90b26e4fd0a99d494e11fa5b17daf889d2e0c87d86ef6` |
| 53049193332 | [18364966933](https://github.com/CoderLeoX/WindDeck/actions/runs/53049193332/artifacts/18364966933) | 2574442 | `a11236ed23c018bce294a9a4ea532cee6813252e56a558e7becb47eaaf44a5e9` |
| 53049193332 | [18364807158](https://github.com/CoderLeoX/WindDeck/actions/runs/53049193332/artifacts/18364807158) | 110189 | `822afb3755e1f1cd56c637f364fc7798ca4a7b6797d53c2be601f7723e43c1e7` |
| 53049193332 | [18364372298](https://github.com/CoderLeoX/WindDeck/actions/runs/53049193332/artifacts/18364372298) | 198264 | `c51bae8a1f7ecdbe93957ed3c662496d6693ca5910efda9ea15b391759dd14ac` |
| 53049211041 | [18363459347](https://github.com/CoderLeoX/WindDeck/actions/runs/53049211041/artifacts/18363459347) | 146351 | `cf5f85dcbc20b5f3ec63ea4e31c8a292ba13362362b9af086bcb18b2a9ec016b` |
| 53049242176 | [18365160733](https://github.com/CoderLeoX/WindDeck/actions/runs/53049242176/artifacts/18365160733) | 4001731 | `0d0dc1a81352c25e79b0a13e86536457e77ba0ff9b1e1ebaa6d63b4188e27e32` |
| 53049242176 | [18363459703](https://github.com/CoderLeoX/WindDeck/actions/runs/53049242176/artifacts/18363459703) | 1915840 | `77fd13315d28293a249300f1eceb56ec08ff69b90b7bd35f4093f745995ed5f1` |
| 53049226984 | [18364958138](https://github.com/CoderLeoX/WindDeck/actions/runs/53049226984/artifacts/18364958138) | 4534987 | `5a66ce0b0f406df14773fdc940289ace3170a01ab324eaa05585eec7b54d4e1c` |

Independent artifact-list attestation SHA256
`39d4cc258017837b53dee9bdbf8441f0691f809e1bff74e94d411ac1bc4d4f85`.

## Previous RC24 reliability evidence (separate immutable package)

The [RC24 actual Windows synthetic COM293 30-minute run](https://github.com/CoderLeoX/WindDeck/actions/runs/53044264011/artifacts/18364491305)
passed on the earlier exact RC24 package, not RC25. 1800.042 s, 14,257
independent UTF-8 frames, 7,299,584 RAW bytes, 7,770,065 timestamped text
bytes; 21/21 files and peer hashes exact, 6 full 1 MiB RAW rotations plus 7
independent text splits; reconnect same writer, extra post-stop bytes
excluded, 33 checkpoints with zero unintended TX, cleanup 8/8. No actual
midnight happened during this serial run.

The separate RC24 SSH natural-midnight long run could not establish a full
75-minute/cross-midnight result due Windows runner process/firewall/resource
sampling timeouts and a scanner filename fixture mismatch. The last partial
actual [SSH evidence](https://github.com/CoderLeoX/WindDeck/actions/runs/53045755758/artifacts/18363651723)
shows 146 frames (74,752 RAW / 79,570 timestamp text bytes), all three peer
SHA256 and text bodies exactly matched, zero TX and restored time zone;
it is not a long-duration success. No natural-midnight claim.

## Tested scope and remaining limits

These are Windows x64 CI runners with actual packaged Win32 GUI and synthetic
local SSH/serial peers. Physical UART/COM, USB adapters, hotplug, real user
SSH endpoints, comprehensive Win10/DPI compatibility, signed release and
full Linux/macOS packages are not yet verified. The bounded RX record timeline
is not a physical xterm screen-row timestamp gutter. Automatic inherited
ZMODEM remains disabled (unarmed automatic response could send bytes);
YMODEM download is not supported. The goal is WindTerm-inspired practical
workflow, not a declaration of 100% interaction or feature parity.
