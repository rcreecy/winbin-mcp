import { GitControlStore, gitControlRoute } from './git-control-store.js';
import type { GitControlHead, GitControlRequest } from './git-control-store.js';
import { decodePublicationControl, validatePublicationControlAppend, validatePublicationControlHead } from './publication-journal.js';
import type { PublicationControlStore } from './publication-journal.js';

export type PublicationGitRequest = GitControlRequest;
export function publicationGitRoute(method: string, path: string): boolean { return gitControlRoute('publication', method, path); }
/** Fixed final-publication profile. No default network request or caller-selected namespace. */
export class PublicationGitStore extends GitControlStore implements PublicationControlStore {
  constructor(request: PublicationGitRequest) { super(request, 'publication'); }
  protected validateControlHead(value: GitControlHead): GitControlHead { return validatePublicationControlHead(value); }
  protected validateControlAppend(previous: GitControlHead | null, bytes: Buffer): Buffer { return validatePublicationControlAppend(previous, bytes); }
  protected controlRevision(bytes: Buffer): number { return decodePublicationControl(bytes).controlRevision; }
}
