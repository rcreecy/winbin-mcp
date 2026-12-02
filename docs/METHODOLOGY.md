# Independent indexing methodology

IDX-001–003, VER-001. This is a proposed pipeline, not evidence of completed ingestion.

1. Build release registry from Microsoft release history, preserving product/build/revision/KB and source evidence. Resolve packages via documented or empirically validated catalog behavior. Record discovery limitations and supersedence/prerequisites.
2. Download bounded representative packages, verify available package digests, extract safely, inventory contained formats. Record tool versions and package identity. Prefer metadata-only processing when enough evidence exists.
3. Parse MUM/component manifests and catalog metadata; distinguish component membership, applicability and installed-state observations. Preserve raw digest algorithm and transform semantics. Do not assume every manifest has raw SHA-256 or PE identity.
4. Inspect complete PE payloads for actual architecture, timestamp, SizeOfImage, version resources, debug identity and raw hash. Preserve missing fields. For differential payloads, model baseline and checkpoint dependencies; reconstruct only using validated format-specific mechanisms and verify expected content.
5. Build locators from supported identity evidence. Probe availability only within bounded validation budgets. Verify returned content; record unavailable vs incomplete identity. Do not treat symbol server as enumerable discovery index.
6. Reconcile records, run integrity checks, update coverage and publish only validated metadata. Delete transient proprietary payloads from CI; retain evidence identifiers and permitted derived data.

## Baselines and reconstruction
Installation images may establish baseline observations; availability and redistribution constraints require research. Modern checkpoint packages and forward/reverse differentials require explicit dependency resolution. Do not assume an RTM baseline suffices. Native worker approach is contingent on experiments. Do not use guessed reconstruction or hash brute force as coverage strategy.

## Initial experiment
Windows 11 24H2 x64 preferred; choose one available bounded package and record actual bytes, elapsed time, peak disk, manifest count, unique identities, PE locator completeness and successful acquisitions. Test representative components (ntdll.dll, ntoskrnl.exe, kernelbase.dll, wevtapi.dll, tdh.dll, advapi32.dll, sechost.dll, amsi.dll, ci.dll, fltmgr.sys, tcpip.sys, kernel32.dll). These are targets, not coverage claims. If package exceeds resources, test a smaller documented package and record scope change. No unrestricted backfill before M1 passes.
