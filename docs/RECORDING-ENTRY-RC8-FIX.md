# RC8 ordinary session logging entry repair (isolated candidate)

Parent: `5c8d1a80471d889fa964ef6730e6d50c342eae6d` (RC8).

## Reproduction and scope

A fresh RC8 SSH connection has recording disabled by default and an empty log
directory. The SSH Log menu's Start action formerly tried to start the writer
immediately, failed with "Choose an absolute log directory and serial port",
and supplied no folder chooser in that menu. The actual RC8 Windows 11
baseline reproduction corroborated this source path. Serial had a separate
panel and Browse but Start with a blank directory also failed. A valid path
still did not create an output file until first RX, so an idle connection
could appear to be recording without an actual path.

This candidate does not claim that every physical Windows logging problem
has this cause. It repairs these confirmed entry and initialization defects.

## Revised behavior

- SSH and serial both expose a visible Logs panel and terminal body/header
  context-menu action **Session logging…** for the exact pane. Opening the
  panel does not start a log, open a connection or transmit.
- Start on an empty/relative directory prompts the existing native folder
  chooser. Cancel means no writer/file; a closed, reconnected, replaced or
  changed session/settings cannot start from a stale chooser. A configured
  absolute path starts directly. Directory chosen during manual Start is
  kept in current session settings only.
- Explicit Start (manual or previously opted-in automatic) queues the first
  normal RAW output file immediately, and a matching timestamped text file
  if selected. The initial zero-byte file proves output creation (and
  reports directory/file errors even with no received bytes); no data is
  invented. The UI distinguishes opening, waiting for RX, recorded RX,
  flushing, stopped, and failure. Rotation is still by local capture day and
  configured raw-size limit; an initial empty start file can exist when first
  RX comes on another day. RAW remains byte-exact. Timestamped text is
  recommended for ordinary reading; raw-only remains available.
- Both panels show the actual writer-created RAW/text paths, accepted write
  counters, pending bytes and error reason. Open log directory only opens
  the actual writer-created file's parent, never an arbitrary configured
  path. Open current/last log keeps existing flush and stale-generation
  checks. Ordinary write progress notifications are coalesced.
- Auto-start remains off by default. A saved profile can explicitly Save
  its current ordinary logging options, including the optional auto-start
  checkbox, for future sessions. Saving only modifies that exact unique
  custom profile's recording options; temporary/builtin/template/duplicate
  IDs cannot be persisted. It never reads/copies auth values or changes
  another profile. Blank directory cannot be saved with auto-start enabled.
  Existing profile Logging settings remain available. Manual stop is still
  sticky on the current pane; there is no silent restart after a manual
  stop. Selecting a directory for manual start never saves or enables auto
  by itself.
- Existing serial RX/XMODEM exclusion and SSH post-authenticated shell RX
  routes are unchanged. TX, login/auth input and service messages are not
  introduced into recording. Ordinary logs stay separate from the opt-in
  capture-health sidecar (not enabled by this candidate).

## Source validation

```sh
node --import ./scripts/test-register.mjs --test \
  tabby-serial/test/recordingEntry.test.ts \
  tabby-serial/test/dailySessionLog.test.ts \
  tabby-serial/test/currentLogOpener.test.ts \
  tabby-serial/test/currentLogOpener.template.test.mjs \
  tabby-serial/test/sizeRotation.test.ts \
  tabby-ssh/test/shellReceive.test.ts \
  tabby-ssh/test/shellLogging.template.test.ts
node scripts/test-capture-health-lifecycle.mjs
node scripts/test-capture-health.mjs
```

These exercise actual Angular component source methods/templates using
synthetic OS picker and transport adapters, actual normal writer/RAW/text FS
with a Unicode/space directory, cancellation/stale-session cases, auto-start
save/validation, file opening, actual authenticated SSH RX routing and normal
serial recording behavior, partial/error/rollover/size/close safety, and
independent optional health fixtures. They do not replace a packaged Windows
acceptance run. This candidate must be tested with the actual Win10/11 package
and independently accessible SSH/serial targets before release; never take
over production diagnostic COM6 for this test.
