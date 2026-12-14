import { z } from 'zod';
import { HistoricalLedger } from '../src/historical-ledger.js';
import { parseReviewedEvidenceJson, readRetainedEvidenceFile } from '../src/retained-evidence-file.js';

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const component = z.object({ name: z.string(), architecture: z.string(), language: z.string(), publicKeyToken: z.string() });
const reconstructed = z.object({
  kb: z.string(), componentVersion: z.string(), bytes: z.number(), sha256: sha,
  architecture: z.string(), manifestDigestMatch: z.literal(true),
});
const reconstructionEvidence = z.object({
  schemaVersion: z.literal(1),
  evidenceKind: z.literal('actual bounded offline PA31 component reconstruction'),
  component: component.extend({ filename: z.string() }),
  receipt: z.object({ dispatchSha256: sha, resultSha256: sha }),
  code: z.object({ workerSha256: sha }),
  forward: z.object({ outerSha256: sha }),
  outputs: z.object({ baseline: reconstructed, descendant: reconstructed }),
  actual: z.object({ appliedTransforms: z.literal(2), materializedBinaryBytes: z.literal(0), payloadExecution: z.literal(false) }),
});
const manifestEvidence = z.object({
  schemaVersion: z.literal(1),
  evidenceKind: z.literal('retained paired DCM1 assembly manifest semantic projection'),
  projection: component,
  versions: z.array(z.object({
    kb: z.string(), componentVersion: z.string(), outerSha256: sha, digestProjectionReceiptSha256: sha,
    componentFileDigest: z.object({
      file: z.string(), algorithm: z.literal('http://www.w3.org/2000/09/xmldsig#sha256'),
      transforms: z.tuple([z.literal('urn:schemas-microsoft-com:HashTransforms.Identity')]), sha256: sha,
    }),
  })).length(2),
});

function readEvidence(path: string, expected: string): unknown {
  return parseReviewedEvidenceJson(readRetainedEvidenceFile(path, 128 * 1024, sha.parse(expected)));
}

const args = process.argv.slice(2);
const [ledgerPath, baselineClosureId, descendantClosureId, reconstructionPath, reconstructionHash,
  manifestPath, manifestHash] = args;
if (args.length !== 7 || !ledgerPath || !baselineClosureId || !descendantClosureId ||
    !reconstructionPath || !reconstructionHash || !manifestPath || !manifestHash) {
  throw new Error('Usage: persist-b1-reconstruction <ledger> <baseline-closure> <descendant-closure> <reconstruction.json> <reconstruction-sha256> <manifests.json> <manifests-sha256>');
}
const result = reconstructionEvidence.parse(readEvidence(reconstructionPath, reconstructionHash));
const manifests = manifestEvidence.parse(readEvidence(manifestPath, manifestHash));
const { filename, ...resultComponent } = result.component;
for (const field of ['name', 'architecture', 'language', 'publicKeyToken'] as const) {
  if (resultComponent[field] !== manifests.projection[field]) throw new Error('Reconstruction does not match the manifest component.');
}
function endpoint(closureId: string, output: z.infer<typeof reconstructed>) {
  const matches = manifests.versions.filter(manifest => manifest.kb === output.kb &&
    manifest.componentVersion === output.componentVersion && manifest.componentFileDigest.file === filename);
  if (matches.length !== 1 || output.architecture !== resultComponent.architecture) {
    throw new Error('Reconstruction has no unique expected manifest identity.');
  }
  const [manifest] = matches;
  return {
    closureId, outerSha256: manifest!.outerSha256, version: output.componentVersion,
    bytes: output.bytes, digest: output.sha256, expectedDigest: manifest!.componentFileDigest.sha256,
    manifestReceiptSha256: manifest!.digestProjectionReceiptSha256,
  };
}

const baseline = endpoint(baselineClosureId, result.outputs.baseline);
const descendant = endpoint(descendantClosureId, result.outputs.descendant);
if (result.forward.outerSha256 !== descendant.outerSha256 || baseline.digest !== baseline.expectedDigest ||
    descendant.digest !== descendant.expectedDigest) throw new Error('Reconstruction outer container or independent digest changed.');

const pair = {
  profile: 'pa31-reverse-forward-v1', component: resultComponent.name, filename,
  architecture: resultComponent.architecture, language: resultComponent.language, publicKeyToken: resultComponent.publicKeyToken,
  baseline, descendant, reconstructionReceiptSha256: result.receipt.resultSha256,
  configurationSha256: result.receipt.dispatchSha256, implementationSha256: result.code.workerSha256,
};
const reader = new HistoricalLedger(ledgerPath, { readOnly: true });
try { reader.checkReconstructionPairAdmission(pair); }
finally { reader.close(); }
const ledger = new HistoricalLedger(ledgerPath);
try {
  const id = ledger.commitReconstructionPair(pair);
  process.stdout.write(`${JSON.stringify({ id, pair: ledger.reconstructionPair(id) })}\n`);
} finally { ledger.close(); }
