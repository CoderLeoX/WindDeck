# RC24 unreleased startup-failure evidence

Product 24d2fcc93a388f1b5edce9a4d6bc5ad1043fe718, tree fa694a19f6cc7bd55210506a7c1c361e9eb1fe3c.
**Unreleased and blocked: do not install.**

- Complete exact Windows source build 53028158204 / CI 59619fa865e03e41485b01873d514b04ae3222c4; 659/659 TAP, two health, ten Windows JIT. Candidate 18357430070 SHA ffdac165e560f41e1d812bb188166fcd22e6d2d207a89db172cf15b2dbe3e8bd (355848855 bytes); source 18356452057 SHA aae7c45f5b392acf8af8e61146e615d42e603b362b5cef5e1d2ffbac3a78e126 (92632 bytes). All six members independently checked. Binding 4391f8b418e29f9ffe0a9bc192636953fc048bb8dd4e6b773058e87f274002f4.
- Prior CI-only failed source artifact 18354367478 (mock querySelectorAll) and 18356445169 (3 exact LF→CRLF clipboard separators) rewrote tests temporarily then restored original source.
- Same-package native runs 53031288671 (legacy), 53031252407 (connections), 53031306220 (SFTP), 53031326861 (native log/serial), 53031270258 (Workbench) fail startup and do not establish a usable package.
- Actual portable diagnostic archive 18356358581 SHA585db0377beb7a72abe4edad619c8bbc023c5b8b7490b08a3a0c8a9568c91b62. Actual installer diagnostic archive 18357716310 SHAf96c2d0eb8ec6e5e9e2737e8d47132b9104615ab050088ca90df0b42466c3282. Both independently downloaded and verified.
- Both actual Chromium console: Unhandled Promise rejection: Cannot access 'HotkeysService' before initialization; ReferenceError at tabby-core/dist/index.js:20746:9.
- Exact shipped bundle: SelectorService ctorParameters and design:paramtypes at 20742–20750 eagerly reference HotkeysService; declaration 21621. Eager runtime DI cycle HotkeysService→AppHotkeyProvider→ProfilesService→SelectorService→HotkeysService. Independently scanned emitted metadata in core/terminal/SSH/serial; sole later-class reference. Source JIT fixture did not instantiate full bundled provider graph and could not catch failure.
- Fix only lazy terminal-safe selector runtime dependency; actual provider graph regression, exact product child, both portable and installed smoke before remaining native fanout. No force, no main promotion.
