# Experimental public verification root

`github-2026-12-02.jsonl` contains public verification certificates and keys exported for the optional developer offline provenance experiment. It contains neither private keys nor Microsoft payloads. Its presence does not enable publication, runtime import or synchronization.

| Property | Reviewed value |
|---|---|
| Export date | 2026-12-02 |
| Export command | `gh attestation trusted-root --hostname github.com` |
| Reviewed CLI | GitHub CLI 2.101.0 |
| Exact byte count | 34,634 |
| SHA-256 | `65ca537f6ed8a47fd0e560c421baa1f6c1efb8b25fc200d8c5c02c0e92eb2b9c` |
| Format | Two trusted-root JSONL records for public Sigstore and GitHub instances |
| Media type | `application/vnd.dev.sigstore.trustedroot+json;version=0.1` |

The export ran with isolated configuration/cache directories and no authentication environment. The reviewed [GitHub CLI implementation](https://github.com/cli/cli/blob/v2.101.0/pkg/cmd/attestation/trustedroot/trustedroot.go) refreshes TUF metadata and obtains verified targets through the [Sigstore client](https://github.com/sigstore/sigstore-go/blob/v1.3.0/pkg/tuf/client.go). Export evidence, scope and limitations are recorded in [RESEARCH E-M4-01](../docs/development/RESEARCH.md#e-m4-01--offline-shardcatalog-and-provenance-preflight-2026-12-02).

`src/provenance.ts` independently pins the exact root digest. Caller metadata, a catalog, a bundle or a downloaded replacement cannot change the pin. Preserve the exact bytes; reformatting or newline conversion changes the digest. A root mismatch fails before invoking verification.

## Review and rotation

Changing this file is a trust-policy change. A reviewer must inspect the changed upstream root material and its TUF retrieval evidence, record the source/version/date and resulting digest, review the verifier's policy compatibility, and update the source pin and validation evidence together. Do not replace the digest merely to make a test pass. Do not silently refresh from a catalog or an unverified channel.

An offline snapshot cannot reveal revocations or policy changes after its reviewed bootstrap. Successful bundle verification against this snapshot would therefore have that time boundary. The project does not claim immunity to a compromised trusted publisher or local administrator. A real valid attestation and clean-client publication checks remain required before R-07/M4 production trust acceptance.

## Publisher identity is separate

The root supplies cryptographic verification material. The developer policy separately requires exact certificate identity `https://github.com/rcreecy/winbin-mcp/.github/workflows/publish-data.yml@refs/heads/main`, issuer `https://token.actions.githubusercontent.com`, repository URI and numeric repository ID `1480954989`, GitHub-hosted execution, and exact source/signer revisions including case. A workflow-name prefix or repository name alone is insufficient.

The manual `publish-data.yml` workflow currently attests only the digest of an unpublished metadata build; it cannot publish a release. Its build-only receipt profile cannot satisfy synchronization's published-catalog receipt contract. Catalog release/asset fields remain structural claims until separately checked against genuine attestations and actual immutable publication APIs. Verification remains a developer experiment disconnected from Core/MCP remote import and synchronization. See [M4-OFFLINE](../docs/development/M4-OFFLINE.md) and GitHub's [offline verification guidance](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/verify-attestations-offline).
