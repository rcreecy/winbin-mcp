# Third-party dependencies

The optional developer verifier invokes separately installed GitHub CLI 2.101.0; the manual build-attestation workflow pins official actions/attest v4.1.0 at 1e69f48acb82d1966a394da916b4c1698aa569d6. No CLI/action implementation is copied into this repository. The bounded raw Snappy attestation decoder is independently implemented from the [primary format description](https://github.com/google/snappy/blob/main/format_description.txt); no third-party codec dependency is added. This developer path processes public provenance metadata, never Microsoft binaries or PDBs.

Source licensing for winbin-mcp remains pending maintainer approval. Dependency licenses do not grant a license to this project's source or to Microsoft artifacts.

Runtime dependencies are pinned in package-lock.json: official `@modelcontextprotocol/server` 2.4.0 (Apache-2.0 metadata; upstream notes existing MIT code), Zod 4.6.7 (MIT), and their transitive dependencies. Development uses official `@modelcontextprotocol/client` 2.4.0, TypeScript 5.9.3 (Apache-2.0), @types/node 24.13.2 (MIT), ESLint 10.16.0 (MIT), @eslint/js 10.0.1 (MIT), and typescript-eslint 8.74.0 (MIT), plus locked transitive dependencies. Original notices remain in installed package LICENSE files. No dependency source was copied into the repository. Install uses `npm ci --ignore-scripts`.

Node 24's built-in SQLite and compression APIs avoid additional runtime native addons. SQLite release-candidate API stability and cross-platform verification remain release risks. npm audit reported zero known vulnerabilities during installation; this is not a complete security, provenance or licensing audit. A full transitive notice and dependency review remains required by M6 before distribution.

Microsoft package and symbol files are acquired only into ignored local state and never executed or redistributed. Independently derived metadata publication rights remain unresolved. See docs/development/RESEARCH.md, README.md and SECURITY.md.

## Optional developer provenance experiment

The separately installed GitHub CLI 2.101.0 is an optional developer verification prerequisite, not a runtime/MCP dependency. Its upstream [MIT license](https://github.com/cli/cli/blob/v2.101.0/LICENSE) and original notices apply to that tool; the executable is not bundled here. The experiment also uses Node's built-in process, hashing, filesystem and compression APIs, with no additional package or service dependency.

[trust/github-2026-12-02.jsonl](trust/github-2026-12-02.jsonl) contains the reviewed public Sigstore/GitHub verification material exported through the CLI's TUF-verified trusted-root command. It is 34,634 bytes, SHA-256 `65ca537f6ed8a47fd0e560c421baa1f6c1efb8b25fc200d8c5c02c0e92eb2b9c`. It contains public certificates/keys, not private credentials, Microsoft artifacts or copied verifier source. Source attribution, review/rotation requirements and later-revocation limits are in [trust/README.md](trust/README.md). This material is not approval to distribute derived Microsoft metadata; a complete release licensing and notice review remains open.
