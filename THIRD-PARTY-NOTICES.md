# Third-party notices

WindDeck's root source incorporates MIT-licensed Tabby code. The original
Tabby copyright notice and full license are in [LICENSE](LICENSE); exact
source provenance is in [NOTICE.md](NOTICE.md).

The components below are important distribution notices, not an exhaustive
software bill of materials. The final release must include the actual
dependency/component inventory from its locked source and packaged binary.

| Component | Source / notice boundary |
|---|---|
| Tabby | [Pinned MIT source](https://github.com/Eugeny/tabby/tree/4f0654da4b95ed5b68a34abd09e15d268535c82d). Preserve the original license and attribution. |
| Electron and Chromium | [Electron](https://github.com/electron/electron). Preserve the exact Electron license and Chromium third-party notice file included in the packaged runtime. |
| Clink (if bundled on Windows) | [Clink v1.7.6 source](https://github.com/chrisant996/clink/tree/d9907d63aa0badd094043e71daae2269c81d0ac2), distributed under GPLv3. Retain its license, changes/notice text and the relevant source provenance. Review applicable source-distribution obligations for actual release packaging. |
| Other Node/native/build dependencies | Use the actual root/app lockfiles and packaged dependency inventory to identify versions, licenses and notices; preserve the corresponding texts. Relevant packages include serialport, terminal rendering libraries, russh and node-pty. |
| Microsoft Visual C++ runtime (if bundled) | Include redistributables only under the applicable redistribution terms; preserve the required notices and verify the exact included files and eligibility before distribution. |

## Release gate for notices

- Preserve the complete upstream Tabby MIT copyright and license.
- Include the exact notices and license files for bundled Clink and
  Electron/Chromium, if present, plus source references.
- Generate a complete dependency/license inventory from the exact locked
  build and ensure bundled binary notices correspond to its components.
- Retain required copyright/notice text and verify every attached notice
  against the actual released archive and source.
- Verify rights to distribute any platform runtime, binary or artwork.
- Do not include WindTerm proprietary binaries, logos, closed code or
  reverse-engineered proprietary implementation.

A release must not be called compliant simply because a root MIT file is
present. The release maintainer should review the final distribution's
specific license obligations and included files.
