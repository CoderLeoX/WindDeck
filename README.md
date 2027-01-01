# Retired RC history archive

This non-product archive retains the exact branch tips of obsolete RC1–RC26 development and QA refs. It is a history/provenance ref, not a runnable product branch and not a release. The parent graph preserves all archived commits and their original trees, including rejected candidates and QA fixtures.

- `retired-refs.tsv`: exact historical branch name and commit SHA, sorted by branch ref. A listing means the ref was selected for retirement; actual deletion status is not implied by archival alone.
- `retained-refs-at-snapshot.tsv`: snapshot of branches excluded from retirement (main, original/non-RC branches, accepted RC27 and active RC28, five evidence/link branches). New branches or later updates are not covered by this historical snapshot.
- `independent-parent-tips.txt`: minimal independent parent tips covering all selected commits. The archive's chain of documentation-only commits makes all original tips reachable; this must be verified before any deletion.
- No tags, releases, main, user branches, current development or known evidence links are retired.

To inspect an archived branch, use its exact commit SHA, e.g. `git show <SHA>` after fetching this archive. To restore its former name when intentionally needed, use `git branch <historical-name> <SHA>` locally and explicitly push the newly restored ref if desired. Do not overwrite an existing branch. A product's official validation document retains exact tested artifact and source identities; this archive does not extend the lifetime of GitHub Actions artifacts.
