# Research only: explicitly armed single-file YMODEM CRC upload

This directory is isolated from all production exports/builds/UI. It must **not** be cherry-picked into RC21/RC22 or cited as a supported feature. Do not connect to an actual serial device for these tests. The fixtures allocate their own Linux PTYs and write only to a new empty disposable directory. No bootloader, shell, flash or remote command is executed.

## Why this approach

- WindDeck already has explicitly armed XMODEM upload and a per-serial-session exclusive transfer controller. YMODEM single-file upload adds the block-zero basename and exact length (so trailing SUB bytes are not mistaken for padding), ACK + `C` after metadata/EOT, and empty block-zero batch terminator. That is a bounded engineering workflow. No YMODEM-G, checksum fallback, batch selection, download, unattended receive, Unicode/path names or zero-byte files in this experiment.
- Reuses the existing WindDeck `makeFrame` CRC and framing. No new production dependency. Filename is a short ASCII basename, constrained against separators, dot traversal, control characters, DOS device names, and ambiguous trailing periods. Metadata and immutable contents are captured before the handshake, within 1 byte–64 MiB. Active errors require close/quarantine, and there is **no** speculative abort or final-packet replay after missing ACK. Retries retain frame identity. No hidden RX interception exists when the experiment is not activated.
- Tabby currently locks `zmodem.js` **0.1.10**, published 2020-08-14, Apache-2.0, SHA512 `Z1DWngunZ/j3BmIzSJpFZVNV73iHkj89rxXX4IciJdU9ga3nZ7rJ5LkfjV/QDsKhc7bazDWTTJCLJ+iRXD82dw==`. The upstream describes beta quality. [npm](https://www.npmjs.com/package/zmodem.js) / [source](https://github.com/FGasper/zmodemjs/blob/master/src/zsentry.js). It is not a YMODEM implementation and `deny()`/downgrade handling sends abort. [Tabby upstream advisory](https://github.com/Eugeny/tabby/security/advisories/GHSA-qr3x-j8g9-xhf6). Never reactivate auto-detection. A future ZMODEM upload adapter would need explicit pre-arming **before** scanning, a send-only verified session role, no automatic accept/abort, bounded offers, exact chosen-file reads and strictly controlled writes; receive additionally needs its own create-only local destination and bounded streaming state. It is a separate parity gap.
- [tio](https://github.com/tio/tio/blob/v3.9/src/xymodem.c) v3.9 (2025-04-13) provides C reference, GPL-2.0-or-later OR MIT-0 for its modem file, but adopting a native C dependency would add an unnecessary platform binding for this experiment. [ymodem.js](https://www.npmjs.com/package/ymodem.js) 0.0.1-1 is ISC/2016-05-10 and too old to justify a fresh production dependency. [tabby-xyzmodem](https://www.npmjs.com/package/tabby-xyzmodem) 1.1.2 advertises MIT; source/release audit not completed, unsuitable for automatic plugin installation. No third-party code from those sources is copied here.

## Reproduce

Use Node's test runner and the repository-pinned native `@serialport/bindings-cpp`/stream dependency. `NODE_PATH` may be needed for the serial dependencies in a split workspace. Python peer version is **ymodem 1.5.3** (MIT; Alex Woo); install solely in a disposable test target. GNU peer is Debian `lrzsz_0.12.21rc-0.2+deb13u1_amd64.deb` (GPL-2.0, separate executable **test only**, not included/distributed by WindDeck). [Debian exact package size/hash](https://packages.debian.org/trixie/amd64/lrzsz/download): 84,992 bytes, SHA256 `52cb55e2dfba78dacefaac2e9595c033c65d1b3ed290eaa4a93e0e149265caf9`. Use the verified binary `rb` extracted into a disposable directory, not a system install. [Python peer source](https://github.com/alexwoo1900/ymodem) / [PyPI version](https://pypi.org/project/ymodem/1.5.3/).

```sh
node --test experiments/ymodem/unit.mjs
# Test dependencies only; no system install.
export YMODEM_PEER_PATH=$(mktemp -d)
python -m pip install --target "$YMODEM_PEER_PATH" ymodem==1.5.3
YMODEM_PEER_PATH=/absolute/test/python node experiments/ymodem/native.mjs python
LRZSZ_RB=/absolute/test/extracted/usr/bin/rb node experiments/ymodem/native.mjs lrzsz
# Diagnostic only; can return nonzero when rb restores its tty and loses final ACK.
LRZSZ_RB=/absolute/test/extracted/usr/bin/rb node experiments/ymodem/native.mjs lrzsz-direct
```

Both peers receive an actual native serialport stream over a self-allocated PTY. Python writes directly through the peer PTY master. Debian `rb` normally uses pipes via a transparent byte relay into the peer master: every output byte is forwarded, counted and matched against client RX, including the final ACK. **The relay emits no synthesized ACK or protocol data.** The sender must receive final block-zero ACK before it reports success.

### Verified research results

- Strict TypeScript `--noEmit --strict --target es2016` passed.
- 11/11 protocol source tests: filename/size validation, zero unarmed/control TX, CRC-only negotiation, coalesced ACK+C, NAK EOT/retry, immutable retry packet, late duplicate ACK during quiet, missing final ACK no replay, local and remote cancel/late bytes, native final drain fault.
- Independent Python 1.5.3, native PTY: 3/3 exact files (Unix rz/sz, VMS rb/sb, Pro-YAM styles). Debian `rb` through transparent native PTY relay: 5/5 exact files (including three consecutive 263111-byte transfers with sequence wrap and 270/270 real controls). No failures/skips in the positive controlled tests.

| Original file bytes | SHA256 (both peers, exact file including last SUB) |
| ---: | --- |
| 1 | `58f7b0780592032e4d8602a3e8690fb2c701b2e1dd546e703445aabd6469734d` |
| 1025 | `0fffc5e6c9aafc593ea65582451fbd1e91fa3b1a7b67b9e38c2f9e7306236266` |
| 263111 | `55b922c7db11da4468b5121bd7178bdc9a643a80e9e18c01a838e3627e9e6a76` |

### Direct PTY discrepancy

The exact Debian rb binary produced intermittent final-ACK loss on direct shared PTY: observed all 263111 file bytes exact, receiver exit 0, sender 269 rather than 270 control bytes and strict failed/close status. Binary disassembly shows `tcdrain` at `0x8e20`, `tcflush(fd, TCIOFLUSH=2)` at `0x8e2c`, and `tcsetattr` at `0x8e3f` in terminal restoration. This plus repeat exact 270/270 byte observations through the transparent relay strongly supports a PTY teardown/flush race; it does not prove every physical peer behaves identically. The protocol never weakens final ACK acceptance to hide it. No actual UART/USB, Win10/11 or U-Boot test is implied.

## Product integration gates (not done)

1. Explicit send-only menu in the focused single serial pane; choose local file and snapshot its identity/contents, revalidate opened port/session generation/native mode before and after default-Cancel confirmation. Name, size, direction and exact port shown. No implicit shell/boot command. Closing or switching target invalidates pending selection.
2. Generalize the existing XMODEM controller only if necessary: one exclusive protocol lease, ordinary terminal writes/QuickBar/paced send/baud/reconnect blocked, emergency Disconnect available, raw recording remains byte-accurate and protocol text admission follows existing option. Explicit cancellation synchronously quarantines uncertain RX and closes only the owned native session; no deferred protocol TX after close. Native drain is serialized and mandatory before first frame and for every packet. Invalid or unsupported settings fail closed.
3. Actual SerialTab+Angular/native dialog fixture, same-package Windows test with independently generated control frames, cancel and file identity race, real native synthetic PTY test. Dedicated spare UART/device confirmation only; never take an already-owned production port. Then separate release acceptance/manual review.
