// Fixed primary-contract profiles; each needs separate authorization. Never evaluate captured JavaScript.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { safeRoot } from '../src/acquisition.js';
import { WinbinError } from '../src/errors.js';
import { createHistoricalContractCapture, historicalContractUrls, historicalContractBudget,
  createHistoricalDialogCapture, historicalDialogUrls, historicalDialogBudget,
  createHistoricalScriptCapture, historicalScriptUrls, historicalScriptBudget,
  createHistoricalResearchCapture, historicalResearchUrls, historicalResearchBudget,
  createHistoricalResearchTailCapture, historicalResearchTailUrls, historicalResearchTailBudget,
  createHistoricalWuaResearchCapture, historicalWuaResearchUrls, historicalWuaResearchBudget,
  createHistoricalCatalogDetailResearchCapture, historicalCatalogDetailResearchUrls, historicalCatalogDetailResearchBudget,
  createHistoricalCatalogCandidateDetailCapture, historicalCatalogCandidateDetailUrls, historicalCatalogCandidateDetailBudget,
  createHistoricalCatalogDialogPostCapture, historicalCatalogDialogPostUrl, historicalCatalogDialogPostBody,
  historicalCatalogDialogPostUpdateId, historicalCatalogDialogPostBudget,
  createHistoricalCatalogServerBaselineCapture, historicalCatalogServerBaselinePostBody, historicalCatalogServerBaselineUpdateId,
  historicalCatalogServerCheckpointPost, historicalCatalogServerSuccessorPost,
  historicalCatalogArm64SetupDuPost, historicalCatalogClient23h2LcuPost, historicalCatalogWindows10PreviewPost, historicalCatalogWindows10SsuPost } from '../src/historical-source.js';
import { contractFailureObservation } from '../src/historical-contract-report.js';
import type { ContractFailureObservation } from '../src/historical-contract-report.js';
import { projectCatalogDialogPost } from '../src/catalog-dialog-post.js';

const postProfiles = [
  { flag: '--live-catalog-dialog-post', parent: '.local/historical-research', experiment: 'HISTORICAL-CATALOG-DIALOG-POST',
    create: createHistoricalCatalogDialogPostCapture, body: historicalCatalogDialogPostBody, updateId: historicalCatalogDialogPostUpdateId },
  { flag: '--live-catalog-server-baseline', parent: '.local/historical-catalog-server-baseline', experiment: 'HISTORICAL-CATALOG-SERVER-BASELINE-POST',
    create: createHistoricalCatalogServerBaselineCapture, body: historicalCatalogServerBaselinePostBody, updateId: historicalCatalogServerBaselineUpdateId },
  { flag: '--live-catalog-server-checkpoint-lcu', parent: '.local/historical-catalog-server-checkpoint-lcu',
    experiment: 'HISTORICAL-CATALOG-SERVER-CHECKPOINT-LCU-POST', ...historicalCatalogServerCheckpointPost },
  { flag: '--live-catalog-server-successor-lcu', parent: '.local/historical-catalog-server-successor-lcu',
    experiment: 'HISTORICAL-CATALOG-SERVER-SUCCESSOR-LCU-POST', ...historicalCatalogServerSuccessorPost },
  { flag: '--live-catalog-arm64-setup-du', parent: '.local/historical-catalog-arm64-setup-du',
    experiment: 'HISTORICAL-CATALOG-ARM64-SETUP-DU-POST', ...historicalCatalogArm64SetupDuPost },
  { flag: '--live-catalog-client-23h2-lcu', parent: '.local/historical-catalog-client-23h2-lcu',
    experiment: 'HISTORICAL-CATALOG-CLIENT-23H2-LCU-POST', ...historicalCatalogClient23h2LcuPost },
  { flag: '--live-catalog-windows10-preview', parent: '.local/historical-catalog-windows10-preview',
    experiment: 'HISTORICAL-CATALOG-WINDOWS10-PREVIEW-POST', ...historicalCatalogWindows10PreviewPost },
  { flag: '--live-catalog-windows10-ssu', parent: '.local/historical-catalog-windows10-ssu',
    experiment: 'HISTORICAL-CATALOG-WINDOWS10-SSU-POST', ...historicalCatalogWindows10SsuPost },
];
const profiles = ['--live-contract', '--live-dialog', '--live-script-contract', '--live-research', '--live-research-tail', '--live-wua-research',
  '--live-catalog-detail-research', '--live-catalog-candidate-detail', ...postProfiles.map(profile => profile.flag)];
if (process.argv.length !== 3 || !profiles.includes(process.argv[2]!)) {
  console.error(`Opt-in required: historical-contract-capture.js ${profiles.join(' | ')} with separate authorization required for each fixed profile.`);
  process.exitCode = 2;
} else {
  try {
    const run = promisify(execFile);
    const dialog = process.argv[2] === '--live-dialog';
    const script = process.argv[2] === '--live-script-contract';
    const research = process.argv[2] === '--live-research';
    const researchTail = process.argv[2] === '--live-research-tail';
    const wuaResearch = process.argv[2] === '--live-wua-research';
    const catalogDetailResearch = process.argv[2] === '--live-catalog-detail-research';
    const catalogCandidateDetail = process.argv[2] === '--live-catalog-candidate-detail';
    const post = postProfiles.find(profile => profile.flag === process.argv[2]);
    const documentationResearch = research || researchTail || wuaResearch || catalogDetailResearch || catalogCandidateDetail;
    const urls = post ? [historicalCatalogDialogPostUrl] : catalogCandidateDetail ? historicalCatalogCandidateDetailUrls : catalogDetailResearch ? historicalCatalogDetailResearchUrls : wuaResearch ? historicalWuaResearchUrls : researchTail ? historicalResearchTailUrls : research ? historicalResearchUrls : script ? historicalScriptUrls : dialog ? historicalDialogUrls : historicalContractUrls;
    const budget = post ? historicalCatalogDialogPostBudget : catalogCandidateDetail ? historicalCatalogCandidateDetailBudget : catalogDetailResearch ? historicalCatalogDetailResearchBudget : wuaResearch ? historicalWuaResearchBudget : researchTail ? historicalResearchTailBudget : research ? historicalResearchBudget : script ? historicalScriptBudget : dialog ? historicalDialogBudget : historicalContractBudget;
    const capture = post ? post.create() : catalogCandidateDetail ? createHistoricalCatalogCandidateDetailCapture() : catalogDetailResearch ? createHistoricalCatalogDetailResearchCapture() : wuaResearch ? createHistoricalWuaResearchCapture() : researchTail ? createHistoricalResearchTailCapture() : research ? createHistoricalResearchCapture() : script ? createHistoricalScriptCapture() : dialog ? createHistoricalDialogCapture() : createHistoricalContractCapture();
    const revision = (await run('git', ['rev-parse', 'HEAD'], { timeout: 5000, maxBuffer: 4096, windowsHide: true })).stdout.trim();
    const dirty = (await run('git', ['status', '--porcelain'], { timeout: 5000, maxBuffer: 16384, windowsHide: true })).stdout.length > 0;
    if (!/^[a-f0-9]{40}$/.test(revision) || dirty) throw new WinbinError('UNSUPPORTED', 'Clean committed source required.');
    const parent = await safeRoot(post?.parent ?? (catalogCandidateDetail ? '.local/historical-catalog-candidate-detail' : catalogDetailResearch ? '.local/historical-catalog-detail-research' : wuaResearch ? '.local/historical-wua-research' : documentationResearch ? '.local/historical-research' : script ? '.local/historical-script-contract' : dialog ? '.local/historical-dialog' : '.local/historical-contract'));
    const root = join(parent, revision);
    await mkdir(root, { mode: 0o700 }); // Existing/uncertain attempts never replay, reset or overwrite.
    await safeRoot(root);
    const lock = await open(join(root, 'capture.lock'), 'wx', 0o600);
    try {
      const plan = { experiment: post?.experiment ?? (catalogCandidateDetail ? 'HISTORICAL-CATALOG-CANDIDATE-DETAIL' : catalogDetailResearch ? 'HISTORICAL-CATALOG-DETAIL-RESEARCH' : wuaResearch ? 'HISTORICAL-MICROSOFT-WUA-METADATA-RESEARCH' : researchTail ? 'HISTORICAL-MICROSOFT-METADATA-RESEARCH-TAIL' : research ? 'HISTORICAL-MICROSOFT-METADATA-RESEARCH' : script ? 'HISTORICAL-CATALOG-SCRIPTS' : dialog ? 'HISTORICAL-CATALOG-DIALOG' : 'HISTORICAL-CATALOG-CONTRACT'), sourceRevision: revision, urls,
        budget, methods: [post ? 'POST' : 'GET'], requestBodySha256: post ? createHash('sha256').update(post.body).digest('hex') : undefined, updateId: post?.updateId,
        redirects: false, retries: 0, credentials: false, codeEvaluation: false };
      await writeFile(join(root, 'dispatch.json'), JSON.stringify(plan, null, 2), { flag: 'wx', mode: 0o600 });
      const receipts: object[] = [];
      let manifestReceipt: object | undefined;
      const failureObservations: ContractFailureObservation[] = [];
      let failure: string | null = null;
      for (const [index, url] of urls.entries()) {
        try {
          const result = post ? await capture.post(url, post.body) : await capture.get(url);
          const entity = `${index}.txt`;
          await writeFile(join(root, entity), result.bytes, { flag: 'wx', mode: 0o600 });
          const sha256 = createHash('sha256').update(result.bytes).digest('hex');
          receipts.push({ url, entity, httpStatus: 200, bytes: result.bytes.length, sha256,
            contentType: result.contentType, retrievedAt: result.retrievedAt });
          if (post) {
            const manifest = projectCatalogDialogPost(result.bytes, sha256, post.updateId);
            const manifestEntity = 'manifest.json';
            await writeFile(join(root, manifestEntity), JSON.stringify(manifest, null, 2), { flag: 'wx', mode: 0o600 });
            manifestReceipt = { entity: manifestEntity, sourceEntity: entity, sourceSha256: manifest.sourceSha256, files: manifest.files.length,
              classification: manifest.classification, payloadDownloads: 0 };
          }
        } catch (error) { const observed = contractFailureObservation(error, url); failure = observed.code; failureObservations.push(observed); break; }
      }
      const report = { ...plan, observedAt: new Date().toISOString(), receipts, manifestReceipt, transfer: capture.summary(), failure, failureObservations,
        bodiesPrivate: true, payloadDownloads: 0, mutations: 0, publicationAuthorized: false,
        limitations: [post ? 'The POST response is inert private evidence; any returned package locator or digest remains a declaration and no locator dereference or package request was performed.' : catalogDetailResearch || catalogCandidateDetail ? 'Catalog detail HTML is source evidence only; no DownloadDialog POST, locator dereference or package request was performed.' : documentationResearch ? 'Documentation bodies are source evidence only; no WUA COM/service operation or Catalog file-list request was performed.' : 'Primary code is data only; constructor/file-list contract has not been interpreted or verified.',
          'Empty dialog may not expose the required contract; no continuation is authorized.',
          'Counts are application request/body accounting, not packet or account-wide audit.', 'No H0 replay, package inventory/availability, download, execution or publication is established.'] };
      await writeFile(join(root, 'capture.json'), JSON.stringify(report, null, 2), { flag: 'wx', mode: 0o600 });
      console.log(JSON.stringify(report, null, 2));
      if (failure) process.exitCode = 1;
    } finally { await lock.close(); }
  } catch (error) {
    console.error(JSON.stringify({ ok: false, code: error instanceof WinbinError ? error.code : 'INTERNAL',
      message: 'Contract capture stopped safely; preserve private state and inspect before any new authorization.' }));
    process.exitCode = 1;
  }
}
