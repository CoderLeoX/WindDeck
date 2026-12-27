# Changelog

This file records WindDeck's own release lineage. It does not relabel the
previous Tabby-derived engineering artifacts as WindDeck releases.

## Unreleased

- Independent WindDeck application identity, profile/portable-data and
  credential namespace.
- Windows-first serial workbench with explicit port ownership safeguards,
  text/HEX payloads and independent mock-binding tests.
- Opt-in raw recording, optional timestamped text, local-date file rotation
  and explicit storage errors.
- XMODEM-128 sender with explicit receiver preparation, CRC/checksum and
  cancellation.
- Existing open-source terminal/SSH foundations and workbench UI.
- Next workspace improvements under development include already-open session
  navigation and a focused-session status strip.

The exact feature list and test totals for the first independent package
must be taken from its final source commit. An engineering RC is not the
same as native Windows/physical-device acceptance.

See the [release checklist](docs/RELEASE-CHECKLIST.md).
