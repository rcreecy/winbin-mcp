import { WinbinError } from './errors.js';
import type { ErrorCode } from './errors.js';
import { historicalContractUrls, historicalScriptUrls, historicalResearchUrls, historicalResearchTailUrls, h0HeldOutUrls, historicalWindows10SearchUrls } from './historical-source.js';

const fixedLocations = new Set([...historicalContractUrls, ...historicalScriptUrls, ...historicalResearchUrls, ...historicalResearchTailUrls, ...h0HeldOutUrls, ...historicalWindows10SearchUrls]);

export interface ContractFailureObservation {
  url: string;
  code: ErrorCode;
  httpStatus: number | null;
  observedAt: string;
}
/** Preserve only local typed code and bounded numeric response status. Never serialize upstream messages/details. */
export function contractFailureObservation(error: unknown, url: string): ContractFailureObservation {
  if (!fixedLocations.has(url)) throw new WinbinError('INVALID_INPUT', 'Contract failure location is outside the frozen plan.');
  const status = error instanceof WinbinError ? error.details?.httpStatus : undefined;
  return { url, code: error instanceof WinbinError ? error.code : 'INTERNAL',
    httpStatus: typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599 ? status : null,
    observedAt: new Date().toISOString() };
}
