# Offline release evidence

`npm run release:evidence` is a read-only preflight for a software package candidate. It does not publish, sign, upload, contact a registry, or grant legal clearance.

The check builds the current source, runs `npm pack --dry-run --json`, and validates the resulting file list against the `package.json` allowlist. Runtime JavaScript is limited to `dist/src` and `dist/scripts`; the package may carry the project README, licenses, notices, citation and security policy. If `bundledDependencies` is declared, only the exact lockfile-verified, non-development dependency closure may appear under those package roots; arbitrary `node_modules` content remains rejected. Source TypeScript, tests, workflows, `AGENTS.md`, research evidence, trust material, `.local` state, and private workspace paths are rejected by the validator.

It also reconciles every non-development lockfile package with its installed manifest, checking exact installed version and a declared license. Direct production dependency names must be represented in `THIRD-PARTY.md`. The report includes package and lockfile SHA-256 values and returns `legalStatus: not-cleared`; this is inventory evidence, not a transitive rights, vulnerability, provenance, signing or release-approval decision.

The current synthetic/local result from the checked-in source was 98 allowlisted files, 847,068 unpacked bytes, three production lock entries, zero installed-version mismatches, zero missing installed manifests, zero missing licenses and zero direct notice gaps. The prior unrestricted dry-run contained 360 files, including tests, source, workflows and research evidence. These counts are measurements of this checkout and are not a release claim.

The remaining M6 gates are authoritative ownership and field-rights review, complete transitive notice/source review, dependency security/provenance review, genuine signing, publication fencing, and clean-client acceptance. The check must not be interpreted as clearing any of them.

## Citation schema evidence

The development `CITATION.cff` with SHA-256 `315ee7c57dba651c78e5e4602829f5e73052b338a818cd54bdd989a93a5815b4` passed the published CFF 1.2.0 schema using Python jsonschema 4.26.0 with Draft 7 and format checking. The pinned schema SHA-256 is `0b8d22140da702d766df318dcff3a91af2f39521298dcf36d76315fd99cc169b`. Removing the authors, changing the CFF version, and substituting a malformed project URL each failed validation. Recheck the actual release candidate citation after adding release-specific metadata. [Pinned upstream schema](https://github.com/citation-file-format/citation-file-format/blob/396f738fb025b1d8acdb02a56ffc923f95dc8999/schema.json)
