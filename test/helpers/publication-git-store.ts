import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { WinbinError } from '../../src/errors.js';
import { decodePublicationControl } from '../../src/publication-journal.js';
import type { PublicationControl, PublicationControlHead, PublicationControlStore } from '../../src/publication-journal.js';
import { decodeStagingControl } from '../../src/staging-journal.js';
import type { StagingControl } from '../../src/staging-journal.js';

const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Test fixture only: real local Git objects and non-force push, never a GitHub remote. */
export class LocalPublicationGit implements PublicationControlStore {
  readonly local: string;
  readonly remote: string;
  private readonly hooks: string;
  private readonly config: string;
  private readonly ref: string;
  private readonly file: string;
  beforePush?: (record: PublicationControl | StagingControl) => Promise<void>;
  dropAcknowledgementOnce = false;
  writes = 0;
  private constructor(root: string, private readonly staging = false) {
    this.local = join(root, 'objects.git'); this.remote = join(root, 'remote.git');
    this.hooks = join(root, 'empty-hooks'); this.config = join(root, 'empty-config');
    this.ref = staging ? 'refs/heads/staging-state' : 'refs/heads/publication-state';
    this.file = staging ? 'staging.json' : 'publication.json';
  }
  static async create(root: string): Promise<LocalPublicationGit> {
    const value = new LocalPublicationGit(root);
    await value.initialize(); return value;
  }
  static async createStaging(root: string): Promise<LocalPublicationGit> {
    const value = new LocalPublicationGit(root, true);
    await value.initialize(); return value;
  }
  private async initialize(): Promise<void> {
    await mkdir(this.hooks); await writeFile(this.config, '', { flag: 'wx' });
    for (const path of [this.local, this.remote]) await this.git(this.local, ['init', '--bare', '--template=', path], undefined, true);
  }
  private async git(directory: string, args: string[], input?: Buffer, init = false): Promise<Buffer> {
    const environment = { ...process.env };
    for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_INDEX_FILE']) delete environment[name];
    const request = promisify(execFile)('git', ['-c', `core.hooksPath=${this.hooks}`, '-c', 'commit.gpgsign=false',
      ...(init ? [] : ['--git-dir', directory]), ...args], {
      encoding: 'buffer', windowsHide: true, timeout: 10000, maxBuffer: 32768,
      env: { ...environment, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: this.config,
        GIT_AUTHOR_NAME: 'Synthetic control test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
        GIT_COMMITTER_NAME: 'Synthetic control test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
        GIT_AUTHOR_DATE: '2026-12-03T12:00:00Z', GIT_COMMITTER_DATE: '2026-12-03T12:00:00Z' },
    });
    request.child.stdin?.end(input);
    try { return (await request).stdout; }
    catch (error) {
      if ((error as { code?: unknown }).code === 1 && args[0] === 'rev-parse') return Buffer.alloc(0);
      throw new WinbinError(args[0] === 'push' ? 'SNAPSHOT_UNAVAILABLE' : 'NETWORK_FAILURE', 'Local Git fixture operation failed safely.');
    }
  }
  private async commitData(commit: string): Promise<{ bytes: Buffer; parent: string | null }> {
    const raw = (await this.git(this.remote, ['cat-file', '-p', commit])).toString('utf8');
    const parents = [...raw.matchAll(/^parent ([a-f0-9]{40})$/gm)].map(value => value[1]!);
    const tree = /^tree ([a-f0-9]{40})$/m.exec(raw)?.[1];
    if (!tree || parents.length > 1) throw new WinbinError('INTEGRITY_FAILURE', 'Local control commit must have one linear parent.');
    const entries = (await this.git(this.remote, ['ls-tree', tree])).toString('utf8').replace(/\r\n/g, '\n');
    const entry = /^100644 blob ([a-f0-9]{40})\t(publication|staging)\.json\n$/.exec(entries);
    const blob = entry && `${entry[2]}.json` === this.file ? entry[1] : undefined;
    if (!blob) throw new WinbinError('INTEGRITY_FAILURE', 'Local control tree is not isolated.');
    const size = Number((await this.git(this.remote, ['cat-file', '-s', blob])).toString().trim());
    if (!Number.isSafeInteger(size) || size < 1 || size > 8192) throw new WinbinError('RESOURCE_LIMIT', 'Local control blob exceeds its cap.');
    return { bytes: await this.git(this.remote, ['cat-file', 'blob', blob]), parent: parents[0] ?? null };
  }
  async read(): Promise<PublicationControlHead | null> {
    const commit = (await this.git(this.remote, ['rev-parse', '--verify', '--quiet', this.ref])).toString().trim();
    if (!commit) return null;
    const value = await this.commitData(commit);
    return { commit, bytes: value.bytes, parent: value.parent ? { commit: value.parent, bytes: (await this.commitData(value.parent)).bytes } : null };
  }
  async append(expected: { commit: string; digest: string } | null, bytes: Buffer): Promise<PublicationControlHead> {
    const current = await this.read();
    if ((current?.commit ?? null) !== (expected?.commit ?? null) || (current && hash(current.bytes) !== expected?.digest)) {
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Local publication predecessor changed.');
    }
    const blob = (await this.git(this.local, ['hash-object', '-w', '--stdin'], bytes)).toString().trim();
    const tree = (await this.git(this.local, ['mktree'], Buffer.from(`100644 blob ${blob}\t${this.file}\n`))).toString().trim();
    const commit = (await this.git(this.local, ['commit-tree', tree, ...(expected ? ['-p', expected.commit] : []), '-m', 'publication-control'])).toString().trim();
    await this.beforePush?.(this.staging ? decodeStagingControl(bytes) : decodePublicationControl(bytes));
    await this.git(this.local, ['push', '--porcelain', this.remote, `${commit}:${this.ref}`]);
    this.writes++;
    if (this.dropAcknowledgementOnce) { this.dropAcknowledgementOnce = false; throw new WinbinError('NETWORK_FAILURE', 'Synthetic acknowledgement lost after local Git accepted the update.'); }
    const result = await this.read();
    if (!result || result.commit !== commit || !result.bytes.equals(bytes)) throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'Local CAS readback differs from the exact new commit.');
    return result;
  }
}
