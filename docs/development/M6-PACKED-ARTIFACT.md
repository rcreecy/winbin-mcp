# M6 exact packed-artifact proof

The packaged-install test creates one `npm pack` tarball on each runner, computes the SHA-256 of that exact archive, validates the archive's npm file manifest against the existing release allowlist and required notice paths, and installs that same archive with an empty npm cache. The installed `winbin-mcp` CLI citation command and `winbin-mcp-mcp` stdio handshake then run against an inert empty local data directory.

The test also checks the handoff contract: the archive's own digest is accepted, while a valid-looking substituted digest is rejected before installation. The test diagnostic records the archive filename, SHA-256, unpacked size, file count, allowlist result, notice-manifest result and legal-status limitation. Tarball bytes are expected to vary across runners; this proof does not require cross-platform byte identity.

Run the focused proof with `npm run build && node --test dist/test/packaged-install.test.js`, or use `npm run check` for the full canonical suite. This remains local release-readiness evidence only: it does not publish, sign, establish legal clearance, prove reproducibility across operating systems, or authorize a release. Use the supported Node 24.24.0 baseline for current verification. Earlier Node 24.15.0 runs remain historical evidence.
