# RC22 receive packaged Windows QA (inactive fixture template)

The template extends the existing exact package smoke runner only after its prior SSH, serial-profile and XMODEM upload gates pass. No product source, installer, COM device, user profile, or workflow schedule is modified by this fixture branch.

Use the existing immutable release binding and disposable Windows GitHub Actions runner conventions. Before dispatch, bind the **actual integrated RC22 source and artifact SHA**, pin the files below in the binding, run the existing old checks, then run the updated `xmodem-package-smoke.mjs` with the same args. The supplied Python runtime must be available in the runner; it uses only Python standard-library `binascii.crc_hqx` for independent frame CRCs in the new receive gate. Existing SSH fixtures still require their existing Python dependencies.

- `xmodem-receive-gui.mjs`: exact real SerialTab UI, synthetic only native COM294, independent CRC1K+128 payload, strict wire-control/held-drain/late-read and cleanup evidence, no physical serial fallback.
- `rc22-receive-native-dialog.ps1`: actual owned native Windows SaveDialog and explicit endpoint+destination confirmation, native/default Cancel witness. It rejects non-CI use, any destination outside the exact isolated test root, and unknown dialogs.
- `xmodem-package-smoke.mjs`: adds the gate after all prior upload assertions. Uses existing owned process cleanup and firewall isolation.

Expected successful evidence: `rc22-xmodem-receive-gui.json` includes chooser Cancel and confirmation default Cancel zero TX; CRC1K/128 padded file exact SHA and expected control `43 06 06 06`; race destination preserved; local panel Cancel and single-pane terminal Ctrl+C during held final ACK drain each produce only `43 06 06`, deliver and quarantine 24 late synthetic bytes while drain is held, produce no file; final device close, exclusive Windows file handle probes, synthetic binding restore and cleanup.

This template has passed JS syntax and a local rehearsal of its independent synthetic serial peer state machine against the exact receiver/controller from product candidate `f68b5ae494fd4fcf1f0bb0c086e8c3baee66b621`: 4/4 success/race/held ACK cancellation scenarios, late binary 24/24 delivered and no extra TX. It has **not yet run on the actual integrated RC22 Windows package**. The Windows native dialog fixture is intentionally strict; failures must be investigated without bypassing or fabricating the dialog's selection/consent or physical hardware tests.
