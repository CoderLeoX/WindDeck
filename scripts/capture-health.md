# Capture health: offline candidate (RC7)
 
This isolated candidate does not change the shipped RC7 application. The source
of the existing writer and controller is the RC7 commit
`7d5535406d1ac3bd76b3450c807d6eb60767f74e`. A genuine stopped collector may
leave a raw file looking like an idle-but-healthy capture. File age, RX activity,
and the last in-process UI state are not proof of capture.

Run with Node 24 (no package installation or physical port):

```sh
node scripts/test-capture-health.mjs
```

The fixture starts a sequenced synthetic producer in its own process, delivers
immutable RX bytes to the real RC7 `SerialRecordingController` in a separate
collector, pauses the producer for an idle control, kills only the collector
while the producer continues, detects the missing independent heartbeat, and
starts an explicit new collector generation. It checks raw data prefixes,
per-generation offsets, previous-file SHA256, new-file sequence/checksum,
excluded observation time, and absence of synthetic TX. It also exercises stale
heartbeats, offset regression, duplicate generation, and monotonic time.

## Candidate interface

`CaptureHealth` is a pure observer state machine. It is intentionally not a new
serial service, raw writer, or autonomous restart mechanism. An independent
supervisor would own the monotonic time source, periodic poll, explicit
collector start/stop, and heartbeat validation; a collector heartbeat should
report the last confirmed durable raw offset (after flush), not the number of
queued or accepted bytes. Store snapshots in a distinct diagnostic sidecar,
never splice markers into the original RX bytes. Keep a new generation and
start its local raw offset at zero after restart; preserve the old raw file.
The interval from last confirmed checkpoint through restart is excluded from
measured exposure even if an unconfirmed raw tail survives.

A periodic poll is mandatory; the pure class has no timer or process-control
side effects, and no TX API. The fixture uses a deliberately short heartbeat
deadline; a real production policy must allow scheduler load and slow disks.
No-data silence alone is never treated as a fault. Heartbeats certify an
observer/collector checkpoint, not delivery of all physical serial bytes. The
missing byte count is provable here only because the synthetic producer has
sequence numbers. Generic UART cannot infer actual unseen bytes without a
protocol or external source witness. Production wiring (separate supervisor,
durable ledger sidecar, UX, and actual native serial fault behavior) remains
unverified and is not part of this candidate.


## Opt-in writer lifecycle integration candidate (not a shipped RC7 feature)

The isolated follow-up connects the heartbeat producer to the existing
`DailySessionLog` and `SerialRecordingController`. It requires an explicit
boolean `recording.captureHealth: true` in the serial profile options;
omitted/false/malformed values cause no additional sidecar I/O or periodic raw
flush, and no behavior change. The existing log directory and raw rotation
remain unchanged. There is not yet a shipped GUI toggle, status indicator, or
monitor launcher. SSH integration is out of scope for this patch.

A fresh opted-in recording creates `capture-health-<random-generation>.jsonl`
in its configured log directory with exclusive creation and mode 0600 where
supported (Windows inherits its directory ACL; keep the directory private).
Each ASCII JSON heartbeat stores version, random generation ID, sequence,
recording state, and cumulative durable RAW byte offset across that recording's
rotating segments; it has no RX content, profile, port, device ID or credential.
A periodic ten-second checkpoint invokes the existing flush barrier; the raw
offset is only advanced after that barrier succeeds. An idle recording has
healthy equal offsets, including zero before its first RX. A close attempts
to emit a terminal checkpoint, and failed flush retains the last confirmed
offset. Heartbeat failures do not fail the raw writer. A hard process exit may
prevent a final checkpoint; the observer must treat that as unknown exposure.
The timer is unreferenced and no extra process is started by the product.

Run the independent observer explicitly from a separate terminal/Node 24:

```sh
node scripts/watch-capture-health.mjs /private/logs/capture-health-<id>.jsonl /private/logs/new-observer-ledger.jsonl
```

Replace placeholders with a freshly selected heartbeat file and an unused
output filename. The observer only opens that heartbeat for reading, never a
raw RX file, and creates its own ledger exclusively. It ignores historical
heartbeat bytes at startup instead of retroactively declaring exposure; the
first new valid checkpoint starts measurement. Default poll interval is one
second, stale deadline thirty seconds. Collector close exits 0; heartbeat
timeout, invalid/replaced file, or reported collector failure exits 3;
setup/ledger errors exit 4. A user SIGINT/SIGTERM stops observation and
records a terminal checkpoint where possible. The observer cannot reconnect
or transmit data, cannot launch a collector, and exits when it detects a gap.
For an explicit restart use the new recording generation and a new ledger;
offsets restart from zero, and the interval from the old last checkpoint to
the new first checkpoint remains unobserved. Do not concatenate ledgers as
continuous exposure or count their uncertain tails. Existing raw log files
are never modified by the observer.

The default polling/checkpoint cadence is deliberately much less aggressive
than the synthetic fixture, but additional raw fsync and sidecar sync can
affect storage latency when enabled. Keep it opt-in pending Windows/real
workload measurements. A slow or suspended observer can conservatively lose
coverage rather than prove perfect capture; an operating-system suspension
or physical UART loss is not distinguishable from the observed checkpoint
stream alone. The observer is not a service and stops when its terminal
process ends. Delete only the separate unused diagnostic files manually after
the observer and recording have stopped; no cleanup touches RX files. Long
sessions retain approximately one compact JSON line every ten seconds.

Test the actual writer integration, external observer process, default-off,
idle-before-RX, normal recording close and SIGKILL stopped collector:

```sh
node scripts/test-capture-health-lifecycle.mjs
```

This is a cloud Node-only integration test of the existing recording
lifecycle, not a Windows package build, driver verification, production
system deployment, serial enumeration, or physical COM test.
