# Contributing to WindDeck

Thank you for helping build a practical, reliable terminal workbench.

## Before opening a pull request

1. Open or discuss an issue with the expected behavior, actual result and a
   minimal reproducible scenario. For UI changes, describe the workflow and
   make accessible, maintainable changes instead of copying another app's
   appearance or resources.
2. Work from a clean branch of the complete source, preserve the locked
   dependencies, and keep the diff focused. Avoid unrelated package and
   formatting churn.
3. Include tests and report their actual scope. Software simulation,
   Windows package launch, full GUI interaction and physical hardware
   acceptance are different results.
4. For serial work, test against mock bindings or a dedicated disposable
   adapter first. Keep ownership/cancellation explicit and never send
   boot/flash commands implicitly. For SSH, use a local or authorized
   fixture and preserve host-key verification and credential isolation.
5. For recording changes, assert byte-for-byte output, date-boundary
   behavior, cancellation/close, disk failure handling and no lost data
   under the claimed test conditions.
6. Preserve the source copyright and applicable third-party licenses.

## Evidence and privacy

Do not commit passwords, private keys, access tokens, personal profile
files, customer or company logs, real device addresses, credentials, or
proprietary firmware/source. Use a synthetic reproduction and redacted
screenshots when practical. Do not attach confidential raw serial logs
to a public GitHub issue.

WindDeck is independently developed from open-source foundations. No
WindTerm proprietary binary, recovered implementation, copied artwork,
or closed resource may be contributed.

## Test and review expectations

- State the exact source commit and test environment.
- Include pre-fix failure evidence where practical and post-fix regression.
- For UI changes, verify Windows scaling, light/dark themes, keyboard and
  mouse interaction; don't claim native validation from source inspection.
- For packaging, verify artifact SHA-256, license notices, independent app
  identity, installer and portable behavior, and no overwrite of old data.
- Follow [build instructions](docs/BUILDING.md) and the
  [release checklist](docs/RELEASE-CHECKLIST.md).

Contributions are expected to continue under the project's MIT source
license, preserving applicable third-party notices and original copyrights.
Please only submit work you are authorized to share.
