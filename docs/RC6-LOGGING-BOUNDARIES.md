# RC6 logging boundaries (isolated synthetic audit)

Base source: `a78df4f22825af9712ae9be6c3a4378f7e0ae750`. Writer blob `5c797c31e511c9965669c6bb3bd1ff45c7969c62`, controller blob `f4286af6b942a1465839b38c7565ee5f712d5016`. No production change.

Linux Node 24:
`node scripts/logging-boundaries.mjs` (actual native file handles, only temporary synthetic data).
`node scripts/logging-boundaries.mjs wall 7200 /tmp/wd-rc6-checkpoint.json` (opt-in 2-hour wall-clock stress; checkpoint replaced each 600 samples; use a new disposable checkpoint path; not in default CI).

Crash: flush 25,600 bytes across local-midnight/size rotations, append to total 64,000 accepted bytes, then SIGKILL only synthetic child. Exact RC6 observed 26,368 surviving bytes, including entire flushed prefix; remaining 37,632 queued/unconfirmed tail was not on disk. This tail length is timing-dependent. No replay/duplication; second same-name recording generated three new raw paths, exact SHA, unchanged old three raw paths. This is process-abort coverage, **not physical power-loss or filesystem durability guarantee**. The writer only syncs on explicit flush, rotation, and close; unconfirmed queued bytes can be lost in abrupt termination. Windows and physical hardware need distinct acceptance.

Real path I/O fault: directory replaced with ordinary file before date rollover. 512B accepted, 256B written, 256B uncertain; subsequent 256B explicitly rejected. State failed until explicit stop/start; restored path accepted and wrote new 256B, prior file hash unchanged. No auto-resume promise after fatal I/O. Random session ID, exclusive create, monotonically increasing suffix, profile/port sanitization keep same-name runs isolated and both date/size rotation independent. Existing size-rotation test explicitly permits text-sidecar UTF-8 replacements across arbitrary raw size splits; raw bytes remain exact.

Wall test: three simultaneous controllers, 512B each sample per ~100ms; simulated per-receive date starts 30 seconds before midnight, and rolls back once midway for 50 samples. This is real wall-clock writing with simulated timestamps, **not a real 2-hour result until report phase=complete**, nor actual wall-clock midnight or hardware. For each session compare all raw segments in creation order against expected SHA, exact byte count, and pending zero after close. No real credentials/logs. No host clock changes. Do not attach this long test to normal CI.
