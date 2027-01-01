# Native Linux PTY XMODEM interoperability

This opt-in test uses only newly allocated virtual terminals (PTYs), never physical devices. It executes the production TypeScript sender with the locked SerialPort native binding and writes to a separate MIT Python XMODEM receiver. It checks the complete original byte sequence, final SUB padding, receiver SHA-256 and sender acknowledged byte count.

In an isolated Linux test environment with Node supporting TypeScript stripping:

```sh
DEPS=$(mktemp -d)
npm install --prefix "$DEPS" --no-save --no-package-lock @serialport/bindings-cpp@11.0.3 @serialport/stream@11.0.1
python3 -m pip install --target "$DEPS/python" xmodem==0.4.7
NODE_PATH="$DEPS/node_modules" XMODEM_PEER_PATH="$DEPS/python" node tabby-serial/tests/native/nativeXmodem.mjs
```

Coverage: CRC128 crossing sequence wrap, CRC1K crossing sequence wrap with mixed 128-byte tail, checksum-only receiver fallback to 128-byte blocks. The native Linux backend is verified; this is neither Windows package acceptance nor physical UART/USB hardware acceptance.

## Receiver entrypoint and atomic local save

The receiver accepts CRC128, CRC1K and explicit checksum mode. It intentionally retains SUB padding because XMODEM cannot infer the exact original file size. The desktop SerialTab receive action asks the user to choose a new local file, then requires explicit confirmation of the current live endpoint, mode and canonical destination before emitting any byte. It owns the existing exclusive SerialSession protocol lease and preserves raw/protocol versus ordinary text logging. Incomplete-frame timeout and premature EOT fail closed rather than interpreting binary tail as terminal output. Local cancellation and uncertain transport require session closure. No automatic remote command is sent.

The received payload is bounded to 64 MiB and stays in memory until protocol success. Only then does the desktop file saver stage, sync and atomically create a new file by hard link. An existing destination is never overwritten; an unsupported filesystem fails rather than falling back to a non-atomic or overwriting operation. No partial final file on cancellation or protocol failure. The local Cancel action remains effective through the final EOT ACK write/drain: it cannot retract a control byte already queued, but it quarantines/closes the serial session and prevents local save. Once local commit begins, the Cancel button is disabled while it completes.

Use the panel Cancel button to cancel only the receiving session. In normal single-session terminal input, Ctrl+C during transfer is a local cancel (no terminal ETX). Explicitly enabled broadcast/multi-focus mode still follows its existing input policy for the other selected panes; Ctrl+C can reach those other peers according to that deliberate mode. The XMODEM protocol itself never broadcasts its control bytes.

The serial peer cannot choose a local filename or path. The selected canonical directory and staging file identities are checked, and hard-link commit never replaces an existing target. These are ordinary path replacement checks, not a sandbox against a hostile local process racing the final path-based link; such races can leave a newly created or staging path, and post-commit verification fails rather than removing uncertain files.

Optional receiver tests (use the same synthetic PTY environment):

```sh
npm install --prefix "$DEPS" --no-save --no-package-lock @serialport/bindings-cpp@11.0.3 @serialport/stream@11.0.1 @serialport/binding-mock@10.2.2 typescript@4.9.5 clone-deep@4.0.1 rxjs@7.8.2
NODE_PATH="$DEPS/node_modules" node --test tabby-serial/tests/native/xmodemReceiver.test.cjs
NODE_PATH="$DEPS/node_modules" XMODEM_PEER_PATH="$DEPS/python" node tabby-serial/tests/native/nativeXmodemReceive.cjs
```

The native sender/receiver scripts execute actual Linux PTYs and independent Python XMODEM. Application-entry-point tests exercise the real SerialTab/SerialSession implementation with native host filesystem finalization and synthetic MockBinding serial ports; one Linux-only test also runs the real SerialTab entrypoint with a native PTY and independent Python sender. They do not verify a packaged Windows UI or physical UART/USB hardware.

```sh
NODE_PATH="$DEPS/node_modules" XMODEM_PEER_PATH="$DEPS/python" node --test tabby-serial/tests/*.test.cjs tabby-serial/tests/*.test.mjs tabby-serial/tests/native/*.test.cjs
```


## Explicit single-file YMODEM receive

The desktop receive action selects a **new canonical local path**, then confirms
the exact live serial session, baud rate, destination and CRC mode with Cancel
as the default. It reserves the same per-session transfer controller as XMODEM
and YMODEM upload. Before confirmation the reservation suppresses competing TX
but keeps RX ordinary; cancellation, stale focus/profile or reconnect cannot
send an initial C. No remote shell, boot or flashing command is sent.

The receiver is an independent implementation of the public
[X/YMODEM Protocol Reference (Chuck Forsberg)](https://android.googlesource.com/platform/external/syslinux/+/refs/heads/oreo-m7-release/com32/libupload/ymodem.txt).
It accepts one CRC file of 1 byte–64 MiB, including mixed 128/1K blocks, and
requires a declared decimal length (safe ASCII basename, no path). It never
uses remote names, permissions or time metadata to write local paths. The
declared length removes protocol padding without trimming actual data bytes.
Corrupt complete frames and exact duplicates are retried within bounded
per-frame/total deadlines; partial frame timeout, premature EOT, additional
data, nonempty final header (batch), or uncertain transport fail closed.
Compatibility with native senders' optional historic record-count suffix is
limited to the CRC-checked pathname block, not used as a length. There is no
automatic detection, batch receive, checksum or YMODEM-G support.

Only a complete CRC-checked payload after the EOT/trailing empty header and
final ACK drain can reach the existing create-only atomic local save. Old
destination/parent identity, late cancellation and stale session are checked;
existing files or symlinks are never overwritten. Unsupported hard-link
filesystems fail safely rather than writing a partial final file. The same
ordinary local identity/race limitations described above for XMODEM apply. A committed
ACK only proves local transmission, not remote receipt; the sender's completion
is separately checked in interoperability tests. Active cancellation closes
the exact serial session and quarantines late protocol bytes. Local memory
is capped by the exact declared length and a 2-hour total transfer deadline;
the received buffer is cleared after save or failure.

Independent native tests use GNU lrzsz as an external test sender, not embedded
or copied into WindDeck (GPL program only used as a standalone QA peer).
The owned PTY relay can inject one complete CRC corruption, lost data ACK or
lost metadata ACK+C; the production SerialTab entrypoint must still save exact
bytes and independently verify both peer and local counts. Example:

    LRZSZ_SB=/path/to/sb node --test --test-name-pattern='actual native PTY SerialTab YMODEM receive' tabby-serial/tests/xmodemSerialIntegration.test.cjs

The Windows packaged native picker/dialog and real UART remain separate
acceptance gates. The Chromium/Angular test uses actual Pug and receive
methods with isolated boundary adapters; the native Linux PTY and MockBinding
tests use production SerialTab/SerialSession and the real local atomic writer.

While the final native ACK drain is outstanding, a separate plain prompt is ordinary RX; a chunk containing SOH/STX/EOT/CAN is ambiguous and quarantined in full (including a mixed prefix), fails the receive without saving and never sends a second ACK. Subsequent bytes are also quarantined until reconnect. After a successfully settled drain the unarmed serial path is raw again.

The YMODEM receive launcher activates on unmodified trusted Enter/Space release (not keydown); a pointer start is refused while any key born on this launcher is held. Repeats and lost-release recovery are scoped to those local physical keys, not arbitrary OS-native dialog input.

### Explicit ZMODEM single-file upload (conservative subset)

The sender is an original implementation of the public Omen ZMODEM protocol (1988, chapters 7–11): <https://techheap.packetizer.com/communications/modems/zmodem8.html>. Only a manually approved raw serial lease is used. It waits for a fresh user-started receiver ZRINIT after existing TX drains, never runs a shell/boot command, never proactively sends ZRQINIT, and never enables automatic Sentry. CRC16/32, binary 1–64MiB single short ASCII basename, 1024-byte maximum segmented ZCRCW/ACK with bounded ZRPOS recovery, and ZFIN/OO are supported. Initial nonzero resume, batch, download, command, arbitrary paths, ESC8 and full streaming are not supported. Remote-protect is requested, not guaranteed; an interrupted remote receiver may retain partial or complete bytes. The sender closes on ambiguity or cancellation. During final OO native drain a separate plain prompt is ordinary RX; a chunk with ZPAD/ZDLE is ambiguous, quarantined in full and cannot be used to signal success.

`LRZSZ_RZ=/path/to/rz node --test --test-name-pattern='ZMODEM to independent GNU rz' tabby-serial/tests/xmodemSerialIntegration.test.cjs` uses two new owned PTYs, upstream GNU lrzsz rz as an external peer only (no copied/integrated GPL code), and a bounded transparent relay. GNU rz itself receives data and emits real responses. Relay faults corrupt three consecutive CRC trailers, different offsets, drop/duplicate real ACKs and final responses, force CRC16 capability for a compatibility case, and hold a genuine ACK for cancellation. Compare every successful destination byte and SHA256, genuine ZRPOS/control positions and native RX/TX counts; assert safe failure or preserved existing file for negatives. These Linux-only tests do not claim physical UART or Windows hardware results. The core and MockBinding tests exercise malformed/partial/out-of-epoch replies, expiry, size, immutable source preparation, stale sessions and both protocol-log modes.
