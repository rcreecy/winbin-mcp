# Verification escape ledger

An escape is a confirmed defect that passed an earlier defined verification gate, not an ordinary implementation failure. Record only actionable root-cause and prevention evidence. Never fabricate entries.

## ESC-001 — coercible hash accepted by candidate validation

Requirements: API-001, IDN-001, SEC-001. Escaped revision/gate: M1 candidate-validation implementation 35adfba; the real acquisition slice passed, but malformed runtime types were incompletely tested. During M2 independent review, `expected.sha256: ['a'.repeat(64)]` passed `validateCandidate` because regex/template operations coerced it to text. New observed-content SQLite ingestion then raised a raw binding error instead of `INVALID_INPUT`; transaction rollback prevented that persistence. Declaration-only provisional ingestion could persist the array and emit it in search. No wrong artifact acquisition or cache commit was observed.

Discovery evidence: direct Node experiment printed `Confirmed: non-string SHA-256 accepted before repair`; reviewer reproduced `ERR_INVALID_STATE` at SQLite binding and array-valued provisional evidence in search. Root cause: relying on TypeScript field types and coercing operations without runtime primitive checks. Correction: validate candidate/object structure and primitive string types before regex, interpolation or binding. Regression: `test/index.test.ts` rejects array/object/null/number hashes for observed, declared and unresolved evidence before persistence; surrounding acquisition tests still verify exact-byte checks. Preventive action: malformed primitive-type cases join identity-boundary tests. Status: closed at b2b528c after full working-tree checks passed 88/88 tests (78 M2 and ten pending M3), ESLint, strict typecheck and build; no skips. Independent reviewer confirmed the repair.

Template: ESC-NNN | requirement ID | defect and impact | escaped gate/revision | discovery evidence | root cause (or unknown) | corrective change | regression test | preventive action | status. Close only after regression evidence. Periodically review repeated root causes; update gates rather than accumulating redundant rules.
