# M0 evidence — 2026-12-02

Requirements: API-001 (foundation only), SEC-001–002, DOC-001, VER-001.

Workspace initially contained only the specification and no `.git` directory. Initialized `main` and committed the unmodified specification as 84bd0ec. Configured the requested GitHub origin; `git ls-remote` and `git ls-remote --symref ... HEAD` returned exit 0 with no references. This confirms an empty remote view, not publication or CI permission.

Runtime observed: Node v24.15.0, npm 11.12.1, Git available, Python C:\Python314, Windows expand.exe available. Selected strict TypeScript 5.9.3 and @types/node 24.13.2 with exact versions and npm lockfile; no runtime dependencies yet. SQLite and official MCP SDK remain required by ADR-005 when their scope is implemented. They are not installed speculatively.

Executed `npm install --ignore-scripts`: 3 packages added, 4 audited, zero reported vulnerabilities. Executed `npm run check`: typecheck and build succeeded; initial error serialization contract test passed (1/1). This is not comprehensive security or API acceptance evidence.

Independent reviewer checked tooling, error contract, tests and CI permissions. No confirmed findings. Pinned actions were checked against primary GitHub commits: [checkout](https://github.com/actions/checkout/commit/11bd71901bbe5b1630ceea73d27597364c9af683), [setup-node](https://github.com/actions/setup-node/commit/49933ea5288caeca8642d1e84afbd3f7d6820020). Workflow uses read-only token, no persisted credentials, 10-minute job limits and Windows/Linux/macOS matrix. Workflow authored only; no remote run, billing claim or platform pass claimed.

Authority review: requirements, DOMAIN, CONTRACTS, SECURITY-MODEL, VERIFICATION, ROADMAP and ADR index reviewed. No material normative conflicts identified. Threat model remains mandatory; provider URLs, XML/archive/native parser limits and cache boundaries require focused tests before enabling their scope. Licensing review initiated, source license not granted, metadata publication disabled pending rights and trust approval. No secrets, Microsoft payloads or generated datasets committed.
