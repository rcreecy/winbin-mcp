import { GitControlStore, gitControlRoute } from './git-control-store.js';
import type { GitControlHead, GitControlRequest } from './git-control-store.js';
import { decodeStagingControl, validateStagingControlAppend, validateStagingControlHead } from './staging-journal.js';
import type { StagingControlStore } from './staging-journal.js';

export type StagingGitRequest = GitControlRequest;
export function stagingGitRoute(method: string, path: string): boolean { return gitControlRoute('staging', method, path); }
/** Fixed staging-only Git profile. No default request or caller-selected ref/file; never the existing final-control root. */
export class StagingGitStore extends GitControlStore implements StagingControlStore {
  constructor(request: StagingGitRequest) { super(request, 'staging'); }
  protected validateControlHead(value: GitControlHead): GitControlHead { return validateStagingControlHead(value); }
  protected validateControlAppend(previous: GitControlHead | null, bytes: Buffer): Buffer { return validateStagingControlAppend(previous, bytes); }
  protected controlRevision(bytes: Buffer): number { return decodeStagingControl(bytes).controlRevision; }
}
