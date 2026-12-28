# Synthetic RSA SHA-2 authentication regression

Product baseline `f72b1a0be88e0521e1d7e7cbf12ae8d1bf48d330`; app lock pins `russh@0.1.38` (native package version 0.1.38+0.63.3). Test-only branch; no product change and no default CI change. Never use an existing key, real user or remote host.

## Native fixture

Dependencies: Node.js with locked russh 0.1.38, Python with Paramiko 5.1.0, OS `ssh-keygen`. Use `WINDDECK_RUSSH_MODULE` to point to the intended isolated native package's directory when Node cannot resolve russh locally.

```sh
python ci/winddeck-package-smoke/rsa-native-fixture.py
python ci/winddeck-package-smoke/rsa-native-fixture.py --no-server-sig-algs
```

Both tests generate disposable RSA2048 OpenSSH-format private keys and random ECDSA host key in a temporary test directory, connect only to localhost and verify the actual host fingerprint. No key values are printed or committed. The test uses production russh authenticateWithKeyPair API, not a mock; Paramiko enforces the single allowed userauth algorithm, verifies actual signatures, and records the algorithm received.

Linux x64 native results (Node 24.24.0, Paramiko 5.1.0): 20/20 expected outcomes:

| Allowed server userauth hash | server-sig-algs | correct key + null (RC5) | explicit matching | explicit wrong SHA2 / SHA1 / wrong private key |
|---|---|---|---|---|
| rsa-sha2-256 | advertised | success, rsa-sha2-256 | success | rejected |
| rsa-sha2-512 | advertised | success, rsa-sha2-512 | success | rejected |
| rsa-sha2-256 | omitted | rejected, attempted ssh-rsa | success | rejected |
| rsa-sha2-512 | omitted | rejected, attempted ssh-rsa | success | rejected |

The public-key type `ssh-rsa` is not itself a SHA1 signature choice. The current RC5 null option negotiates SHA2 correctly when the extension is advertised. Without the extension it selects ssh-rsa; that is a separate legacy-server compatibility boundary, not evidence of a real user-server root cause. Do not add retries blindly.

## GUI/packaged Windows peer

```sh
python ci/winddeck-package-smoke/rsa-auth-peer.py --state /path/to/new/disposable/state.json --allowed rsa-sha2-512 --nonce synthetic-check
```

State JSON includes dynamically allocated local port, generated synthetic key path / username, ECDSA host fingerprint, and sanitized event names. Configure the test application profile for 127.0.0.1, the stated port/user, and the generated path. It will send SYNTHETIC-RSA-READY and can echo only the supplied fixture nonce. It cannot execute commands. Use a dedicated disposable parent directory; remove it after fixture exit, especially if test termination prevents normal temp cleanup. Optional `--no-server-sig-algs` reproduces the legacy boundary; default advertises SHA2. Standalone peer was validated with Paramiko localhost client shell/nonce, not a packaged Windows GUI. No real account, host, or private key was involved.
