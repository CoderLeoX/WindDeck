# RC6 packaged SFTP completion regression (independent same-artifact job)

This opt-in driver is derived from the successful RC5 actual Windows SFTP baseline (CI commit `6234ac750139245b5bee3ae508f90ee3c225d4be`). Existing SFTP tests and product source are unchanged. Use the **same immutable RC6 package** in a new, disposable Windows job. No compilation is needed.

The driver reuses existing normal-mode, loopback-only firewall, artifact identity, clean portable profile, real GUI SSH authentication, existing copy/no-clobber/reconnect tests, and bounded owned-process cleanup. Additional peer is localhost Paramiko 3.5.1 with a fixed file-name allowlist, separate sibling gate directory and no arbitrary host paths. It never accesses an actual SSH server or company/home device.

Host preflight (fixture contract only; not a product result):

```sh
python -m pip install --disable-pip-version-check paramiko==3.5.1
python ci/winddeck-package-smoke/sftp-completion-host-test.py
node --test ci/winddeck-package-smoke/sftp-completion-gui.test.mjs
```

Use the same unpacked executable and arguments as the existing `sftp-smoke.mjs`, substituting only the driver filename and a fresh evidence folder:

```powershell
node ci/winddeck-package-smoke/sftp-completion-smoke.mjs --gui --exe $exe --expected-name WindDeck --config-env WINDDECK_CONFIG_DIRECTORY --evidence $evidence --python $python
```

Keep the existing immutable artifact/hash and disposable-runner isolation gates. The new peer only adds a controlled close gate for empty files, one pending write gate, and one real 32-byte partial-write SFTP error; successful ordinary RC5 baseline transfer behavior is preserved. Native confirmation is a copy of the proven Win32/UIA helper with a narrowed synthetic-name allowlist. None of the usual test targets are redirected to real storage.

Real GUI checks (when the independent Windows package job runs):

- 0-byte upload and download both show a real pending blue/info row at 0% while peer CLOSE is held. After release, peer CLOSE completes, the same row is green at 100%, and both empty file SHA256 checks match.
- Final local 4096-byte upload chunk reaches the actual Paramiko write gate but is not yet written: transfer row must be blue/info at 99% with a live real Cancel control. Click it, release the in-flight write, observe the named possible-incomplete-file notification and no false rollback promise. In-flight writes can still finish; exact remote bytes are retained and documented as such.
- A different upload writes exactly 32 bytes and the peer returns real SFTP_FAILURE. The actual row remains non-green (danger, 99%), names the possible partial path, and the user can clear it. The partial is preserved; repeating the same destination through real SFTP CREATE|EXCL cannot clobber it.
- Existing file copy/collision/reconnect assertions remain intact. Additional `sftp-completion-gui.json`, screenshots and `sftp-completion-feature-evidence.json` distinguish this run from baseline acceptance. `remoteCloseFailureTested=false` is intentional: the delayed close is real, but a close-error injection is not claimed. No real machine or physical serial transport is exercised.

Only the actual independent Windows job against the exact artifact can confirm the displayed progress/cancel/error behavior. A passing Paramiko host fixture or previously passing OpenSSH source harness does not establish packaged GUI success.
