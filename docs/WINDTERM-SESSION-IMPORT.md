# Importing saved sessions from WindTerm

In Settings → Profiles, select **Import WindTerm sessions**, choose a local
`user.sessions` file, review the names, folders, endpoints and counts, then
explicitly select **Import N sessions**. Cancel changes nothing. The file is
read locally and is not uploaded. Imported entries appear in a new
`WindTerm import` folder (with a unique suffix if needed), not in an existing
folder with different defaults. Launch a saved session separately if desired.

The documented open JSON format is described by the WindTerm author in
[Discussion #69](https://github.com/kingToolbox/WindTerm/discussions/69); the
maintainer-endorsed [public sample #533](https://github.com/kingToolbox/WindTerm/issues/533)
confirms the SSH coordinate fields. The official WindTerm 2.7.0 release's
public generic session configuration confirms the serial baud/data bits,
flow control, parity and stop-bit field names. No WindTerm executable,
source, configuration content or artwork is included in this implementation.

Supported subset: strict UTF-8 JSON array or one JSON object per line,
maximum 2 MiB / 500 rows, SSH DNS or IPv4 targets with optional explicit
username and port (default 22), serial COM or known Unix serial-device
paths, baud rate, 5–8 data bits, 1/1.5/2 stop bits, standard named parity
and explicit None/RTS-CTS/XON-XOFF flow control. Unknown/ambiguous data,
unsupported protocols, malformed labels/folders, or unrecognized serial
options are skipped with source row numbers. IPv6 and URL credentials are
not accepted by this narrow importer. Source folder names use slash
hierarchy, preserve Unicode NFC, and cannot traverse paths. Session labels
with path/control characters are rejected rather than renamed invisibly.

Duplicate names within the same source folder and exact comparable existing
saved name/coordinates are skipped. Existing profiles are never overwritten;
profiles whose coordinates are only inherited from user defaults are not
claimed as exact matches. Credentials, automatic login, keys, scripts,
commands, proxies, log paths and arbitrary metadata are never copied.
Executable/credential-bearing global defaults are explicitly masked for
new imported entries. On a later manually opened SSH connection the normal
WindDeck authentication UI and existing vault behavior still apply.

Verification uses only synthetic file data and terminal byte sinks:
`node --test tabby-core/test/windTermSessionImport.test.mjs` and
`CHROMIUM_EXECUTABLE=/tmp/chromium node tabby-core/test/windTermSessionImport.browser.mjs`.
Windows installed-package acceptance is separate; this is a supported
migration subset, not a claim to import every WindTerm setting/protocol.
