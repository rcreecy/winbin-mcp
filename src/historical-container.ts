import { WinbinError } from './errors.js';

const SHA256 = /^[a-f0-9]{64}$/;
const MEMBER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const MAX_OUTER_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_MEMBERS = 16;

export type HistoricalContainerMemberDisposition = 'extracted' | 'deferred' | 'unsupported' | 'rejected';

export interface HistoricalContainerClosureMember {
  name: string;
  bytes: number;
  disposition: HistoricalContainerMemberDisposition;
  sha256: string | null;
  reason: string | null;
}

export interface HistoricalContainerClosure {
  schemaVersion: 1;
  outerSha256: string;
  outerSize: number;
  outerEvidenceSha256: string;
  members: HistoricalContainerClosureMember[];
}

export interface HistoricalContainerAdapterMember {
  name: string;
  bytes: number;
  sha256: string;
}

export interface HistoricalContainerAdapterReceipt {
  packageSha256: string;
  packageBytes: number;
  memberCount: number;
  aggregateMemberBytes: number;
  members: HistoricalContainerAdapterMember[];
}

export interface HistoricalContainerClosureSummary {
  closure: HistoricalContainerClosure;
  extractedMembers: number;
  deferredMembers: number;
  unsupportedMembers: number;
  rejectedMembers: number;
  extractedBytes: number;
  declaredBytes: number;
}

function invalid(message: string): never { throw new WinbinError('INVALID_INPUT', message); }
function integrity(message: string): never { throw new WinbinError('INTEGRITY_FAILURE', message); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('Historical container closure must be an object.');
  return value as Record<string, unknown>;
}
function exact(value: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))) invalid('Historical container closure has unsupported fields.');
}
function boundedBytes(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_OUTER_BYTES) invalid(`${label} is outside the bounded container limit.`);
  return value;
}
function boundedName(value: unknown): string {
  if (typeof value !== 'string' || !MEMBER_NAME.test(value)) invalid('Historical container member name is unsafe.');
  return value;
}
function boundedReason(value: unknown): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 256 || value.includes('\0')) invalid('Historical container disposition reason is invalid.');
  return value;
}

/** Validate a complete bounded inventory/disposition receipt against one WIM adapter receipt. */
export function reconcileHistoricalContainerClosure(input: unknown, adapter: unknown): HistoricalContainerClosureSummary {
  const root = record(input);
  exact(root, ['schemaVersion', 'outerSha256', 'outerSize', 'outerEvidenceSha256', 'members']);
  if (root.schemaVersion !== 1 || typeof root.outerSha256 !== 'string' || !SHA256.test(root.outerSha256) ||
      typeof root.outerEvidenceSha256 !== 'string' || !SHA256.test(root.outerEvidenceSha256)) invalid('Historical container closure identity is invalid.');
  const outerSize = boundedBytes(root.outerSize, 'Outer container size');
  if (!Array.isArray(root.members) || root.members.length < 1 || root.members.length > MAX_MEMBERS) invalid('Historical container member inventory is outside its bound.');
  const members: HistoricalContainerClosureMember[] = [];
  const declared = new Map<string, HistoricalContainerClosureMember>();
  let declaredBytes = 0;
  for (const raw of root.members) {
    const value = record(raw);
    exact(value, ['name', 'bytes', 'disposition', 'sha256', 'reason']);
    const name = boundedName(value.name), key = name.toLowerCase();
    if (declared.has(key)) invalid('Historical container member inventory contains a duplicate name.');
    const bytes = boundedBytes(value.bytes, `Member ${name} size`);
    if (value.disposition !== 'extracted' && value.disposition !== 'deferred' && value.disposition !== 'unsupported' && value.disposition !== 'rejected') invalid(`Member ${name} disposition is invalid.`);
    const disposition = value.disposition as HistoricalContainerMemberDisposition;
    const sha256 = value.sha256 === null ? null : typeof value.sha256 === 'string' && SHA256.test(value.sha256) ? value.sha256 : invalid(`Member ${name} digest is invalid.`);
    const reason = value.reason === null ? null : boundedReason(value.reason);
    if (disposition === 'extracted' && (sha256 === null || reason !== null)) invalid(`Extracted member ${name} must be hash-bound without a deferral reason.`);
    if (disposition !== 'extracted' && (sha256 !== null || reason === null)) invalid(`Non-extracted member ${name} must retain an explicit reason without a raw digest.`);
    const member = { name, bytes, disposition, sha256, reason };
    declared.set(key, member); members.push(member); declaredBytes += bytes;
    if (declaredBytes > MAX_OUTER_BYTES) invalid('Historical container member inventory exceeds the aggregate bound.');
  }

  const receipt = record(adapter);
  exact(receipt, ['packageSha256', 'packageBytes', 'memberCount', 'aggregateMemberBytes', 'members']);
  if (typeof receipt.packageSha256 !== 'string' || !SHA256.test(receipt.packageSha256) || boundedBytes(receipt.packageBytes, 'Adapter package size') !== outerSize ||
      typeof receipt.memberCount !== 'number' || !Number.isSafeInteger(receipt.memberCount) || !Array.isArray(receipt.members) || receipt.memberCount !== receipt.members.length || receipt.members.length > MAX_MEMBERS) {
    integrity('WIM adapter receipt does not bind the expected outer container.');
  }
  if (typeof receipt.aggregateMemberBytes !== 'number' || !Number.isSafeInteger(receipt.aggregateMemberBytes) || receipt.aggregateMemberBytes < 1 || receipt.aggregateMemberBytes > MAX_OUTER_BYTES) integrity('WIM adapter aggregate member bytes are invalid.');
  const extracted = new Map<string, HistoricalContainerAdapterMember>();
  let extractedBytes = 0;
  for (const raw of receipt.members) {
    const value = record(raw);
    exact(value, ['name', 'bytes', 'sha256']);
    const name = boundedName(value.name), key = name.toLowerCase();
    if (extracted.has(key)) integrity('WIM adapter receipt contains a duplicate member.');
    const bytes = boundedBytes(value.bytes, `Adapter member ${name} size`);
    if (typeof value.sha256 !== 'string' || !SHA256.test(value.sha256)) integrity(`Adapter member ${name} digest is invalid.`);
    const expected = declared.get(key);
    if (!expected || expected.bytes !== bytes) integrity(`WIM adapter member ${name} is not bound to the declared inventory.`);
    extracted.set(key, { name, bytes, sha256: value.sha256 }); extractedBytes += bytes;
  }
  if (extractedBytes !== receipt.aggregateMemberBytes) integrity('WIM adapter aggregate member bytes do not match its members.');
  for (const member of members) {
    const actual = extracted.get(member.name.toLowerCase());
    if (member.disposition === 'extracted') {
      if (!actual || actual.sha256 !== member.sha256 || actual.bytes !== member.bytes) integrity(`Extracted member ${member.name} is not exactly bound to the adapter receipt.`);
    } else if (actual) integrity(`Deferred or unsupported member ${member.name} was extracted without a disposition update.`);
  }
  return {
    closure: { schemaVersion: 1, outerSha256: root.outerSha256, outerSize, outerEvidenceSha256: root.outerEvidenceSha256, members },
    extractedMembers: members.filter(member => member.disposition === 'extracted').length,
    deferredMembers: members.filter(member => member.disposition === 'deferred').length,
    unsupportedMembers: members.filter(member => member.disposition === 'unsupported').length,
    rejectedMembers: members.filter(member => member.disposition === 'rejected').length,
    extractedBytes, declaredBytes,
  };
}
