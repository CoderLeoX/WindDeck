# RC25: actual UTC-midnight synthetic serial logging soak

## Exact scope

- Actual Windows x64 isolated CI, synthetic COM293 native serial binding with independent byte generator and no physical device access. No clock simulation, UTC/NTP adjustment or timezone change: original and selected UTC; UTC still restored/verified at end.
- Exact RC25 source `8c800f7d2334a58cf1a84ff6a79a7293732051a0`, tree `71f7c10b5b2f890f09dacf71b0920bb153b89689`, 668 source TAP.
- Exact RC25 immutable package archive 18364586179, SHA-256 `8dd9bf660061d8b01cd756c677148978cad648c5b1b9670a043735c613d66ecc`, portable SHA-256 `a7b1da7b9a848dbcc670bc8053414e1f4cd4d921d070e41ff766547d2409241a`.
- Exact QA commit `76110ffc2574ab3414cba8495a2459eea4051c9d`, tree `1cb355f3cd1e8140ef9a445ea3a0705ccb550880`. [Run 53056667968](https://github.com/CoderLeoX/WindDeck/actions/runs/53056667968) official success, immutable [evidence archive 18368078766](https://github.com/CoderLeoX/WindDeck/actions/runs/53056667968/artifacts/18368078766), 857,110 bytes, SHA-256 `c09aaec38d9ea00615313c61c30c929d82a29bd41760c42f6a0cb532a0d3d15a`. All 26 fixture pins and the exact RC25 package binding verified.

## Actual measured results

| Item | Result |
|---|---|
| Recording start | 2026-12-31 23:40:59.284 UTC (19.012 minutes before midnight) |
| Actual duration | 1,800.070 s |
| Actual old-day last timestamp | 2026-12-31 23:59:59.924 UTC |
| Actual new-day first timestamp | 2027-01-01 00:00:00.051 UTC (127 ms inter-record gap) |
| Independent generated and recorded frames | 14,327, each exactly 512 bytes; A1 7,177 / A2 7,150 |
| RAW bytes | 7,335,424, exact independent peer SHA and generated frames |
| Timestamped text bytes | 7,808,215, exact UTF-8 payload after removing 14,327 generated UTC timestamp prefixes |
| Size/date rotation | 8 RAW files + 14 text files = 22, six full 1 MiB RAW slices, six independent text splits; actual date boundary segment 0005→0006 at RAW byte 4,649,984 |
| Completed old date | 14 files, 9,599,674 total bytes RAW + text, unchanged exact file set and SHA at all 12 after-midnight checkpoints |
| New date | 8 files, 5,543,965 total bytes RAW + text by Stop, growth proven |
| Same-port reconnect | A1→A2 actual two native opens, same writer session key, shared RAW segment 0004; generation gap about 1.335 s |
| Unintended TX | 0 across 33 actual checkpoints; synthetic peer state also zero |
| Stop | Additional 512-byte frame visibly received after Stop, intentionally excluded; all log files unchanged, all handles released, all peer sessions closed |
| Ancillary resources | 7/7 successful samples, 26 intentionally not scheduled, no sample failure; working set 702,935,040→318,447,616 bytes, private 496,590,848→530,997,248 bytes, handles 2,084→2,039. These are sampled host/application values, not a general memory-leak guarantee. |

All 22 actual file SHA-256 hashes were independently rechecked from untouched artifact bytes. A separate Python replay reconstructed each expected frame from its nonce/sequence/Unicode content, verified the complete RAW stream and every timestamped text body, verified actual UTC timestamps match filename dates and the boundary, checked old-day frozen file hashes across all 12 new-date observations, and confirmed the deliberate post-Stop extra frame is not written. Product logs report no unexpected TX, cleanup and exact native handle release. This is actual Windows wall-clock evidence rather than injected/simulated date rollover.

## Boundaries

The test was real UTC midnight on an isolated software-simulated COM293 peer, not a China/Beijing wall-clock test, physical USB/UART/hotplug validation, real user SSH target, Windows 10 certification, or proof of arbitrary long-duration throughput. The RC26 product changed only the persisted log-tail reader UI/search, not the underlying logging writer, so this evidence is relevant to that unchanged writer while retaining exact RC25 binary scope. See [RC26 validation](RC26-VALIDATION.md) for the RC26 package's separate 22/22 native acceptance gates.
