import { WinbinError } from './errors.js';
import { createM3ReleaseHistoryCapture } from './historical-source.js';
import type { HostedContext } from './hosted-maintenance.js';
import { assertActiveReleaseClaim, projectHostedReleaseCheck } from './hosted-release-check.js';
import type { HostedReleaseStore } from './hosted-store.js';

type ReleaseReader = Pick<HostedReleaseStore, 'assertPublicRepository' | 'read'>;

/** One worker instance for one protected run attempt. Its reader has no state-write interface. */
export function createHostedReleaseWorker(store: ReleaseReader, readActivePolicy: () => Promise<string | null>,
  now: () => string = () => new Date().toISOString(), capture = createM3ReleaseHistoryCapture) {
  let invoked = false;
  return async (expectedCommit: string, context: HostedContext) => {
    if (invoked) throw new WinbinError('RESOURCE_LIMIT', 'The release worker invocation is already spent.');
    invoked = true;
    if (!/^[a-f0-9]{40}$/u.test(expectedCommit) || !(await readActivePolicy())) {
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'No active policy or valid release checkpoint was supplied.');
    }
    await store.assertPublicRepository();
    const current = await store.read();
    const claim = current?.checkpoint.claim;
    if (!current || current.commit !== expectedCommit || current.checkpoint.phase !== 'checking' ||
        !claim || claim.sourceRevision !== context.sourceRevision || claim.owner.runId !== context.owner.runId ||
        claim.owner.attempt !== context.owner.attempt) {
      throw new WinbinError('SNAPSHOT_UNAVAILABLE', 'The release worker does not own the current durable claim.');
    }
    const activeBefore = await readActivePolicy();
    const startedAt = now();
    assertActiveReleaseClaim(claim, activeBefore, startedAt);
    const request = capture(Date.parse(claim.expiresAt) - Date.parse(startedAt));
    const response = await request();
    const activeAfter = await readActivePolicy();
    assertActiveReleaseClaim(claim, activeAfter, now());
    return projectHostedReleaseCheck(claim, response.bytes, response.retrievedAt);
  };
}
