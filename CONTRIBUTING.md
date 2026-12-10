# Contributing

The project is in initial development. Read [AGENTS.md](AGENTS.md), [STATE](docs/development/STATE.md) and applicable normative contracts before submitting changes. Use focused changes, stable requirement IDs, reproducible tests and primary-source evidence. Distinguish fixtures from live observations. Do not weaken tests merely to pass CI. Document coverage gaps and failure modes. Changes to accepted decisions require a superseding ADR and maintainer approval. Security issues follow [SECURITY.md](SECURITY.md).

## Inbound licensing and rights

Contribute under the applicable outbound scope in [LICENSING](docs/LICENSING.md): original software under Apache-2.0; original documentation/methodology under CC-BY-4.0; eligible database contributions under ODC-By-1.0 only for rights the contributor can grant. Individual data contents retain their own rights and publication review. Identify mixed-scope submissions explicitly. Copyright stays with its holders; this process requires no assignment, broad CLA or unrestricted relicensing grant.

The [Developer Certificate of Origin 1.1](https://developercertificate.org/) and its `Signed-off-by: Your Name <your-email>` trailer (`git commit -s`) are optional. Contributors may use the unmodified DCO and include a trailer when they want to make that public rights certification; it is not a cryptographic signature. No external DCO service is required or enabled here.

Unsigned commits are eligible for review and acceptance. Do not fabricate a human sign-off or imply that an absent trailer is a rights approval. Every contributor remains responsible for submitting only material they have sufficient rights to contribute, and maintainers may request a factual rights statement or other nonconfidential clarification when ownership or provenance is uncertain.

Submit only material you have sufficient rights to contribute under its stated license. Obtain any necessary employer or client authorization first; identify employer-owned contributions and provide an appropriate nonconfidential rights reference. The maintainer's employment-related ownership verification remains an unresolved publication prerequisite; a contributor sign-off does not satisfy it. Do not disclose confidential agreements or submit employer/client secrets.

For third-party source material, identify its author/source, original license and preserved notices, explain compatibility and mark its scope. Do not submit incompatible copied code, Microsoft binaries/PDBs, packages/media, credentials or raw proprietary manifests. Public availability is not permission. No project license overrides upstream restrictions.

For research data, provide source/record identities, extraction method/revision, field evidence classes, applicable source terms, rights-holder information where known and unresolved rights questions. Follow [METADATA-LICENSING](docs/METADATA-LICENSING.md). Unreviewed bulk datasets and publication claims are not accepted as approved metadata. Preserve upstream attribution and distinguish observed facts, declared values, verified checks and inference.

AI-assisted contributions have the same rights, provenance and validation requirements. Disclose material AI assistance and identify any incorporated third-party sources. The human contributor must review generated content, verify claims/tests and certify sufficient rights; an AI tool cannot supply a missing ownership grant or employer consent. Do not name an AI system as the human rights certifier or fabricate research evidence/citations.

## Validation

Use Node 24.24.0 and bundled npm 11.21.3. Run `npm ci --ignore-scripts`, then `npm run check`. Live experiments require their separate bounds/authorization. Record actual commands and limitations; never execute acquired binaries. Update relevant specs and STATE for implemented changes, preserving acquisition, provenance and publication gates. Requested scholarly citation follows [RESEARCH-ATTRIBUTION](docs/RESEARCH-ATTRIBUTION.md) and adds no contribution license condition.
