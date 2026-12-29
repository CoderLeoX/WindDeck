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

