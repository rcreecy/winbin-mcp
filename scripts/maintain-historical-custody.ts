import { WinbinError } from '../src/errors.js';
import { historicalCustodyPrincipal, maintainHistoricalCustody, readCustodyControl } from '../src/historical-managed-custody.js';

const [mode, path, selection, sha256, length, ...extra] = process.argv.slice(2);
try {
  if (!path || extra.length || (mode === '--register'
    ? !sha256 || !length || !/^\d{1,10}$/u.test(length)
    : (mode !== '--initialize' && mode !== '--run') || sha256 !== undefined)) {
    throw new WinbinError('INVALID_INPUT', 'Usage: maintain-historical-custody --initialize|--run <policy.json> <policy-sha256> or --register <policy.json> <policy-sha256> <artifact-sha256> <bytes>');
  }
  if (!selection || !/^[a-f0-9]{64}$/u.test(selection)) {
    throw new WinbinError('OFFLINE', 'No current standing authority for managed custody.');
  }
  const readPolicy = () => readCustodyControl(path);
  const authority = await readPolicy();
  const command = mode === '--register'
    ? { mode: 'register' as const, sha256: sha256!, bytes: Number(length) }
    : { mode: mode === '--initialize' ? 'initialize' as const : 'run' as const };
  const result = await maintainHistoricalCustody(command, authority, selection, historicalCustodyPrincipal(), readPolicy);
  console.log(JSON.stringify(result));
  if ('results' in result && result.results.some(item =>
    ['interrupted', 'externally-missing', 'unregistered', 'refused', 'denied'].includes(item.outcome))) process.exitCode = 2;
} catch (error) {
  const failure = error instanceof WinbinError ? error : new WinbinError('INTEGRITY_FAILURE', 'Managed custody could not reconcile safely.');
  console.error(JSON.stringify({ code: failure.code, message: failure.message }));
  process.exitCode = 1;
}
