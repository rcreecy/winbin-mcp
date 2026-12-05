import { createHash } from 'node:crypto';
import { WinbinError } from './errors.js';

const MAX_PE_BYTES = 32 * 1024 * 1024;
const BLOCK_BYTES = 4096;
const MAX_HASHES = 64;
const EXECUTE = 0x20000000;

export interface PeSimilaritySection {
  rawSize: number;
  rawOffset: number;
  characteristics: number;
}

export interface PeSimilarityFingerprint {
  algorithm: 'sha256-executable-block-sketch-v1';
  input: 'executable-section-raw-bytes';
  blockBytes: 4096;
  maxHashes: 64;
  sectionCount: number;
  blockCount: number;
  hashes: string[];
}

export type PeSimilarityStatus = 'observed' | 'absent' | 'resource-limited';
export interface PeSimilarityGroup {
  status: PeSimilarityStatus;
  entries: PeSimilarityFingerprint[];
  outcome: string | null;
}

/**
 * Capture a bounded, content-derived sketch without normalization or scoring.
 * Each executable section is reset at its boundary and split into 4 KiB blocks;
 * the 64 lexicographically smallest distinct full SHA-256 block hashes are kept.
 */
export function capturePeSimilarity(buffer: Buffer, sections: readonly PeSimilaritySection[]): PeSimilarityGroup {
  if (!Buffer.isBuffer(buffer)) throw new WinbinError('INVALID_INPUT', 'PE similarity input must be a Buffer.');
  if (buffer.length > MAX_PE_BYTES) throw new WinbinError('RESOURCE_LIMIT', 'PE similarity input exceeds 32 MiB.');
  if (sections.length > 96) throw new WinbinError('RESOURCE_LIMIT', 'PE similarity section count exceeds the bounded profile.');
  const hashes = new Set<string>();
  let executableSections = 0;
  let blockCount = 0;
  for (const section of sections) {
    if (!Number.isSafeInteger(section.rawOffset) || !Number.isSafeInteger(section.rawSize) || section.rawOffset < 0 || section.rawSize < 0 ||
      section.rawOffset > buffer.length || section.rawSize > buffer.length - section.rawOffset) {
      throw new WinbinError('INTEGRITY_FAILURE', 'PE similarity section extent exceeds the raw member.');
    }
    if ((section.characteristics & EXECUTE) === 0 || section.rawSize === 0) continue;
    executableSections++;
    for (let offset = section.rawOffset, end = section.rawOffset + section.rawSize; offset < end; offset += BLOCK_BYTES) {
      const block = buffer.subarray(offset, Math.min(offset + BLOCK_BYTES, end));
      hashes.add(createHash('sha256').update(block).digest('hex'));
      blockCount++;
    }
  }
  if (executableSections === 0) return { status: 'absent', entries: [], outcome: null };
  if (blockCount > Math.floor(MAX_PE_BYTES / BLOCK_BYTES)) return { status: 'resource-limited', entries: [], outcome: 'executable-block-count-cap' };
  const entry: PeSimilarityFingerprint = {
    algorithm: 'sha256-executable-block-sketch-v1', input: 'executable-section-raw-bytes', blockBytes: BLOCK_BYTES, maxHashes: MAX_HASHES,
    sectionCount: executableSections, blockCount, hashes: [...hashes].sort().slice(0, MAX_HASHES),
  };
  return { status: 'observed', entries: [entry], outcome: null };
}
