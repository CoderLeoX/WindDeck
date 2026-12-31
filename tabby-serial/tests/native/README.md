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

## Experimental receiver core (not wired to the app)

The independent receiver accepts CRC128, CRC1K and explicit checksum mode. It intentionally retains SUB padding because XMODEM cannot infer the exact original file size. The prototype does not save to disk, emit a boot command, or expose any UI. Incomplete-frame timeout fails closed rather than interpreting late binary tail as protocol controls. Failure/cancellation returns no bytes; local cancellation and uncertain transport require session closure. No overwrite workflow or Windows/physical UART claim is made.

Optional receiver tests (use the same synthetic PTY environment):

```sh
npm install --prefix "$DEPS" --no-save --no-package-lock @serialport/bindings-cpp@11.0.3 @serialport/stream@11.0.1 typescript@4.9.5
NODE_PATH="$DEPS/node_modules" node --test tabby-serial/tests/native/xmodemReceiver.test.cjs
NODE_PATH="$DEPS/node_modules" XMODEM_PEER_PATH="$DEPS/python" node tabby-serial/tests/native/nativeXmodemReceive.cjs
```

This invokes the new production receiver class in isolation; these tests do not constitute an application-entry-point acceptance gate. Before exposing it, integrate SerialSession ownership and logging, verify cancel/close/late-native-drain behavior, explicitly confirm the session endpoint and local save target, use create-only atomic finalization, and test the actual Windows package without any existing physical COM device.
