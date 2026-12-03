# Licensing scope

Normative scope for Winbin-MCP, independently maintained by Ryan Creecy. Initial copyright year: 2026. Canonical repository: https://github.com/rcreecy/winbin-mcp. These accepted selections supersede the earlier unresolved license proposals. They do not establish ownership, source access rights or permission to publish third-party material.

## Scope boundaries

| Material | Selected license and boundary |
|---|---|
| Original implementation in `src/`, `scripts/`, original tests in `test/`, build configuration and `.github/` workflows | `Apache-2.0`; root [LICENSE](../LICENSE). Generated JavaScript follows its original source. Third-party fixtures and embedded material retain their own rights. |
| Original prose documentation, including root Markdown files, `docs/**/*.md`, original methodology publications and `trust/README.md` | `CC-BY-4.0`; [canonical text](../LICENSES/CC-BY-4.0.txt). Code examples that implement software are under `Apache-2.0`; quoted upstream material is excluded. |
| Original project-authored citation and attribution metadata, including `CITATION.cff` | `CC-BY-4.0`; factual identity values do not become exclusively owned. |
| Eligible generated metadata databases and their database structure/arrangement as distributed | Target `ODC-By-1.0`; [canonical text](../LICENSES/ODC-By-1.0.txt), only after [publication review](METADATA-LICENSING.md). No current catalog release is approved by this selection. |
| Checked-in JSON evidence, checkpoints, manifests and public trust material | No blanket root license grant. Project-authored expressive evidence may be separately marked `CC-BY-4.0` after rights review. Source assertions, factual observations and upstream keys/certificates remain subject to their provenance and applicable rights. See [THIRD-PARTY](../THIRD-PARTY.md). |
| Dependencies, copied or quoted upstream material, Microsoft-owned material and other third-party artifacts | Existing applicable licenses, rights and restrictions; excluded from the project's outbound grant. |
| Canonical license texts in `LICENSE` and `LICENSES/` | Unmodified legal instruments under their publishers' applicable terms; not relicensed as project documentation. |

Directory placement alone cannot override an explicit third-party notice. New material outside these categories must declare its scope before acceptance. New eligible data releases must carry their own scope notice; the repository's root Apache license must never be inferred for a catalog, raw upstream content or documentation. SPDX headers are useful for mixed-scope files or copied material; adding redundant headers to every original file is unnecessary.

The canonical SPDX spelling of the database license is `ODC-By-1.0` ([SPDX](https://spdx.org/licenses/ODC-By-1.0.html)). The accepted ODC-BY-1.0 selection refers to that license.

Canonical license files preserve publisher bytes, including trailing whitespace and final blank lines. Do not run whitespace fixes or template substitutions on them. Exact-byte tests take precedence over formatting checks for these legal instruments.

## Permitted uses and limits

The accepted licenses permit commercial and noncommercial uses, including security vendor adoption, within their respective grants and conditions. No custom commercial restriction, copyright assignment, exclusive research right or requirement to disclose independently developed proprietary software is added. Copyright remains with the applicable holders. Preserve notices and comply with each applicable license when redistributing licensed material. Citation requests in [RESEARCH-ATTRIBUTION](RESEARCH-ATTRIBUTION.md) add no license condition.

Apache-2.0 governs original software and contains its own copyright, patent and redistribution conditions. CC-BY-4.0 governs original documentation and requires attribution and modification notices when sharing under its grant. ODC-By-1.0 governs eligible database rights, not software or a blanket copyright license over individual contents. None grants rights the licensor lacks, claims ownership of independently obtainable facts, or conveys Microsoft or other third-party intellectual property. The canonical texts govern; these explanations do not modify them. See [Apache legal text](https://www.apache.org/licenses/LICENSE-2.0), [CC legal text](https://creativecommons.org/licenses/by/4.0/legalcode.en) and [ODC legal text](https://opendatacommons.org/licenses/by/1-0/).

## Maintainer publication prerequisites

Software and documentation license selections are accepted. Publication remains subject to copyright ownership verification by the maintainer. In particular, verify employment agreements, invention assignments, work-for-hire obligations, use of employer resources and any required employer consent. No evidence satisfying this prerequisite is recorded by this policy. Do not infer employer sponsorship, ownership, endorsement or affiliation from the author identity.

Metadata publication additionally requires the field/source rights assessment in [METADATA-LICENSING](METADATA-LICENSING.md), approved release scope and the existing security/provenance gates. A selected database license, public URL, successful extraction, build attestation or copyright notice is not redistribution authorization. Record verified decisions and their supporting evidence before publication; unresolved prerequisites stay unresolved. No license selection enables release publication, external integrations or automated discovery.
