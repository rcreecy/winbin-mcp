import type { PeCodeViewIdentity } from './pe.js';

export type PdbIdentityOutcome = 'matched' | 'missing' | 'unsupported' | 'mismatch';

const GUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;

function validIdentity(value: unknown): value is PeCodeViewIdentity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const identity = value as Record<string, unknown>;
  return identity.format === 'RSDS' && typeof identity.guid === 'string' && GUID.test(identity.guid) &&
    Number.isInteger(identity.age) && (identity.age as number) >= 0 && (identity.age as number) <= 0xffffffff &&
    typeof identity.pathSha256 === 'string' && SHA256.test(identity.pathSha256) &&
    Number.isInteger(identity.pathBytes) && (identity.pathBytes as number) >= 1 && (identity.pathBytes as number) <= 4096;
}

/** Compare a bounded PDB identity declaration without reading PDB bytes or private paths. */
export function comparePdbIdentity(expected: PeCodeViewIdentity, actual: unknown): PdbIdentityOutcome {
  if (!validIdentity(expected)) throw new TypeError('Invalid expected RSDS identity.');
  if (actual === null || actual === undefined) return 'missing';
  if (!validIdentity(actual)) return 'unsupported';
  return actual.guid.toLowerCase() === expected.guid.toLowerCase() && actual.age === expected.age ? 'matched' : 'mismatch';
}
