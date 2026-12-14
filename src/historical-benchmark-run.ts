import { createHash } from 'node:crypto';
import { WinbinError } from './errors.js';
import { verifyHistoricalBenchmarkReport } from './historical-benchmark.js';
import type { HistoricalBenchmarkReport } from './historical-benchmark.js';

const SHA256 = /^[a-f0-9]{64}$/;
const RUN_ID = /^[A-Za-z0-9._-]{1,128}$/;

export interface HistoricalBenchmarkReplay {
  sourceRevision: string;
  codeSha256: string;
  configurationSha256: string;
  schemaSha256: string;
  inputSha256s: string[];
  outputSha256: string;
}

export interface HistoricalBenchmarkQuery {
  status: 'complete' | 'unsupported';
  evidenceSha256: string;
  resultSha256: string | null;
}

export interface HistoricalBenchmarkRunEnvelope {
  schemaVersion: 1;
  runId: string;
  report: HistoricalBenchmarkReport;
  replay: HistoricalBenchmarkReplay;
  query: HistoricalBenchmarkQuery;
  runSha256: string;
}

/** Independently supplied fixture evidence; not serialized into the run envelope. */
export interface HistoricalBenchmarkRunAnchors {
  replayOutputSha256: string;
  queryResultSha256: string | null;
}

function invalid(message: string): never { throw new WinbinError('INVALID_INPUT', message); }
function exact(value: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))) invalid('Historical benchmark run has unsupported fields.');
}
function digest(value: unknown, label: string): string {
  if (typeof value !== 'string' || !SHA256.test(value)) invalid(`${label} is invalid.`);
  return value;
}
function revision(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{40}$/.test(value)) invalid(`${label} is invalid.`);
  return value;
}
function sameInputs(left: string[], right: string[]): boolean {
  const expected = [...right].sort();
  return left.length === expected.length && [...left].sort().every((value, index) => value === expected[index]);
}

const canonical = (value: Omit<HistoricalBenchmarkRunEnvelope, 'runSha256'>): Buffer => Buffer.from(JSON.stringify(value), 'utf8');

/** Bind replay and query observations to one already-validated benchmark report. */
export function verifyHistoricalBenchmarkRun(value: unknown, anchors: HistoricalBenchmarkRunAnchors): HistoricalBenchmarkRunEnvelope {
  if (!anchors || typeof anchors !== 'object' || !SHA256.test(anchors.replayOutputSha256) ||
      (anchors.queryResultSha256 !== null && !SHA256.test(anchors.queryResultSha256))) invalid('Historical benchmark run anchors are invalid.');
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Historical benchmark run must be an object.');
  const root = value as Record<string, unknown>;
  exact(root, ['schemaVersion', 'runId', 'report', 'replay', 'query', 'runSha256']);
  if (root.schemaVersion !== 1 || typeof root.runId !== 'string' || !RUN_ID.test(root.runId)) invalid('Historical benchmark run identity is invalid.');
  const report = verifyHistoricalBenchmarkReport(root.report);
  const replayValue = root.replay;
  if (!replayValue || typeof replayValue !== 'object' || Array.isArray(replayValue)) invalid('Historical benchmark replay is invalid.');
  const replayRoot = replayValue as Record<string, unknown>;
  exact(replayRoot, ['sourceRevision', 'codeSha256', 'configurationSha256', 'schemaSha256', 'inputSha256s', 'outputSha256']);
  const inputSha256s = replayRoot.inputSha256s;
  if (!Array.isArray(inputSha256s) || inputSha256s.length !== report.inputs.length) {
    invalid('Replay input count does not match the benchmark report.');
  }
  const replay = {
    sourceRevision: revision(replayRoot.sourceRevision, 'Replay source revision'),
    codeSha256: digest(replayRoot.codeSha256, 'Replay code identity'),
    configurationSha256: digest(replayRoot.configurationSha256, 'Replay configuration identity'),
    schemaSha256: digest(replayRoot.schemaSha256, 'Replay schema identity'),
    inputSha256s: report.inputs.map((_, index) => digest(inputSha256s[index], `Replay input ${index}`)),
    outputSha256: digest(replayRoot.outputSha256, 'Replay output identity'),
  };
  if (replay.sourceRevision !== report.sourceRevision || replay.codeSha256 !== report.codeSha256 ||
      replay.configurationSha256 !== report.configurationSha256 || replay.schemaSha256 !== report.schemaSha256 ||
      !sameInputs(replay.inputSha256s, report.inputs.map(input => input.sha256))) invalid('Replay does not bind the benchmark report identities.');
  const queryValue = root.query;
  if (!queryValue || typeof queryValue !== 'object' || Array.isArray(queryValue)) invalid('Historical benchmark query is invalid.');
  const queryRoot = queryValue as Record<string, unknown>;
  exact(queryRoot, ['status', 'evidenceSha256', 'resultSha256']);
  if (queryRoot.status !== 'complete' && queryRoot.status !== 'unsupported') invalid('Historical benchmark query status is invalid.');
  const query = { status: queryRoot.status as HistoricalBenchmarkQuery['status'], evidenceSha256: digest(queryRoot.evidenceSha256, 'Query evidence identity'), resultSha256: queryRoot.resultSha256 === null ? null : digest(queryRoot.resultSha256, 'Query result identity') };
  const queryGroup = report.groups.find(group => group.group === 'query');
  if (!queryGroup || queryGroup.status !== query.status || !report.inputs.some(input => input.evidenceSha256 === query.evidenceSha256) ||
      (query.status === 'unsupported' && query.resultSha256 !== null) || (query.status === 'complete' && query.resultSha256 === null)) {
    invalid('Query evidence does not bind the benchmark report scope.');
  }
  if (replay.outputSha256 !== anchors.replayOutputSha256 || query.resultSha256 !== anchors.queryResultSha256) invalid('Run output identities do not match independent evidence anchors.');
  const runSha256 = digest(root.runSha256, 'Run envelope digest');
  const base = { schemaVersion: 1 as const, runId: root.runId as string, report, replay, query };
  if (createHash('sha256').update(canonical(base)).digest('hex') !== runSha256) invalid('Historical benchmark run digest mismatch.');
  return { ...base, runSha256 };
}
