# WindDeck SFTP desktop workbench v1 (candidate)

This is an optional desktop-only local pane within the existing authenticated SSH SFTP panel. The original remote browser, native file dialogs, transfer queue, and SFTP transport remain in place.

- Open **Local files**, enter or choose an absolute local directory, and select a regular file. Directory rows navigate, but listed symbolic links and special files are not followed.
- The remote toolbar includes Back, Forward, Up, explicit path edit and Refresh. Back/Forward stay within a bounded 64-entry list of successfully opened remote directories; failed or stale listings do not become history entries, and Refresh preserves the filter and forward history. Local Refresh verifies the previously listed directory identity and clears stale file selection.
- Select one local file for **Upload →**, or one remote regular file for **← Download**. Both actions display the captured source and destination in an explicit confirmation; the editable destination filename is the Save As choice.
- The two new buttons never overwrite existing files. Local destinations use exclusive creation (`wx`); remote destinations use SFTP CREATE|EXCL. Existing legacy Upload files/Upload folder and Save dialog behavior is unchanged.
- A concurrent directory replacement or changed selected file is refused using captured filesystem identities and handle checks before payload transfer. A cancelled or failed exclusive transfer can leave a partial/empty destination, which is reported; never blindly delete a pathname that another process might have replaced. This is no-clobber, not a transactional upload or download guarantee.
- Confirmation is tied to the captured authenticated connection and exact paths, not the currently navigated directory or a replacement SSH session. Web has no local-browser capability. No new folder-tree send, delete, rename, remote execution, or automatic synchronization is added.

## Verification scope

Focused source tests exercise production methods with synthetic filesystem/connection adapters, including shifted selections, stale authentication/session, directory identity changes, path/device/ADS checks, exclusive creation, cancellation and partial-file reporting. Actual Windows/SSH SFTP upload/download with a controlled fixture, byte-for-byte SHA-256 checks, real dialog/renderer behavior and narrow-window/DPI checks remain release gates.

Run:

```sh
node --import ./scripts/test-register.mjs --test tabby-ssh/test/sftpLifecycle.test.ts tabby-ssh/test/sftpDualPane.test.ts tabby-ssh/test/sftpDualPane.template.test.ts
```
