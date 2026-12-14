# KB5041585 retained-input observations

This is real retained-input evidence for the Windows 11 23H2 x64 pre-checkpoint large LCU role in the
[H3 benchmark](../H3-GATE-CHECKPOINT.md#closure-matrix). The privately reconciled one-shot experiment used the reviewed
source checkout `d0b98893d6e0220485ec0b6463c0889a98da606c` and Node 24.24.0. It produced bounded private metadata
receipts. No production ledger schema participated.

| Claim | Evidence state |
| --- | --- |
| Outer MSU identity | Independently verified. The file measured 768,099,976 bytes. Its SHA-256, `98468e49abc8be5413e304f08a21e26558d7dd5ecf56a3863f874dce62bca1a3`, matched the reviewed Catalog declaration. Acquisition attempt and completion remain recorded; the single attempt was spent. |
| Outer structure | Directly observed CAB 1.3 with a declared extent of 768,090,176 bytes and 9,800 unclassified trailing bytes. One MSZIP folder and seven member declarations (six CABs and one PSF). |
| Selected member identity | Member ordinal 0 in folder 0 at uncompressed offset 0 measured 16,050,246 bytes. Its SHA-256 was `aa4871308cbba67ca2773d8586be11ea82352984189b19351a5ce243e2602998`. The worker reverified the parent through the same handle, validated 490 of 490 nonzero MSZIP block checksums and hashed only the declared member range from a 16,056,320-byte decoded prefix. These checks support the identity observed inside the verified parent. Independent expected member SHA-256 remains unavailable. |
| Selected member structure | Directly observed CAB 1.3 header, declared extent 16,040,430 bytes and 9,816 unclassified trailing bytes. The profile left the inner directory and signature uninterpreted. |
| Other members and relationships | Six other members have directory declarations only. Component identity, package applicability to installed state, and historical continuity remain unresolved. Vendor servicing statements remain declarations. |

| Job Object measurement | Outer inventory | Selected member |
| --- | ---: | ---: |
| Wall time (ms) | 2,109.2806 | 2,225.7669 |
| Process-family CPU (ms) | 2,062.5 | 2,187.5 |
| Peak family committed memory (bytes) | 23,322,624 | 71,794,688 |
| Logical read (bytes) | 768,106,970 | 784,165,993 |
| Logical write (bytes) | 1,217 | 768 |

| Worker measurement | Outer inventory | Selected member |
| --- | ---: | ---: |
| Wall time (ms) | 1,976.8395 | 2,092.1276 |
| User CPU (µs) | 1,641,000 | 1,813,000 |
| System CPU (µs) | 328,000 | 297,000 |
| Peak process RSS (KiB) | 37,240 | 82,180 |
| Stdout (bytes) | 1,217 | 768 |

Each column represents one first-pass run. Both attempt records bind the same verified parent MSU, and each result
matches its attempt digest, reviewed supervisor, and independent review digest. The recorded Job Object limits were
2 GiB committed memory, two active processes, and a 30-minute deadline. Each run used one worker with exit status 0
and zero stderr. Both read-only phases made zero network requests and materialized zero proprietary member files.

Worker CPU and RSS describe the individual process. Job CPU and committed-memory peak describe the process family.
Logical transfers include file handles and pipes. Physical device I/O, workspace high-water storage, warm reuse,
durable admission, replay after interruption, and CLI/MCP/Core query costs remain unmeasured for this MSU.

The separate schema-2 reports carry the Job Object wall time and family peak committed memory for each phase.
They leave the family CPU split null. The worker CPU split and family CPU total remain in the tables above.
Each report binds the reviewed supervisor, worker, result profile, dispatch, attempt and result. Neither report contains raw receipt bodies.
[Outer inventory benchmark](historical-h3-kb5041585-outer-inventory-benchmark-2026-12-12.json) ·
[Selected-member benchmark](historical-h3-kb5041585-nested-member-benchmark-2026-12-12.json)

| Private record | SHA-256 |
| --- | --- |
| Transfer attempt | `1b6251a46f9bbece8799b28ef71634a3930953374223cfe93b254bbf87d4c6c5` |
| Transfer completion | `798897f5ac53312779c3dbc6c6696e655eafe2f781f09c0c4737d6124e036aa5` |
| Outer inventory attempt | `e0d0be042833c2fe40793aaeb6ef72c1cd5340aa9f2af7f390dee231b7689a69` |
| Outer inventory supervisor | `0bd7d9edb3e12285ce58b5e6e3c974d2f4b5411c3a50bd0b568d3aaf1c60e572` |
| Outer inventory dispatch configuration | `e4727158680da534a521b4d7be98a1b4362dcc520ffa4f70651de69c3571ed6f` |
| Outer inventory worker | `f55811fc3f8374b4cb9cabfab4b20069c3f9b6d1c6e8833eed428b6f6291e1b7` |
| Outer inventory result profile | `8d5c285e94b0afd531adf8d5dfd797a212cc9e2d0acd3da37679d961f3825dd0` |
| Outer inventory independent review | `a4f6037efaaf7da8490dbce5657c264e50e83aa930b7809d4303102345cc3612` |
| Outer inventory result | `5693f053d6b55d20f5a372c7e49b047757fa663311dd61e8a6d99ba31384c988` |
| Selected-member dispatch configuration | `db0ccbfcfc67e615e2723c3b2af1bc67d48ddbeb0692d4aba228e6bf7da71fb1` |
| Selected-member adapter | `5ee7dc90f39c3319891c0498084ea16a617ebf72e12641b82827bcce79ad51cd` |
| Selected-member worker | `c32d588e8ca714cc705aeb14502c1f1d25ccb0be6918d737cf7036459246c3ad` |
| Selected-member result profile | `9b4827ba0b32a1f360b38ef88f15e4c92943554206cd6b9bded37cace2706a21` |
| Selected-member attempt | `f2a3fbb038f232bb0bda6ae1fa0b8ad704b4e463435491fd08861da182194601` |
| Selected-member result | `760f6aab2ac25d7036724bc9fca4141db5ccf0b0ca03ff7b15a198dfdfd4b0c7` |
| Selected-member independent review | `83d74d6ca8483ebbd24b9a6151316db6230e58037ff54c605f6cd65644500dce` |

The [domain evidence semantics](../../DOMAIN.md#evidence-semantics) distinguish direct observation from verification against
an independent expected value. Keep this result as an observed digest with named structural checks and an unresolved
independent comparison. The current container closure path requires a bound adapter receipt for an extracted member.
This profile produced a factual observation and leaves production closure admission open. The existing evidence
contract suffices for benchmark carryforward without treating the private receipt as an extraction receipt.

Source disposition remains separately recorded in the private custody ledger. Deferred work that actually reads source
bytes requires an eligible retained input or a separately authorized reacquisition. Metadata carryforward needs only
the preserved receipts. No new attempt, retention extension, release authorization or V-HIST-01 acceptance follows.
