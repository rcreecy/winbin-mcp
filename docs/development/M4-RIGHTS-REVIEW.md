# Metadata review packet

Recorded 2026-12-03. Scope: the existing one-package KB5045520 x64 observation and twelve fields only. This packet collects facts and proposed review actions; it is not source-rights clearance, release authorization or a Microsoft license grant. No proprietary payload or raw upstream document is included.

## Ownership evidence

Reference: `maintainer-independent-work-2026-12-03`. Reviewer/source: `rcreecy (maintainer)`, in the project discussion. Asked whether the work was independent personal work or had outstanding employer/other ownership questions, the maintainer answered: “yes, my own indepdnent work.” The statement was recorded at 2026-12-03T20:34:55Z. This supplies the maintainer's independent-work self-assessment. No private contract was requested, copied or independently audited; no human signature or DCO certification is generated.

The machine-readable [draft](evidence/m4-rights-review.draft.json) now references this evidence and reviewer. Its final decision/validity period and release-specific indexer revision remain unresolved while the complete source/field decision is prepared. This does not withdraw the recorded ownership statement or require repeating it. The source-rights question below is separate.

## Source terms evidence and discrepancy

The original generic Microsoft Terms of Use URL was an entry point for research, not an established applicable license. The [Catalog FAQ](https://www.catalog.update.microsoft.com/faq.aspx) links its Terms of Use through `https://go.microsoft.com/fwlink/?linkid=9482`, which was observed redirecting to [Microsoft copyright guidance](https://www.microsoft.com/en-us/legal/intellectualproperty/copyright). The FAQ separately refers to accompanying update/original software licensing. The [generic TOU](https://www.microsoft.com/en-us/legal/terms-of-use) was also inspected, but its applicability to the fixed acquisition was not established. The draft's operative `termsUrl` is now null rather than asserting the generic page applies.

The [KB5045520 article](https://support.microsoft.com/en-us/servicing/os/windows/setup-du/2024/10/kb5045520-setup-dynamic-update-for-windows-11-version-24h2-october-8-2024) describes the update, Catalog acquisition and selected file. None of these inspected sources established an explicit rule addressing publication of independently calculated hashes or the selected factual PE observations. This establishes neither permission nor prohibition. Access/contract terms, payload licensing and rights in derived factual metadata must be assessed separately. An applicable source-specific license or documented alternative lawful basis is still needed for the field decision.

[Source evidence](evidence/m4-rights-source-evidence.json) records four bounded primary-source fetches, timestamps, entity-byte counts/digests and the observed redirect chain. These are potentially dynamic HTML representations, not canonical legal-text versions. Their digests must not be inserted into `termsSha256` as if applicability had been resolved. Bodies were not persisted or redistributed.

## Field decision worksheet

All rows remain proposed, source-specific review candidates. The factual/derived nature and lack of payload redistribution define the proposed scope; neither replaces assessment of applicable terms. Preserve upstream references and avoid claiming exclusive ownership of individual facts.

| Exact field | Existing extraction method | Review scope |
|---|---|---|
| `classification` | computed | Project classification and its observed/inferred meaning. |
| `content.format` | observed | PE32/PE32+ identifier only; no resource text. |
| `content.machine` | observed | Numeric PE machine value. |
| `content.sha256` | computed | SHA-256 of actual file bytes; no payload grant. |
| `content.sizeOfImage` | observed | Declared PE SizeOfImage, not disk file size. |
| `content.timestamp` | observed | Raw PE timestamp, not verified build time. |
| `filename` | observed | Selected CAB member name. |
| `kb` | declared | Source KB identifier; no copied release prose. |
| `packageSha256` | observed | Verified package identity with upstream provenance. |
| `recordId` | observed | Existing selected record identity. |
| `sourceId` | declared | Public package source locator. |
| `updateId` | declared | Existing upstream update identifier. |

For each row, the final reviewer must record the applicable source/terms and reviewed representation, rights holder/contents assessment, required notice, decision and evidence. Approve only the documented scope; add a new review for new fields or sources. Raw manifests, descriptions, binaries, PDBs and packages remain excluded. ODC-By-1.0 applies only to eligible authorized database rights, with third-party contents rights and factual values kept separate.

## Completing a concrete release review

1. Resolve source/access terms and the documented basis for publishing the listed derived fields. Keep unresolved facts visible; a general copyright FAQ is not an operative source license.
2. Prepare the exact local metadata candidate, source commit and notices. The existing shard digest in the draft identifies prior same-runtime metadata bytes; the final build must reproduce or explicitly update that digest and bind the actual indexer commit.
3. Review the completed matrix, record a final decision and review validity period, and record required attribution/notices. Keep confidential supporting documents private with a nonconfidential evidence reference.
4. Supply the approved final review-byte SHA-256 separately to the preparation gate. Do not calculate an approval from a manifest and treat that as an operator decision.
5. After the candidate is concrete and reviewable, obtain the separately required signing/release/settings authorization. No new signing workflow or publisher is enabled by this packet.

## Offline publisher preparation implemented

`preparePublication` in `src/publication-preparation.ts` accepts only a same-runtime branded local metadata build, exactly five bounded documents, proposed release/shard identities and a separately supplied approved review digest. It checks the existing v2 licensing/citation policy, source/record/revision/shard bindings and local origin before returning the seven exact candidate assets and outer-envelope signing digest. V1 bytes and existing signatures are not rewritten. Outputs explicitly say candidate-only, not attested, not release-verified and not publication-authorized. Proposed numeric IDs are not proof of an actual draft/reservation.

The function performs no network, signing, release creation, settings changes or uploads. It exposes no CLI/MCP automatic publication path. It rechecks eligibility after local validation and cleanup; unknown filesystem errors are sanitized, and cleanup failure preserves the primary typed integrity error with manual-inspection guidance. A found pre-acceptance cleanup masking defect has two observed failing-then-passing regressions, not a milestone escape. Nine preparation tests pass with synthetic approvals only; independent read-only re-review found no further confirmed defects. Full local `npm run check` passed lint/typecheck/build and 297/297 tests, zero failures/skips. Source 791b90c is on origin/main; CI [47199045774](https://github.com/rcreecy/winbin-mcp/actions/runs/47199045774) passed 297/297 on Windows, Ubuntu and Intel macOS, zero failures/skips ([portable counters](evidence/m4-candidate-preparation-ci.json)).

Remaining integration: actual draft/API identity validation, concrete v2 signing subject through the fixed trusted workflow, immutable publication ordering and clean-client retrieval after authorization. The existing workflow remains the unchanged v1 unpublished-build proof. This packet and offline preparer do not complete V-DAT-01/V-LIC-01 or genuine published v2 acceptance.
