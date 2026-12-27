# Optional browser-demo prebuilt assets

Three upstream prebuilt browser-demo assets are intentionally not committed to WindDeck: `v86state.bin` (saved VM state, 24,541,292 bytes) `linux.iso` (demo Linux CD-ROM image, 5,666,816 bytes), and `v86.wasm` (prebuilt V86 emulator WebAssembly runtime, 2,025,748 bytes). They are needed only for the optional browser-based V86 demonstration in `tabby-web-demo`, not the Windows desktop app or its installer. The desktop webpack configuration does not build this demo. Its source, other runtime assets and original attribution remain intact.

To run that optional demo, obtain the three original files from the official [Tabby source revision 4f0654da4b95ed5b68a34abd09e15d268535c82d](https://github.com/Eugeny/tabby/tree/4f0654da4b95ed5b68a34abd09e15d268535c82d/tabby-web-demo/data), save them here under their original names, and verify the exact bytes before use:

| File | SHA-256 | Git blob SHA-1 |
| --- | --- | --- |
| `v86state.bin` | `7d049fa95b6449fb531e690f974c6795a86748a8933a170a0089c7e2270ae515` | `04041e53023c006ea863ccc863d3e499760b776a` |
| `linux.iso` | `9d2060dd6ef1b13e5eefbd9af065129502f8277fb335bf205f3b925c2085c5db` | `aec09640d635bd245f1df1b22ddd05731d08722e` |
| `v86.wasm` | `b22bd48eabd16e18edf4aa106c5cff9ccd3fc3e94b5031cf74f2be86df2b8697` | `9ac086240ad45a11e27ea19631f73eafca02dd8e` |

For example, from a separate official Tabby checkout, run `git show 4f0654da4b95ed5b68a34abd09e15d268535c82d:tabby-web-demo/data/v86state.bin` `git show 4f0654da4b95ed5b68a34abd09e15d268535c82d:tabby-web-demo/data/linux.iso`, and `git show 4f0654da4b95ed5b68a34abd09e15d268535c82d:tabby-web-demo/data/v86.wasm`, redirecting each output to its corresponding file in this directory. The optional assets retain the upstream distribution and license terms; they are not WindDeck runtime deliverables.
