import { WinbinError } from './errors.js';

const SHA256 = /^[a-f0-9]{64}$/;
const MEMBER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const MAX_BYTES = 2 * 1024 * 1024 * 1024;

export type HistoricalMemberKind = 'aggregated-metadata-cab' | 'ssu-cab' | 'wsusscan-cab' | 'psf' | 'servicing-wim';
export type HistoricalCapabilityDisposition = 'deferred' | 'unsupported';

export interface HistoricalCapabilityInput {
  memberName: string;
  kind: HistoricalMemberKind;
  inputSha256: string;
  inputBytes: number;
  profileId: string;
  profileVersion: number;
  observedFailure: string;
}

export interface HistoricalCapabilityBoundary extends HistoricalCapabilityInput {
  disposition: HistoricalCapabilityDisposition;
  semanticExtraction: false;
  extractedFields: [];
  reacquisitionRequired: true;
  execution: 'none';
}

const expected: Record<HistoricalMemberKind, { profileId: string; disposition: HistoricalCapabilityDisposition }> = {
  'aggregated-metadata-cab': { profileId: 'cab-semantic-metadata-v0', disposition: 'unsupported' },
  'ssu-cab': { profileId: 'cab-semantic-ssu-v0', disposition: 'deferred' },
  'wsusscan-cab': { profileId: 'cab-semantic-wsusscan-v0', disposition: 'deferred' },
  psf: { profileId: 'psf-transform-v0', disposition: 'unsupported' },
  'servicing-wim': { profileId: 'wim-semantic-v0', disposition: 'deferred' },
};

function invalid(message: string): never { throw new WinbinError('INVALID_INPUT', message); }

/**
 * Produce an executable, digest-bound boundary record for a known unresolved
 * member class. This function never reads, executes, or interprets the input.
 */
export function classifyHistoricalCapability(input: unknown): HistoricalCapabilityBoundary {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('Historical capability input must be an object.');
  const value = input as Record<string, unknown>;
  const keys = ['memberName', 'kind', 'inputSha256', 'inputBytes', 'profileId', 'profileVersion', 'observedFailure'];
  if (Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))) invalid('Historical capability input has unsupported fields.');
  if (typeof value.memberName !== 'string' || !MEMBER_NAME.test(value.memberName)) invalid('Historical capability member name is unsafe.');
  if (typeof value.kind !== 'string' || !(value.kind in expected)) invalid('Historical capability member kind is unsupported.');
  if (typeof value.inputSha256 !== 'string' || !SHA256.test(value.inputSha256)) invalid('Historical capability input digest is invalid.');
  if (typeof value.inputBytes !== 'number' || !Number.isSafeInteger(value.inputBytes) || value.inputBytes < 1 || value.inputBytes > MAX_BYTES) invalid('Historical capability input size is outside its bound.');
  if (typeof value.profileId !== 'string' || value.profileId.length < 1 || value.profileId.length > 128 || value.profileId.includes('\0')) invalid('Historical capability profile identity is invalid.');
  if (typeof value.profileVersion !== 'number' || !Number.isSafeInteger(value.profileVersion) || value.profileVersion < 0 || value.profileVersion > 0xffffffff) invalid('Historical capability profile version is invalid.');
  if (typeof value.observedFailure !== 'string' || value.observedFailure.length < 1 || value.observedFailure.length > 256 || value.observedFailure.includes('\0')) invalid('Historical capability failure is invalid.');
  const kind = value.kind as HistoricalMemberKind;
  const profile = expected[kind];
  if (value.profileId !== profile.profileId || value.profileVersion !== 0) invalid('Historical capability profile does not match the current bounded boundary.');
  return { memberName: value.memberName, kind, inputSha256: value.inputSha256, inputBytes: value.inputBytes, profileId: value.profileId, profileVersion: 0,
    observedFailure: value.observedFailure, disposition: profile.disposition, semanticExtraction: false, extractedFields: [], reacquisitionRequired: true, execution: 'none' };
}
