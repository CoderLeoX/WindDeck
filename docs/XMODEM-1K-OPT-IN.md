# Optional XMODEM-1K sender

WindDeck previously supported XMODEM-128 send only. The public [WindTerm XMODEM description](https://kingtoolbox.github.io/2021/05/27/modem-xmodem/) also documents 1K transfers. This change implements one compatibility improvement independently: explicit 1K **sending**, not automatic boot commands or receiving.

- Default remains 128 bytes. Each transfer can explicitly select 1K; the selection is captured before reading the file, disabled while a transfer is active, and reset to 128 after the attempt/reconnect.
- When the receiver requests CRC, selected 1K mode sends complete 1024-byte STX blocks followed by 128-byte SOH blocks for the remaining tail. Padding remains at most 127 bytes, including a legitimate final 0x1A in the original payload. Sequence numbers increment once per acknowledged block even when the size changes.
- A checksum-only (NAK) initial handshake uses ordinary 128-byte frames, before any payload was sent. Once a CRC block is transmitted, retries use exactly the same bytes and size. No automatic downgrade occurs after a STX error or timeout, since lost ACK and rejected packet can be ambiguous.
- If a receiver rejects 1K, the existing bounded retries and cancel/cleanup apply. Restart the receiver deliberately before retrying with 128. This does not send any receiver command or change device mode.
- The existing 15 s raw transport deadline can be exceeded by a 1K frame at very low UART rates. A live baud rate below 1200 rejects explicit 1K before starting protocol traffic; the default 128 choice remains available. No deadline, baud, flow-control, DTR/RTS or lock defaults were modified.

## Verification

Independent Python xmodem 0.4.7 receiver over actual production SerialSession/MockBinding and shared recorder: a 263,305-byte synthetic CRC payload wraps the sequence number, includes two SOH tail blocks, and intentionally corrupts the first STX. It requires 259 successful frames (257 STX + two SOH) and one retry, compared with 2,058 ordinary 128-byte frames, about 87% fewer acknowledged frames. This is a frame-count comparison, not a measured hardware speedup. The peer checks payload length, exact SHA-256, 0x1A padding, prompt/ordinary display and raw/text logs; a 1,025-byte checksum handshake confirms no STX. Source protocol tests cover fixed frame CRC/sequence, progress only after ACK, repeated STX failures with no SOH downgrade, active cancellation, low live baud and UI generation safety.

[U-Boot loadx documentation](https://docs.u-boot.org/en/stable/usage/cmd/loadx.html) describes serial XMODEM into board memory. The handshake byte C identifies CRC, **not proof of 1K support**. Vendor bootloaders may differ. Use an explicitly designated non-production receiver that supports XMODEM-1K; this synthetic peer test does not establish physical UART/USB or U-Boot compatibility, nor does it perform any firmware writes. See the existing non-destructive checklist in XMODEM-SERIAL-VALIDATION.md.

The CI-only cross-platform Python pipe overlay used by previous Windows tests remains necessary; the product source and original peer fixture are not altered by this protocol feature.
