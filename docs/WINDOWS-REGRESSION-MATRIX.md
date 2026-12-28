# WindDeck Windows acceptance matrix (RC5 baseline)

RC5 exact source f72b1a0be88e0521e1d7e7cbf12ae8d1bf48d330, tree 7276e667527c1590c0161620d1617221c953cdae. The established verified Windows candidate is Actions artifact 18073152830, SHA-256 2df7294e317b112ef9476f5ca72d62b6a824e90121c26bd73eaee41426d4c784. Its six members match original build artifact 18071838824. Do not silently swap versions or rebuild after a fixture-only failure.

| Level | Gate | Evidence |
| --- | --- | --- |
| source | exact source/tree/manifest and 315 original tests | count, zero failure/skip; repeat focused new tests before integration |
| native/build | Windows x64 native binding, Webpack, NSIS | build once, record member SHA/size |
| clean install | real install, startup, uninstall, old Tabby/Terminus independent data/registry | independent runner; no preexisting profiles |
| GUI | 1280 and 800 width, normal renderer (no safe mode/JIT), actual SSH/serial entry | screenshots, renderer exceptions |
| SSH | isolated loopback host-key/password/PTY/echo, focus-safe QuickBar | peer events, raw receive only, exact log close |
| SFTP | independent local/remote SHA, exclusive no overwrite, cancel, focus disconnect/connect | actual native confirmation and exact byte evidence |
| multi-session stress | at least 3 real split panes, 10 disconnect/reconnect cycles keeping other panes live, >=180-second 3-pane continuous heartbeat | per-shell monotonic raw sequence in three continuous per-pane writers, cutoff, exclusive log reads, CDP response, screenshots |
| physical acceptance | real Win10/11, real CH340/COM receive/send, U-Boot XMODEM, midnight/24h logger | manual separate schedule; never treat CI enumeration or loopback as physical pass |

Same-package incremental validation: use a new workflow branch with exact candidate/source evidence IDs and SHA checks; rerun only the affected GUI/installer/stress fixture. Keep previous job artifacts bound to identical package member hashes and source, and aggregate independently. Source changes instead require a fresh build and exact CI source-lock update. Do not weaken version or package identity gates.

## Privacy-preserving company feedback

The optional `tools/winddeck-diagnostic.ps1` is a standalone read-only collector (except requested new JSON). Run it manually with the exact WindDeck executable, and select only known error-marker IDs from the allowlist. It neither scans folders nor reads application/terminal logs, accounts, exported configurations, hosts, keyring, keys or credentials. It enumerates COM names through the OS without opening them. The file contains metadata and **only fixed sanitized diagnostic marker IDs**. It never contacts the network or shares automatically.

Example in PowerShell:

```powershell
.\tools\winddeck-diagnostic.ps1 -ExePath "C:\Path\To\WindDeck.exe" -OutputPath ".\winddeck-diagnostic.json" -Symptom serial-connect -ErrorMarker serial-port-busy
```

If a log contains an unknown exception, report only a manually redacted excerpt through a private authorized channel. Never upload raw company device/terminal logs, user data or secrets to a public repo. Do not operate a serial port already in production use.
