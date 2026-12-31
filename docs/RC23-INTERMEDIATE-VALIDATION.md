# RC23 intermediate validation (not released)

RC23 was frozen from RC22 as product commit `14d46309036b6fa3b188c7345f8d2dd4d70a82b3`, tree `56eaa7f6c2252c5897c737e7f08f67e6746166e1`. It is **not a recommended release**. A later independent real-renderer test proved ordinary intelligent Ctrl+C sends unintended bytes on both RC22 and RC23: selecting/copying text can transmit 0x03; unselected ordinary Ctrl+C can transmit two 0x03. RC24 separately corrects this with distinct press/release and repeat guards, and requires actual immutable-package acceptance before promotion.

## Exact candidate
- [Windows source/build](https://github.com/CoderLeoX/WindDeck/actions/runs/53012812131), CI `357dc42c9e036324e5bbdfffa6533554803d3397`, 631/631 source TAP, 2 health, 5 actual Windows browser/JIT.
- Source evidence artifact 18350836813, 83,854 B, SHA256 `9ec66d7df4b4e6d90b76b77563ff26ad3ae0780803c43ba1239c2e671114c5c8`.
- Candidate outer artifact 18350483492, 355,671,194 B, SHA256 `12b6576770254acbd90058f45b61af6c7b9b539eb50cd1024d247e74379b6aae`. All six members independently verified.
- Exact immutable binding SHA256 `1b24fb9b8294eb426f185c5273f009df3fc77618fe67f564aeba8f95e4134156`.
- Setup SHA256 `91aa7be38c5381edd7d10cc9c0e044567e31c604811f5928fd7e06936cdecd3e`; portable SHA256 `f8d6ebe3d40512b63d2d2172bcac7d08900b433d8aac52674157e82bfc2bfe83`. Do not distribute these superseded binaries.

## Actual same-package acceptance
| Gate | Result | Run |
|---|---|---|
| Legacy 15 | 15/15 official pass | [53016403971](https://github.com/CoderLeoX/WindDeck/actions/runs/53016403971) |
| Exact connection/address | 3/3 official pass | [53016363269](https://github.com/CoderLeoX/WindDeck/actions/runs/53016363269) |
| Actual SFTP keys | 1/1 official pass | [53016384158](https://github.com/CoderLeoX/WindDeck/actions/runs/53016384158) |
| Actual native SSH + serial/X receive/Y upload | 2/2 official pass | [53016423665](https://github.com/CoderLeoX/WindDeck/actions/runs/53016423665) |
| Actual GUI Workbench | 66/66 renderer flags; package pass true, **official workflow failed** | [53022803535](https://github.com/CoderLeoX/WindDeck/actions/runs/53022803535) |

WorkBench final archive 18354450399, 3,525,339 B SHA256 `f534f900e0623e513396f51e492deec483863590fddc56116b43d55e3bca5206`, GUI and package pass true. All 13 actual native order actions and 13 physical attempts retained; exact ordinal/kind and stable hit match on every attempt, original order/pins and display restored, four recovery tokens, both singleton boundaries, two actual native Enter actions, five live synthetic peers. The official validator failed because the final result object accidentally omitted the `hitDiagnostics` serialization field, even though the actual trusted click and stable hit witnesses are present. RC24 QA fixes this field additively and reruns the whole exact new package rather than replaying the obsolete RC23.

The native serial artifact 18352050077, SHA256 `cf46983ad8abb48fe80060393b9f8b0d39687f71d5c16887390338cd2ae9dcf0` includes XMODEM receive 8/8 actual positive/negative cases and YMODEM upload 6/6, exact 1,025-byte transfer SHA256 `da32dd07522cdf12e6486bced6ef6a956730382210ad4193f0112a9c76b15436`, repeated/late frame quarantine and zero unsolicited TX. Physical COM, Win10, and complete WindTerm identity are not claimed. ZMODEM automatic detection remains disabled for safety.

Evidence is scoped to this immutable package; no main promotion or release.
