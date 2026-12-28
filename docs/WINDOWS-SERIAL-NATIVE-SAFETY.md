# Windows native serial safety

The RC5 source uses the existing upstream SerialPortStream 11.0.1 and bindings-cpp 11.0.3. This change does not replace the USB bridge driver or automatically recover a device.

## Device paths

The native Windows binding prefixes a bare COM name with the Win32 device namespace before calling CreateFile. Passing an explicitly prefixed COM alias to it would add the prefix again. Use the same conventional COM name for the renderer lease and actual Windows native open; only standard numeric COM aliases are changed. Other paths are passed literally and non-Windows bindings are unchanged. The saved profile and all UART settings are unchanged.

## Closing and reconnecting

A late read callback can arrive after the native close callback. RC5 could then reopen the same COM and log new RX before the old RX, even though the old native read had already received data. The earlier fixture reproduces `newold` rather than `oldnew`. Keep ownership until previously admitted read/write/drain operations have settled, but call native close first to cancel blocking I/O. Already pending baud updates still follow the existing close ordering. A revoked lease appears closed to the stream and cannot restart reads or writes even if a driver reports an unsuccessful close. If a callback never settles, the existing timed UI operation may remove the tab with a warning; the port remains reserved until it can safely close, not force-reopened. A native close failure remains quarantined until restart.

## Signal/USB limitations

- Upstream `dist/win32.js` defaults to `hupcl: true`, and `src/serialport_win.cpp` configures DTR_CONTROL_ENABLE at open. With RTS/CTS disabled it configures RTS_CONTROL_DISABLE. The current app does not explicitly override DTR or RTS or call `set()` automatically to force signal levels.
- Opening a serial adapter can change modem-control lines even when the app only intends to read. An electrically attached board may reset; do not describe a read-only open as non-invasive. Changing `hupcl` defaults may break existing devices and cannot guarantee no transient between CreateFile and applying DCB. No defaults were changed here.
- Explicit CH340 recovery checks VID/PID 1a86:7523 only and temporarily changes baud rate with a full close before reconnect. It is not a PL2303/CH340 driver repair, and opening while physical wiring is unknown is not permitted. Do not run this on an active or unidentified production device.
- A native Linux PTY test (if available) validates user-space binding/termios behavior, not Windows USB hardware. The real MockBinding tests validate injected close/read/write/drain ordering and renderer leases only. PL2303/CH340 physical tests require known-safe dedicated hardware, no competing recorder, and verified TX/RX/GND/control-line connections.

## Verification

Run the same pinned serial and logger test suites as the RC5 baseline with Python XMODEM receiver enabled. New native path cases cover COM1, COM10+, explicit Win32 aliases, options preservation, and untouched special/non-Windows paths. Inject delayed native RX, queued TX, and drain completion, and assert no premature reopen; a hung RX callback must allow bounded UI teardown without relinquishing the lease. Existing native close failure, hot unplug, CH340 recovery, 100 generation reconnect and 30 paired reconnect tests must continue to pass.
