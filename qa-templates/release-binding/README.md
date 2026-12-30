# WindDeck immutable Windows QA binding template (inactive)
 
This directory is deliberately **not** under `.github/workflows`. It is a QA-only template/checkpoint, not a product source change or a runnable Actions definition.

## Staging a candidate

1. Freeze the product commit/tree and functional source projection separately from all CI. Build once from that exact commit. Confirm the actual build concluded success and obtain its run/CI IDs and both immutable artifact ID/name/size/digest values.
2. Create one `release-binding.json` from the example schema. Record the exact candidate version, source/build/artifact identity, source test counts (at least the RC17 floors, without silently dropping tests), and SHA256 of the three generic scripts. Never put tokens, credentials or signed download URLs in the manifest.
3. In the independent QA branch, install copies:
   - `rc9-exact.ps1` -> `ci/winddeck-package-smoke/rc9-exact.ps1`
   - `windows-winddeck-install-smoke.ps1` -> `ci/windows-winddeck-install-smoke.ps1`
   - `release-binding-preflight.py` -> `ci/winddeck-package-smoke/release-binding-preflight.py`
   - actual binding -> `ci/winddeck-package-smoke/release-binding.json`
   - copy `acceptance.template.yml` to the independent workflow filename; replace only the two explicit placeholders `__RELEASE_BINDING_SHA256__` and `__ACCEPTANCE_BRANCH__`.
4. Before triggering, verify every script hash/manifest byte and the rendered YAML. All ten previous job groups remain; the RSA six-case matrix expands to fifteen legacy Windows jobs. One Ubuntu preflight validates the manifest and exact read-only GitHub identity before those jobs fan out. Every Windows group independently verifies both archive IDs/metadata/SHA256, source/build/tree/projection, exact TAP counts and package member hashes, then runs its existing real GUI/protocol/installer checks. Preserve distinct specialized QA jobs and use this same manifest byte-for-byte there; no product rebuild.
5. No credentials are required for offline replay. Obtain the **public** original RC17 source-build evidence archive using its artifact ID from `release-binding.example-rc17.json`, verify the digest, and run:

```sh
python3 verify-template-replay.py --evidence-zip /path/to/rc17-source-evidence.zip
```

The offline test parses the actual source archive, checks 524 TAP + 2 health results and version/source binding, tests mock read-only GitHub metadata, checks 14 negative cases, and checks all 15 legacy job expansions remain. It requires Python3 and PyYAML. The generic PowerShell verifier itself still requires its first real Windows CI execution; offline replay is not proof of a live Windows gate. The existing tested RC17 acceptance remains unchanged. No trigger, source merge, formal release or hardware certification is implied.
