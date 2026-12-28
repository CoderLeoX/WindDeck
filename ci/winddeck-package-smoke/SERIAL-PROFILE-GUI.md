# RC6: real packaged serial-profile GUI acceptance fixture

This is a CI-only helper for a **disposable Windows runner**. It does not modify product source, installed application assets, or user settings. It requires the existing RC5/RC6 exact-package normal-mode smoke to have established the intended portable `data-winddeck` profile, localhost CDP, and scoped firewall; use an empty fixture configuration and no pre-existing serial tab.

Integrate in the existing immutable-package GUI smoke after the SSH/recording test has finished and its serial/SSH tabs are closed, before terminating the same owned application process:

```js
import { verifySerialProfileGui } from './serial-profile-gui.mjs'
// ... existing safe disposable Windows setup, normal-mode and real native probe
const serialProfileGui = await verifySerialProfileGui(cdp, {
    configFile: fixturePaths.configFile,
    evidenceDir: serialEvidenceDirectory, // existing runner-only directory
})
assert.ok(serialProfileGui.pass)
```

The helper uses real CDP mouse/key input on rendered Settings/Serial controls, not Angular services or component methods. **The only replaced boundary is the already loaded, persistent `@serialport/bindings-cpp` object** in this renderer. Its list emits synthetic COM291/292; open is a deny-only test function that never calls native open. The fixture fails closed if this object cannot be verified or the product does not actually use the synthetic list. On failure it deliberately keeps the deny-only boundary installed until the caller terminates the isolated process.

Assertions and evidence:

1. Sessions → New profile → Serial connection template opens actual Device/Baud editor, remains editable while native list is delayed, and has correct 8N1 defaults.
2. Canceling a new editor does not persist its profile. A new Ask every time profile is written to the actual fixture config with no selected device or baud.
3. Selecting a COM and canceling the second-level Baud modal does not open any port or mutate the saved profile; the dismissal does not escape as an unhandled promise.
4. The same profile can be opened twice with different temporary COM/baud selections. Both reach the synthetic deny-only open with exact 8N1 settings; original connection errors render in the terminal and local diagnostic event. The saved Ask fields remain blank and the fixture config contains no temporary ports.
5. Empty enumeration and enumeration failure differ visibly, and the Device/Baud editor remains manually editable even when no device is returned.
6. Produce `serial-profile-gui.json`, synthetic-device screenshots and failure evidence. Explicit fields `physicalSerialOpenTested=false`, `physicalSerialRxTxTested=false` distinguish simulation from hardware validation. Never report a synthetic deny-only native-open call as a successful physical connection.

The separate boundary guard unit tests run anywhere, without a package or device:

```sh
node --test ci/winddeck-package-smoke/serial-profile-gui.test.mjs
```

Only after the actual Windows GUI driver passes against the exact RC6 artifact should this count as packaged GUI acceptance. Physical CH340/other adapters, COM open, RX/TX and hotplug remain separate real-machine validation.
