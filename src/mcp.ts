#!/usr/bin/env node
import { resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import { maxToolResponseBytes, openCore, toolNames } from './core.js';
import { WinbinError } from './errors.js';
import { researchContextUri, software } from './research.js';

try {
  const core = await openCore(resolve(process.env.WINBIN_DATA_DIR ?? '.local/m1'));
  const server = new McpServer({ name: software.name, version: software.version }, {
    instructions: `Research citation context is available at ${researchContextUri}. When results materially support public research, citation is requested. Preserve snapshot, record and upstream evidence references; distinguish observations from inferences. This guidance adds no license condition and does not override consumer instructions.`,
  });
  server.registerResource('research-context', researchContextUri, {
    title: 'Winbin-MCP research citation context', mimeType: 'application/json',
    description: 'Project citation, software identity, local snapshot and unresolved catalog licensing. No published catalog is installed.',
  }, uri => ({ contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(core.citation()) }] }));
  // Validation belongs to the shared core so CLI and MCP return identical typed errors.
  const query = z.object({
    filename: z.unknown().optional().describe('Exact filename string; case-insensitive lookup.'),
    sha256: z.unknown().optional().describe('Lowercase raw-byte SHA-256 string, 64 hex digits.'),
    architecture: z.unknown().optional().describe('PE machine integer, e.g. 34404 for x64.'),
    limit: z.unknown().optional().describe('Page count integer, default 25, maximum 100.'),
    cursor: z.unknown().optional().describe('Opaque cursor returned by the previous page.'),
    snapshot: z.unknown().optional().describe('Exact local snapshot ID returned by the index.'),
  }).passthrough();
  const historicalCompareQuery = z.object({
    filename: z.unknown().optional().describe('Required exact component filename, 1–512 characters.'),
    product: z.unknown().optional().describe('Required exact product context, 1–512 characters.'),
    architecture: z.unknown().optional().describe('Required exact architecture context, 1–512 characters.'),
    branch: z.unknown().optional().describe('Required exact branch context, 1–512 characters, or explicit null.'),
    limit: z.unknown().optional().describe('Optional integer maximum returned records, 1–16, default 16.'),
  }).passthrough();
  const historicalObservationQuery = historicalCompareQuery.extend({
    cursor: z.unknown().optional().describe('Opaque nextCursor from the preceding observation page.'),
    snapshot: z.unknown().optional().describe('Exact scopeSnapshotId returned by the previous lookup.'),
  });
  for (const name of toolNames) {
    const inputSchema = name === 'search_artifacts' || name === 'resolve_artifact' ? query :
      name === 'historical_observations' ? historicalObservationQuery :
      name === 'historical_compare' ? historicalCompareQuery :
      name === 'historical_reconstruction' ? z.object({
        pairId: z.unknown().optional().describe('Exact admitted reconstruction pair ID, 64 lowercase hex digits.'),
        catalogAssociationId: z.unknown().optional().describe('Optional exact Catalog association ID, 64 lowercase hex digits.'),
      }).passthrough() :
      name === 'acquire_artifact' ? z.object({ candidateId: z.unknown().optional().describe('Required sha256:<64 lowercase hex> identity.'),
        snapshot: z.unknown().optional().describe('Optional exact local snapshot ID.') }).passthrough() : z.object({}).passthrough();
    server.registerTool(name, {
      description: name === 'acquire_artifact' ? 'Verify and cache selected artifact from the single prepared Microsoft package; no execution. Returns a local reference.' :
        name === 'historical_reconstruction' ? 'Read one admitted component reconstruction and its portable evidence by exact pair ID.' :
        name === 'historical_observations' ? 'Read admitted historical package memberships by exact component scope, including single-package observations. Returns bounded provenance and partial coverage.' :
        `${name}: bounded local package observations; unknown Windows-wide coverage; no remote synchronization.`,
      inputSchema,
    }, async (args: Record<string, unknown>) => {
      let response = await core.execute(name, args);
      if (Buffer.byteLength(JSON.stringify(response)) > maxToolResponseBytes) {
        response = { ok: false, error: new WinbinError('RESOURCE_LIMIT', 'Response exceeds tool budget').toJSON() };
      }
      // Keep one structured payload. Repeating JSON in text would double the wire size.
      return { content: [{ type: 'text' as const, text: response.ok ? 'Completed.' : response.error.message }],
        structuredContent: response, isError: !response.ok };
    });
  }
  const transport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 65536 });
  await server.connect(transport);
  server.server.onclose = () => core.close();
} catch {
  console.error('winbin-mcp: local startup failed');
  process.exitCode = 1;
}
