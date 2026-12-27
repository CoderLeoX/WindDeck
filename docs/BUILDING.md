# Building WindDeck from source

[README](../README.md) · [简体中文](../README.zh-CN.md)

WindDeck uses the inherited Electron / Angular / TypeScript monorepo and
Yarn lockfiles. Windows x64 is the first packaging target. These are
developer build instructions, not a promise of a fully qualified independent
release. The exact independent GitHub Actions workflow, tool versions and
release manifest are the authority for a reproducible package.

## 1. Prepare a clean checkout

Clone the complete WindDeck repository via GitHub's Code button, then
enter its root directory. Prefer a full clone with tags for build metadata.
Check that the working tree is clean and use the intended commit or tag.

```sh
git status --short
git rev-parse HEAD
git fetch --tags
```

Do not build from a patch-only checkpoint branch and do not import a real
existing terminal profile into a build fixture.

## 2. Prerequisites (Windows x64)

- Git, x64 Node.js and Yarn Classic. The upstream build workflow uses Node
  22; use the exact supported version pinned by WindDeck CI for an RC.
- Python 3 and Visual Studio 2022 C++ desktop build tools / Windows SDK
  for native Electron and serial modules.
- Rust toolchain if building the native SSH components from source, as
  called for by the exact CI procedure.
- Sufficient disk space for Electron dependencies, native builds and packages.

Root and application lockfiles are intentional. Do not upgrade dependencies
or replace native prebuilds on the fly to make an RC build pass. Network
dependency failures should be resolved explicitly.

## 3. Build and test developer source

The following inherited source commands are a development starting point.
Use the independent CI's locked install and native preparation if it
specifies additional steps.

```powershell
yarn install --frozen-lockfile
yarn run build
yarn run test:unit
yarn run test:ssh-term
```

For interactive source development, the inherited `yarn start` command
starts a development renderer. Run it only from a disposable Windows
account or VM; it is not the production portable package or an acceptance
test for application isolation.

The integrated release test matrix must also run the focused serial,
recording, XMODEM, workspace, identity and native mock-binding checks.
Consult the exact CI run and test manifest rather than assuming the
general unit command covers all module tests. Hardware and actual UI
checks remain a separate gate.

## 4. Build unsigned Windows packages

The inherited packaging entry points are:

```powershell
$env:ARCH = 'x64'
node scripts/prepackage-plugins.mjs
node scripts/build-windows.mjs
```

The production runner prepares locked native modules, portable runtime files
and required notices before packaging. For an independent RC, use its
approved workflow to generate artifacts and the SHA-256 manifest; do not
supply upstream signing, publishing, update or analytics credentials.
Verify the packaged application's independent identity and actual runtime
bootstrap, not only the build process exit code.

The planned independent artifact convention is:

- `winddeck-<version>-setup-x64.exe`
- `winddeck-<version>-portable-x64-with-crt.zip`
- `SHA256SUMS` and the exact required license/notice attachments.

Local build output is normally in `dist/`. A package copied manually
from that directory has not necessarily passed the full RC workflow.

## 5. Independent runtime identity

The independent Windows source identity is:

- Application ID / Windows AUMID: `io.github.coderleox.winddeck`.
- Executable: `WindDeck.exe`.
- URL scheme: `winddeck://`.
- Portable data marker: an adjacent `data-winddeck` directory.
- Independent application data and SSH credential-service namespace.

These are source design values; qualify the actual binaries and OS
registration behavior with disposable fixtures. Do not share Tabby's
profile path, registry keys or credential service. Never automatically
migrate old Tabby/Terminus data.

## 6. Project layout

| Path | Responsibility |
|---|---|
| `app/` | Electron application, main process, renderer bootstrap |
| `tabby-core/` | Inherited core UI, profiles, tabs, workbench |
| `tabby-terminal/` | Terminal rendering and sessions |
| `tabby-serial/` | Serial workbench, recording, file transfer |
| `tabby-ssh/` | SSH sessions, profiles and transport |
| `tabby-electron/` | Host/platform integration |
| `build/`, `scripts/`, `.github/` | Packaging, build tooling and CI |

The inherited internal module names are preserved for source and plugin
compatibility. They do not dictate WindDeck's independent application
identity.

Upstream Actions definitions are retained as inactive references under `docs/upstream-ci/`. Only a separately reviewed WindDeck workflow may be enabled. See [source provenance](SOURCE-PROVENANCE.md).

## 7. Acceptance before publishing

See [release checklist](RELEASE-CHECKLIST.md). A production-mode renderer
launch must reach the normal UI, not safe mode; verify actual controls and
review complete logs. Package hashes, license files, application identity,
Windows installation/uninstallation and real device tests are separate gates.
