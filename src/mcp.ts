import { resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import { openCore, toolNames } from './core.js';
import { WinbinError } from './errors.js';

try {
  const core = await openCore(resolve(process.env.WINBIN_DATA_DIR ?? '.local/m1'));
  const server = new McpServer({ name: 'winbin-mcp', version: '0.0.0' });
  // Validation belongs to the shared core so CLI and MCP return identical typed errors.
  const query = z.object({
    filename: z.unknown().optional().describe('Exact filename string; case-insensitive lookup.'),
    sha256: z.unknown().optional().describe('Lowercase raw-byte SHA-256 string, 64 hex digits.'),
    architecture: z.unknown().optional().describe('PE machine integer, e.g. 34404 for x64.'),
    limit: z.unknown().optional().describe('Page count integer, default 25, maximum 100.'),
    cursor: z.unknown().optional().describe('Opaque cursor returned by the previous page.'),
    snapshot: z.unknown().optional().describe('Exact local snapshot ID returned by the index.'),
  }).passthrough();
  for (const name of toolNames) {
    const inputSchema = name === 'search_artifacts' || name === 'resolve_artifact' ? query :
      name === 'acquire_artifact' ? z.object({ candidateId: z.unknown().optional().describe('Required sha256:<64 lowercase hex> identity.'),
        snapshot: z.unknown().optional().describe('Optional exact local snapshot ID.') }).passthrough() : z.object({}).passthrough();
    server.registerTool(name, {
      description: name === 'acquire_artifact' ? 'Verify and cache selected artifact from the single prepared Microsoft package; no execution. Returns a local reference.' :
        `${name}: bounded local package observations; unknown Windows-wide coverage; no remote synchronization.`,
      inputSchema,
    }, async args => {
      let response = await core.execute(name, args);
      if (Buffer.byteLength(JSON.stringify(response)) > 65000) {
        response = { ok: false, error: new WinbinError('RESOURCE_LIMIT', 'Response exceeds tool budget').toJSON() };
      }
      // Keep one structured payload. Repeating JSON in text would double the wire size.
      return { content: [{ type: 'text' as const, text: response.ok ? 'Completed.' : response.error.message }],
        structuredContent: response, isError: !response.ok };
    });
  }
  const transport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 65536 });
  await server.connect(transport);
  server.server.onclose = () => core.index.close();
} catch {
  console.error('winbin-mcp: local startup failed');
  process.exitCode = 1;
}
