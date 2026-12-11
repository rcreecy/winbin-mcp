# SEC-005 / #64 Windows parser containment profile

Status: design and validation preparation only. This profile is not installed, enabled, or operationally verified. No host settings, identities, ACLs, firewall rules, packages, or acquired binaries were changed or used.

## Existing source controls and open gap

PR #68 and PR #72 are integrated at source `0f57d3c74784b481df49acbe82836e1866afb5e4`. The Node parser worker environment is allowlisted, `NODE_OPTIONS` is cleared, fixed filesystem read grants are used, and tests cover the exact platform environment and launch forwarding. PR #72 is test-only; its CI does not establish operating-system containment.

PR #75 clears the inherited `ProcessStartInfo.Environment` for B0 resource-test, assignment/timeout-test and normal-worker launches, then restores only the explicit worker allowlist. The Windows inert sentinel test passed. This source change does not provide OS-enforced containment; that profile and its operational validation remain open under SEC-005.

The B0 stdout/stderr collection bound and timeout kill-before-drain ordering were integrated by PR #77 and passed post-merge CI `47713872188` on Windows, Ubuntu and Intel macOS. The SEC-006 issue was later closed on the bounded inert B0 and WUA collector evidence. Guest execution still needs its exact manifest, host admission and operational authorization. [SEC-006 disposition](https://github.com/rcreecy/winbin-mcp/issues/65#issuecomment-7602995973)

## Containment options

| Control | Enforces | Does not establish |
| --- | --- | --- |
| Windows Sandbox | Disposable guest boundary; configurable network disablement, mapped folders, vGPU, device/clipboard redirection and guest memory limit. | Readiness on the intended host, a non-administrator guest process, exact process limits, or successful denial tests. A mapped writable folder remains a host write channel. |
| AppContainer | Process access is limited to explicitly granted file, network and other capabilities. | Compatibility with the current Node/PowerShell parser launch or a ready profile. This requires separate implementation and host validation. |
| Windows Job Object | The existing B0 supervisor bounds job memory/process count, uses kill-on-close and observes its own deadlines/cleanup. | Network denial, filesystem isolation, credential isolation or a complete sandbox. |
| Node Permission Model and worker environment allowlist | Restricts the fixed Node worker's granted filesystem/API access and inherited variables. | A hostile-code OS boundary, host filesystem policy, or network denial by itself. |

The proposed host boundary for evaluation is Windows Sandbox, with the existing Node permissions and Job Object retained inside it as defense in depth. Microsoft documents that Sandbox networking is enabled by default and must be disabled explicitly; mapped folders expose host data and writable mappings persist changes. The default guest identity and least-privilege execution must be verified. If the parser runs as the guest administrator, record that residual and do not describe it as least privilege inside the guest.

## Candidate profile values

The eventual reviewed `.wsb` must use these fixed values; it is intentionally not a runnable host-specific configuration until the operator supplies and approves exact absolute paths and confirms feature readiness:

- `Networking`: `Disable`.
- `VGpu`, `AudioInput`, `VideoInput`, `PrinterRedirection`, and `ClipboardRedirection`: `Disable`.
- `MemoryInMB`: `2048`, matching the existing 2 GiB aggregate B0 ceiling; Job Object and worker bounds remain independently enforced.
- Map one synthetic input directory read-only, one fixed verified application/runtime bundle read-only, and one fresh empty output directory writable. Do not map a repository parent, `.git`, a user profile, package cache, credentials, or broad temporary directory.
- Run the fixed reviewed command as the sandbox guest. Keep `TEMP` and `TMP` inside a private guest scratch directory. Do not pass host credentials or handles.
- Treat every output file as untrusted. Accept only the bounded expected report schema; impose an aggregate output ceiling and inspect the dedicated output directory after Sandbox shutdown.

Windows Sandbox's memory ceiling is a guest-wide cap, not a replacement for the existing per-job memory/process/deadline checks. Node permissions, environment allowlisting, and Job Objects remain defense in depth; none alone satisfies SEC-005's OS-enforced network and filesystem isolation requirement.

## Offline profile verification

The reviewed plan is a bounded canonical JSON file with the keys `schemaVersion`, `sourceRevision`, `nodeSha256`, and `workspaceRoot` in that order. Use schema version 1 and compact UTF-8 JSON with no trailing newline. The profile maps exactly the dedicated local workspace's `input`, `runtime`, and `output` children into the guest. The first two are read-only. The preview has no automatic logon command. Keep it private and use a non-launchable extension during review.

`node dist/scripts/verify-windows-sandbox-profile.js <review-plan.json> <review-plan-sha256> <candidate-preview>` compares the candidate with the canonical profile for that exact reviewed plan and prints only digests, bounded settings and `operationallyVerified: false`. It rejects changed limits, extra mappings and commands. This check covers configuration bytes. The operator still verifies actual host paths and junctions, the mapped bundle, the empty output directory, and the host feature state before a separately authorized launch.

## Inert validation handoff

The following evidence is required before operational acceptance. Each run must be authorized separately against an exact source revision and a verified Node 24.24.0 executable hash. No test below has been run in Windows Sandbox.

1. **Preflight:** record Windows edition/build, virtualization and Sandbox feature/policy state, exact `.wsb` SHA-256, source SHA, Node executable SHA-256, and reviewed input/output absolute paths. If the feature or policy state cannot be read, stop; do not infer it is enabled.
2. **Environment and normal parsing path:** run `node --test dist/test/package-source.test.js` in the guest with only a nonsecret sentinel and the fixed Node runtime. The current fixtures use synthetic sparse invalid CAB bytes and an injected executor; they do not process an acquired package. Require the sentinel absent, required platform variables present, and fixture cleanup complete.
3. **Filesystem boundary:** use only the synthetic input and empty output mappings. Confirm input is readable and read-only, output is writable, an unmapped host-only sentinel is not visible, and no other host path can be written. Verify the host sentinel and all other host files are unchanged after guest shutdown.
4. **Network boundary:** confirm the reviewed Sandbox configuration disables networking, then use a separately reviewed bounded local canary test to prove a guest process cannot reach a host test endpoint. The canary must accept only one connection on a fixed local port for at most 30 seconds, carry no package or credential data, and be stopped immediately after the single attempt. Do not probe external addresses or retry.
5. **Process/resource/cleanup:** only after the SEC-006 B0 streaming-output fix is reviewed and integrated, run the inert `scripts/b0-offline.ps1 -SelfTestAssignmentFailure` and `-SelfTestTimeoutRecovery` modes. Preserve the fixed job process/memory limits, 1,000 ms test timeout and 5,000 ms cleanup bound. Require child exit, job disposal, no surviving process, and fresh-job recovery. Enforce 64 KiB per stream and 128 KiB aggregate during collection; stop on excess, unexpected child count, failed cleanup, or any package/network activity.
6. **Evidence:** retain only sanitized booleans, counters, exact source/config/runtime digests, timestamps and bounded test result codes. Keep private host paths, raw diagnostics, credentials, package data and raw captures out of public artifacts.

The source-level `ProcessStartInfo` allowlist and B0 streaming cap are integrated. A concrete operator request must still freeze an eligible host, exact source and runtime digests, reviewed host paths, guest commands, environment, limits and stop conditions. Offline profile validation leaves Sandbox activation, guest denial, cleanup and SEC-005 acceptance open.

## Authorization boundary

Before any Sandbox feature/configuration change or native validation, obtain a separate maintainer grant for the exact host, source/runtime/config digests, commands, inert input, output location, resource/deadline caps, operator, independent reviewer and stop conditions. No packages, WUA service calls, downloads, external network access, or acquired-code execution are allowed. If host readiness or least-privilege guest behavior cannot be established, keep issue #64 open and record the exact gap.

## Primary sources

- [Microsoft Learn: Windows Sandbox configuration](https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-configure-using-wsb-file)
- [Microsoft Learn: Windows Sandbox prerequisites and installation](https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-install)
- [Microsoft Learn: AppContainer isolation](https://learn.microsoft.com/en-us/windows/win32/secauthz/appcontainer-isolation)
- [Project security model](../SECURITY-MODEL.md)
