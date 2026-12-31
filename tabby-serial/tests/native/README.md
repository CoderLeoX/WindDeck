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

