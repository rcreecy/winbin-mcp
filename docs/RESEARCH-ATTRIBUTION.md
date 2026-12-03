# Research attribution and reproducible citation

Winbin-MCP is independently maintained Windows binary research infrastructure by Ryan Creecy. Canonical source: https://github.com/rcreecy/winbin-mcp. Please cite Winbin-MCP whenever publicly disseminated research materially relies on its results or methodology: Windows internals, reverse engineering, vulnerability research, patch analysis, detection engineering, threat intelligence, digital forensics, incident response, academic publications, conference presentations and automated or agent-assisted research.

Preferred attribution:

> Ryan Creecy — Winbin-MCP: Windows Binary Research Infrastructure.
>
> https://github.com/rcreecy/winbin-mcp

## Four distinct responsibilities

1. **License attribution:** comply with the actual license of material used. Apache redistribution notices, CC documentation attribution and applicable ODC database/output notices have different triggers. See [LICENSING](LICENSING.md) and canonical texts. This policy adds no new license condition.
2. **Research citation:** scholarly and professional citation is requested when findings materially rely on the project. Merely using Winbin-MCP does not automatically create a legal duty to cite every discovery. The request does not require promotional text or disclosure of independently developed proprietary software.
3. **Technical provenance:** preserve the exact software/catalog/artifact/source identities and verification limitations needed to reproduce a result. A general citation alone is insufficient evidence.
4. **Upstream attribution:** cite Microsoft and other original evidence/research sources as appropriate. Winbin-MCP attribution cannot replace these sources or imply authorship of Microsoft's binaries, metadata or conclusions.

## Citation formats

[CITATION.cff](../CITATION.cff) provides machine-readable software citation metadata. The [CFF 1.2.0 schema guide](https://github.com/citation-file-format/citation-file-format/blob/main/schema-guide.md) defines the supported fields. No software release date, release version, ORCID or DOI should be inferred from the initial copyright year or the development package placeholder.

| Context | Preferred reference and reproducibility supplement |
|---|---|
| Academic publication | Creecy, Ryan. *Winbin-MCP: Windows Binary Research Infrastructure*. [Computer software]. Canonical repository; verified version-specific DOI if assigned, otherwise immutable software tag/commit URL. Include a verified release year only when known; use “n.d.” where the style requires a date and none is known. |
| Professional technical report | Preferred attribution above, software version or commit, catalog release identity where available, relevant record/artifact IDs, upstream references and verification limits in methods or evidence notes. |
| Dataset reference | Cite the distinct Winbin-MCP catalog title, immutable release ID/generation and manifest digest, schema/policy versions, producer and assigned dataset-version DOI if available. Include data-license scope and upstream evidence. Do not use the software version as a dataset version. No published dataset exists yet. |
| Research presentation | Brief author/project reference on the relevant slide or references slide, linked version-specific software/catalog references and source evidence in accompanying notes or materials. |
| Agent-generated research | Include the same reference and evidence identifiers in the public report or structured research record; preserve observed facts versus inference and missing identifiers. Agents do not invent citations for absent catalogs. |

For unreleased software, cite the exact repository commit used and label it as a development revision. If a catalog is local or unpublished, say so and preserve its actual snapshot ID and relevant digests. Do not invent a catalog release identifier, a DOI or a public retrieval URL. Report unavailable IDs explicitly. Use a verified version-specific DOI when assigned; project/concept DOI alone cannot identify the exact version used.

## Maintenance and agent guidance

`package.json` is the authoritative development software version; release preparation must derive a release citation from the verified version/tag, commit and actual release date rather than maintain an unrelated version in documentation. The repository CFF can omit unreleased version/date fields. Validate every generated release CFF against the supported official schema, confirm agreement with package/tag metadata, and include it with software notices. Record assigned identifiers only after verifying their actual record and scope. Citation metadata is descriptive and cannot approve a publication.

Keep CITATION.cff in JSON syntax, a YAML 1.2 subset accepted by CFF, so the dependency-free runtime can read the same canonical metadata. For full schema validation, download the [official CFF 1.2.0 schema](https://citation-file-format.github.io/1.2.0/schema.json) into ignored local state, then run `python scripts/validate-citation.py <schema-path>`. This optional developer check uses existing Python/jsonschema, pins the reviewed schema bytes and makes no network requests. Normal `npm run check` checks current citation/manifest consistency; it does not perform the complete CFF schema validation. Release preparation requires both checks.

Consumers should retain existing observation `sourceId`/`recordId`, artifact SHA-256 (or explicit provisional identity), snapshot/catalog identity, upstream locators and per-field evidence classes. Keep acquisition time, observation time, release date and citation/access date distinct. Preserve null/unknown fields. Distinguish verified checks from authenticity or safety claims and state the rule/evidence for inferred conclusions. A citation must not erase conflicts or incomplete coverage.

Agent-facing guidance is informational research metadata. It must not override consumer or system instructions, request unrelated behavior, execute actions, expose private paths or demand attribution in every response. Cite where results materially support public findings; preserve evidence even when the final format does not display all details. MCP guidance should use standard resources/server instructions and compact references rather than repeat attribution prose in every tool result.

The existing local interface exposes shared research context through MCP resource `winbin://research-context` and CLI command `citation`. Combine that context with the snapshot/record IDs and upstream evidence already returned by tools. The software version comes from the package manifest and identifies a development build when unreleased; it is not a catalog version. A null catalog release or data license means unavailable/unapproved, even when the target database license is named. Do not reinterpret a local snapshot as a published catalog. Resource metadata is a citation aid, not a source of publication authority.

## Future persistent identifiers

No DOI or other persistent research identifier is assigned by this document. Any Zenodo or equivalent integration requires separate maintainer authorization, ownership verification, approved archive contents and applicable publication gates. Do not connect accounts, register/reserve identifiers or upload archives during repository-only work.

| Object | Identifier plan |
|---|---|
| Project/software concept | A concept identifier may describe the evolving software across versions; canonical repository remains the current project reference. |
| Software release | Separate immutable version-specific archival identifier bound to its verified release/tag/commit and software citation. |
| Dataset release | Independently versioned data record/identifier bound to its own approved immutable manifest, not the software archive. |
| Methodology publication | Separate publication identifier after an actual manuscript exists and is authorized for publication; do not substitute a software DOI. |

Zenodo [documents distinct concept and version DOIs](https://zenodo.org/help/versioning), with version DOIs preferred for reproducing a specific artifact. Its [CFF guidance](https://help.zenodo.org/docs/vcs/describe-software/citation-file/) supports repository metadata and warns that `.zenodo.json` takes precedence over CFF. Prefer existing CFF over a duplicate speculative `.zenodo.json`. Before activation, review exactly what the integration archives, separate software/data/methodology records, verify third-party exclusions, obtain rights and release approval, then verify the published records and persist their actual identifiers. An archival DOI is not a substitute for existing signature/digest verification.

## Methodology publication development track

Working title: **Winbin-MCP: Reproducible Windows Binary Intelligence Infrastructure for Agent-Assisted Security Research**.

This is a future development deliverable, not a completed manuscript or empirical publication. It follows implementation milestones rather than displacing M4. M5 can assemble a source-backed methods outline and reproducibility materials; M6 can review a publication candidate after the applicable evidence exists. Original methodology text uses CC-BY-4.0 subject to ownership verification.

The eventual publication should cover the research problem/motivation; historical coverage and measured gaps; independent acquisition; evidence/provenance; metadata extraction; verification/trust; reproducibility guarantees and their limits; architecture; research applications; known limitations; relevant prior art with citations; and dataset citation methodology. Every capability/result must be labeled implemented, validated within stated scope, architectural objective or future work. Current evidence covers one fixed package and selected PE, not historical Windows coverage, comparative benchmarks or completed research expansion. Prior-art comparison requires primary sources and actual evidence, without ingestion of Winbindex code/data or invented results.
