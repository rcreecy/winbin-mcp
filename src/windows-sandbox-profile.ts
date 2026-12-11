import { createHash } from 'node:crypto';
import { z } from 'zod';
import { WinbinError } from './errors.js';

export const windowsSandboxProfileMaxBytes = 4096;
const memoryInMB = 2048;
const guestRoot = 'C:\\winbin-sandbox';
const runnerPlan = z.object({
  schemaVersion: z.literal(1),
  sourceRevision: z.string().regex(/^[a-f0-9]{40}$/),
  nodeSha256: z.string().regex(/^[a-f0-9]{64}$/),
  workspaceRoot: z.string().min(1).max(200),
}).strict();

const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function approvedRoot(value: string): string {
  const parts = value.slice(3).split('\\');
  const invalidSegment = /[<>:"/\\|?*%\uFFFE\uFFFF\p{Cs}]|[ .]$|^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu;
  if (!/^[A-Z]:\\/i.test(value) || parts.length < 2 ||
      parts.some(part => !part || invalidSegment.test(part) || [...part].some(char => char.charCodeAt(0) < 32))) {
    throw new WinbinError('INVALID_INPUT', 'Sandbox mappings require a dedicated local Windows directory.');
  }
  return value;
}

function parsePlan(planInput: unknown) {
  const plan = runnerPlan.safeParse(planInput);
  if (!plan.success) throw new WinbinError('INVALID_INPUT', 'Invalid Windows Sandbox review plan.');
  return plan.data;
}

/** Canonical preview bytes for review. The operator verifies the actual host paths and readiness separately. */
export function renderWindowsSandboxProfile(planInput: unknown): Buffer {
  return renderProfile(parsePlan(planInput).workspaceRoot);
}

function renderProfile(workspaceRoot: string): Buffer {
  const root = approvedRoot(workspaceRoot).replaceAll('&', '&amp;');
  const mappings = (['input', 'runtime', 'output'] as const).map(folder =>
    `    <MappedFolder>
      <HostFolder>${root}\\${folder}</HostFolder>
      <SandboxFolder>${guestRoot}\\${folder}</SandboxFolder>
      <ReadOnly>${folder !== 'output'}</ReadOnly>
    </MappedFolder>`);
  return Buffer.from(`<Configuration>
  <vGPU>Disable</vGPU>
  <Networking>Disable</Networking>
  <AudioInput>Disable</AudioInput>
  <VideoInput>Disable</VideoInput>
  <PrinterRedirection>Disable</PrinterRedirection>
  <ClipboardRedirection>Disable</ClipboardRedirection>
  <MemoryInMB>${memoryInMB}</MemoryInMB>
  <MappedFolders>
${mappings.join('\n')}
  </MappedFolders>
</Configuration>
`, 'utf8');
}

export function verifyWindowsSandboxProfile(planBytes: Buffer, expectedPlanSha256: string, profileBytes: Buffer) {
  if (![planBytes, profileBytes].every(bytes => Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= windowsSandboxProfileMaxBytes)) {
    throw new WinbinError('RESOURCE_LIMIT', 'Sandbox review plan and preview must be bounded.');
  }
  if (!/^[a-f0-9]{64}$/.test(expectedPlanSha256) || hash(planBytes) !== expectedPlanSha256) {
    throw new WinbinError('INTEGRITY_FAILURE', 'Sandbox review plan differs from the independently reviewed digest.');
  }
  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(planBytes)); }
  catch { throw new WinbinError('INVALID_INPUT', 'Sandbox review plan requires UTF-8 JSON.'); }
  const plan = parsePlan(raw);
  if (!Buffer.from(JSON.stringify(plan)).equals(planBytes)) {
    throw new WinbinError('INVALID_INPUT', 'Sandbox review plan requires canonical JSON without duplicate fields.');
  }
  const canonical = renderProfile(plan.workspaceRoot);
  if (!canonical.equals(profileBytes)) throw new WinbinError('INTEGRITY_FAILURE', 'Sandbox configuration differs from the reviewed profile.');
  const { sourceRevision, nodeSha256 } = plan;
  return { schemaVersion: 1, sourceRevision, nodeSha256, planSha256: expectedPlanSha256, profileSha256: hash(profileBytes),
    memoryInMB, readOnlyMappings: 2, writableMappings: 1, networkingDisabledInProfile: true, operationallyVerified: false };
}
