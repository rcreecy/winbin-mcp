# Third-party dependencies

The optional developer verifier invokes separately installed GitHub CLI 2.101.0; the manual build-attestation workflow pins official actions/attest v4.1.0 at 1e69f48acb82d1966a394da916b4c1698aa569d6. No CLI/action implementation is copied into this repository. The bounded raw Snappy attestation decoder is independently implemented from the [primary format description](https://github.com/google/snappy/blob/main/format_description.txt); no third-party codec dependency is added. This developer path processes public provenance metadata, never Microsoft binaries or PDBs.

Original Winbin-MCP software selects Apache-2.0; original documentation selects CC-BY-4.0, subject to maintainer ownership verification before publication. See [scope](docs/LICENSING.md). Dependencies and upstream material are excluded from these project grants. Their licenses do not establish rights over Microsoft artifacts or data publication.

The source checkout's `package-lock.json` records exact versions for runtime, development and transitive dependencies. Each bundled runtime dependency also records its installed version in its own `package.json`. Runtime uses the official `@modelcontextprotocol/server` (Apache-2.0 metadata, with existing MIT code noted upstream) and Zod (MIT). Development uses the official `@modelcontextprotocol/client` and TypeScript (Apache-2.0), along with `@types/node`, ESLint, `@eslint/js` and typescript-eslint (MIT). Original notices remain in installed package LICENSE files. No dependency source was copied into the repository. Install uses `npm ci --ignore-scripts`.

Node 24's built-in SQLite and compression APIs avoid additional runtime native addons. SQLite release-candidate API stability and cross-platform verification remain release risks. npm audit reported zero known vulnerabilities during installation; this is not a complete security, provenance or licensing audit. A full transitive notice and dependency review remains required by M6 before distribution.

Microsoft package and symbol files are acquired only into ignored local state and never executed or redistributed. Independently derived metadata publication rights remain unresolved. ODC-By-1.0 is the accepted target for eligible database rights, not a blanket license on contents. See [metadata policy](docs/METADATA-LICENSING.md), docs/development/RESEARCH.md, README.md and SECURITY.md.

## Dependency notice scope and release audit

The direct-package versions/licenses above were checked against installed package manifests on 2026-12-02. Both installed MCP packages include a transition notice: new/consenting contributions use Apache-2.0; original MIT contributions without relicensing consent remain MIT. Preserve that notice and all applicable upstream texts when bundling those packages; do not collapse their contents to a single inferred grant.

The lockfile identifies exact transitive versions, not a completed rights audit. Before a software distribution, inventory the actual shipped dependencies and runtime components, retain required copyright/license/NOTICE material, review transitive and embedded licenses and record exclusions. A source-only npm installation does not prove a bundled distribution has complete notices. No full transitive notice audit, current vulnerability audit or M6 licensing acceptance is claimed by this update.

Node's own distribution and bundled SQLite/compression implementations retain upstream rights and notices; this repository does not relicense them. GitHub Actions execute externally pinned implementations; no code grant is inferred from a workflow reference. If any such component is later bundled, review its actual distribution terms first.

The legal instruments in `LICENSE` and `LICENSES/` retain their authoritative publishers' terms. The DCO is referenced from its original publisher. Primary-source format descriptions, Microsoft documentation and prior research remain attributable to their authors; independently implementing a parser does not grant rights to redistribute the parsed input. No Winbindex code/dataset ingestion or redistribution is authorized.

## Optional developer provenance experiment

The separately installed GitHub CLI 2.101.0 is an optional developer verification prerequisite, not a runtime/MCP dependency. Its upstream [MIT license](https://github.com/cli/cli/blob/v2.101.0/LICENSE) and original notices apply to that tool; the executable is not bundled here. The experiment also uses Node's built-in process, hashing, filesystem and compression APIs, with no additional package or service dependency.

[trust/github-2026-12-02.jsonl](trust/github-2026-12-02.jsonl) contains the reviewed public Sigstore/GitHub verification material exported through the CLI's TUF-verified trusted-root command. It is 34,634 bytes, SHA-256 `65ca537f6ed8a47fd0e560c421baa1f6c1efb8b25fc200d8c5c02c0e92eb2b9c`. It contains public certificates/keys, not private credentials, Microsoft artifacts or copied verifier source. Source attribution, review/rotation requirements and later-revocation limits are in [trust/README.md](trust/README.md). This material is not approval to distribute derived Microsoft metadata; a complete release licensing and notice review remains open.
