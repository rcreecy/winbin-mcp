import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { acquireFromSource, safeRoot } from './acquisition.js';
import { WinbinError } from './errors.js';
import { LocalIndex } from './index.js';
import type { SearchQuery } from './index.js';
import { knownCandidate, knownSource, packageIdentity } from './package-source.js';
import { researchContext } from './research.js';

export const toolNames = ['search_artifacts', 'resolve_artifact', 'acquire_artifact', 'get_index_status', 'get_index_coverage'] as const;
export type ToolName = typeof toolNames[number];

export class Core {
  private acquiring = false;
  constructor(readonly index: LocalIndex, private readonly root: string) {}

  citation() { return researchContext(this.index.status().snapshotId); }

  async seed() {
    const candidate = await knownCandidate(this.root);
    return this.index.ingest({ sourceId: packageIdentity.url, recordId: candidate.filename,
      packageSha256: packageIdentity.sha256, updateId: packageIdentity.updateId,
      kb: packageIdentity.kb, filename: candidate.filename, content: candidate.expected, classification: 'observed' });
  }

  async execute(tool: string, value: unknown = {}) {
    try {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Buffer.byteLength(JSON.stringify(value)) > 8192) {
        throw new WinbinError('INVALID_INPUT', 'Expected a bounded input object');
      }
      const args = value as Record<string, unknown>;
      let result: unknown;
      switch (tool) {
        case 'search_artifacts': result = this.index.search(args as SearchQuery); break;
        case 'resolve_artifact': result = this.index.resolve(args as SearchQuery); break;
        case 'get_index_status':
        case 'get_index_coverage':
          if (Object.keys(args).length) throw new WinbinError('INVALID_INPUT', 'This tool takes no arguments');
          result = tool === 'get_index_status' ? this.index.status() : this.index.coverage();
          break;
        case 'acquire_artifact': {
          if (Object.keys(args).some(key => !['candidateId', 'snapshot'].includes(key)) ||
              typeof args.candidateId !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(args.candidateId) ||
              (args.snapshot !== undefined && typeof args.snapshot !== 'string')) {
            throw new WinbinError('INVALID_INPUT', 'Select a stable content candidate; no URL or path inputs supported');
          }
          if (this.acquiring) throw new WinbinError('RESOURCE_LIMIT', 'Another acquisition is in progress');
          this.acquiring = true;
          try {
            const resolved = this.index.resolve({ sha256: args.candidateId.slice(7),
              ...(typeof args.snapshot === 'string' ? { snapshot: args.snapshot } : {}) });
            const observation = resolved.candidate.observations.find(item => item.packageSha256 === packageIdentity.sha256 &&
              item.filename === 'compatctrl.dll' && item.classification === 'observed');
            if (!observation || !resolved.candidate.expected) throw new WinbinError('UNSUPPORTED', 'No supported acquisition source');
            const candidate = { id: resolved.candidate.id, filename: observation.filename,
              expected: resolved.candidate.expected, packageSha256: observation.packageSha256 };
            const acquired = await acquireFromSource(candidate, join(this.root, 'artifacts-v1'), knownSource(candidate, this.root));
            result = { ...acquired, snapshotId: resolved.snapshotId };
          } finally { this.acquiring = false; }
          break;
        }
        default: throw new WinbinError('UNSUPPORTED', 'Unknown tool');
      }
      if (Buffer.byteLength(JSON.stringify(result)) > 65536) throw new WinbinError('RESOURCE_LIMIT', 'Response exceeds 64 KiB');
      return { ok: true as const, result };
    } catch (error) {
      const safe = error instanceof WinbinError ? error : new WinbinError('INTERNAL', 'Local operation failed');
      return { ok: false as const, error: safe.toJSON() };
    }
  }
}

export async function openCore(root: string): Promise<Core> {
  const directory = await safeRoot(root);
  const path = join(directory, 'index.sqlite');
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 8 * 1024 * 1024) {
      throw new WinbinError('INTEGRITY_FAILURE', 'Unsafe local index');
    }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  return new Core(new LocalIndex(path), directory);
}
