# Offline release evidence

`npm run release:evidence` is a read-only preflight for a software package candidate. It does not publish, sign, upload, contact a registry, or grant legal clearance.

The check builds the current source, runs `npm pack --dry-run --json`, and validates the resulting file list against the `package.json` allowlist. Runtime JavaScript is limited to `dist/src` and `dist/scripts`; the package may carry the project README, licenses, notices, citation and security policy. If `bundledDependencies` is declared, only the exact lockfile-verified, non-development dependency closure may appear under those package roots; arbitrary `node_modules` content remains rejected. Source TypeScript, tests, workflows, `AGENTS.md`, research evidence, trust material, `.local` state, and private workspace paths are rejected by the validator.

It also reconciles every non-development lockfile package with its installed manifest, checking exact installed version and a declared license. Direct production dependency names must be represented in `THIRD-PARTY.md`. The report includes package and lockfile SHA-256 values and returns `legalStatus: not-cleared`; this is inventory evidence, not a transitive rights, vulnerability, provenance, signing or release-approval decision.

The current synthetic/local result from the checked-in source was 98 allowlisted files, 847,068 unpacked bytes, three production lock entries, zero installed-version mismatches, zero missing installed manifests, zero missing licenses and zero direct notice gaps. The prior unrestricted dry-run contained 360 files, including tests, source, workflows and research evidence. These counts are measurements of this checkout and are not a release claim.

The remaining M6 gates are authoritative ownership and field-rights review, complete transitive notice/source review, dependency security/provenance review, genuine signing, publication fencing, and clean-client acceptance. The check must not be interpreted as clearing any of them.

## Locked dependency freshness

On December 14, 2026 UTC, a bounded npm registry check at `ff5b9a7835f876e8620b636cf3f7b0a349a46e4e` identified compatible development updates to ESLint 10.17.0 and typescript-eslint 8.75.0. The linter update preserved every production lockfile entry. The baseline npm audit reported zero known vulnerabilities for that installation. This check covers one repository health observation. Recurring protected health checks and M6 release acceptance remain open. [ESLint release notes](https://eslint.org/blog/2026/12/eslint-v10.17.0-released/) · [typescript-eslint releases](https://github.com/typescript-eslint/typescript-eslint/releases)

The separate MCP SDK 2.5.0 candidate adds the OpenTelemetry API 1.9.1 to the bundled closure. The installed dependency includes its Apache-2.0 license. npm verified all four locked production packages with no missing or invalid registry signatures. The application leaves telemetry disabled. A local stdio handshake and index-status call completed with registered sentinel tracing and metrics providers that were never used. This dependency validation does not clear M6 release rights, signing or publication. [MCP SDK 2.5.0 release notes](https://github.com/modelcontextprotocol/typescript-sdk/releases/tag/v2.5.0)

The read-only freshness command completed a local registry observation on December 14, 2026 at 07:34 UTC. Lock SHA-256 `4f297158af56d2eba3739b9f60c5e93b3ac5d36a880d910f65b199955880e7ed` bound 106 entries across 103 package names, including eight direct dependencies. Sixty-six pins matched the registry's latest tag and 40 differed. Every registry lookup completed. The report records tag observations. Compatibility, advisories and license changes require their own review. Protected recurring observation remains open.

The Node declaration refresh selects `@types/node` 24.19.5 from the supported Node 24 line and locks its development-only `undici-types` requirement at 7.24.6. The verification runtime remains Node 24.24.0 and all four bundled production dependencies retain their exact lockfile entries. [Node declaration versions](https://www.npmjs.com/package/%40types/node?activeTab=versions) · [Node 24.24.0 release](https://nodejs.org/en/blog/release/v24.24.0)

## Citation schema evidence

The development `CITATION.cff` with SHA-256 `315ee7c57dba651c78e5e4602829f5e73052b338a818cd54bdd989a93a5815b4` passed the published CFF 1.2.0 schema using Python jsonschema 4.26.0 with Draft 7 and format checking. The pinned schema SHA-256 is `0b8d22140da702d766df318dcff3a91af2f39521298dcf36d76315fd99cc169b`. Removing the authors, changing the CFF version, and substituting a malformed project URL each failed validation. Recheck the actual release candidate citation after adding release-specific metadata. [Pinned upstream schema](https://github.com/citation-file-format/citation-file-format/blob/396f738fb025b1d8acdb02a56ffc923f95dc8999/schema.json)

## Installed release files and citation

The clean-install CI test requires the package manifest, documentation, citation, license texts and notices in the pack inventory, then compares their installed bytes with the source. It reads the installed MCP research resource and checks that the installed CLI returns the same citation and index snapshot. The test preserves null release and catalog-license fields and never grants legal clearance.

The local Node 24.24.0 candidate installed offline with archive SHA-256 `b234ed0b65f51e44d99d26faf305ad801f5b91d0acf4841a521476e99f7fcf0c` and 1,112 files. The installed CFF digest was `315ee7c57dba651c78e5e4602829f5e73052b338a818cd54bdd989a93a5815b4`. The CFF member from an independently packed, byte-identical archive passed the pinned official CFF 1.2.0 schema. The release rights, signing and immutable-client gates remain open.
