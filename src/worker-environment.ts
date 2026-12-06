/** Minimal platform variables required to start the fixed Node workers. */
export function parserWorkerEnvironment(): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = { NODE_OPTIONS: '' };
  const allowed = process.platform === 'win32'
    ? new Set(['path', 'systemroot', 'windir', 'systemdrive', 'temp', 'tmp'])
    : new Set(['path']);
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && allowed.has(name.toLowerCase())) environment[name] = value;
  }
  return environment;
}
