# Serial / XMODEM verification

## Reproduced cancellation issue

A peer may leave its XMODEM receive mode without sending two CAN bytes. If the local sender cancels after a receiver handshake but while an earlier TX/drain is still pending, an ordinary prompt can arrive first. The sender already returns that prompt to normal display and relinquishes protocol ownership. The previous cleanup could nevertheless commit two CAN bytes once drain finished, injecting control bytes into the restored shell.

Recheck protocol ownership immediately before CAN TX, in addition to the existing disconnect/remote-cancel checks. Normal cancellation while the peer remains in protocol mode still sends two CAN bytes; before handshake there are none. The new transfer generation continues to use a new sender.

## Reproducible cloud test

Use the exact locked upstream dependencies (TypeScript 4.9.5, @serialport/stream 11.0.1, @serialport/binding-mock 10.2.2). Set `XMODEM_PEER_PATH` to the isolated site-packages directory containing Python `xmodem==0.4.7` and make `python3` available. Run:

```sh
XMODEM_PEER_PATH=/path/to/isolated/site-packages node --test tabby-serial/tests/*.test.cjs tabby-serial/tests/*.test.mjs
```

The new independent receiver tests run the production SerialSession, XModemSender and shared recording controller, using the locked upstream MockBinding instead of hardware. The receiver uses anonymous pipes, not a real COM port. Cases include 32,905-byte CRC mode with sequence rollover and deliberately corrupted first packet, 513-byte checksum mode across a reconnect, terminal prompt restoration, exact receive and raw log hashes, protocol-only RX exclusion, genuine Ctrl+C cancellation at an active handshake, and a subsequent successful transfer following a cancellation overtaken by a prompt. No firmware, physical serial port, user data or proprietary binary is used.

Binary payload checks trim receiver padding only to the known input length; the legitimate final 0x1A is retained. All residual padding bytes must equal 0x1A. Record protocol RX on: exact captured raw bytes; off: exact ordinary prompt bytes and counted protocol exclusion. The optional text sidecar only contains ordinary terminal output in these cases. Existing timeout, retry count, delayed drain, remote double-CAN, hot-unplug and native lease tests remain unchanged.

## Non-destructive real-machine validation checklist

1. Choose an explicitly designated **spare test serial adapter pair** (proper voltage/level match), with a second endpoint acting as the independent XMODEM receiver. Identify both ports and ensure neither is owned by an existing recorder or production device. Do not disconnect a live recorder merely to run this check. An unconnected adapter may be enumerated/opened, but that alone is not a data-transfer test.
2. On the physical pair use matching 115200, 8N1, software flow control disabled, no login scripts, no readline. First check ordinary binary and text RX/TX with an inert peer; never send arbitrary bytes or toggle control lines on an unidentified attached device.
3. Use a generated synthetic payload of known length and SHA-256; test CRC mode, checksum mode, sequence rollover, retry, cancellation both before and after handshake and ordinary prompt after completion. Verify received bytes plus expected padding and exact SHA. Switch recording modes and verify actual raw/text bytes and that reconnect does not append duplicate RX or emit stale TX. Check close returns the physical port and the files can be opened.
4. A genuine U-Boot receive-path check requires a specifically designated test board, a separately approved interruption, and a known safe RAM-only destination from that board's own documentation. Transfer an inert test buffer to RAM with the board's XMODEM receive interface, compare known length/hash, and leave firmware/Boot unchanged. Do not run flash/erase/update/boot commands, assume a RAM address, or exercise COM6 while an SD regression owns it. Do not describe simulated testing as hardware validation.
5. Record package/version, OS, USB adapter identity, port ownership, UART settings, payload and received hashes, duration, retry/cancel outcomes, and real log counts. Report physical test limitations and keep the device state unchanged.

The cloud peer tests prove the software and protocol path under MockBinding; they do not prove a physical USB bridge, UART electrical link, real bootloader implementation, or a particular board's flash/firmware behavior.
