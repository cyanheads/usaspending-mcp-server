/**
 * @fileoverview Helper to read a tool's advertised `inputSchema` from `tools/list`
 * through the framework's Worker handler, matching what MCP clients receive.
 * @module tests/helpers/advertised-schema
 */

import type { AnyToolDefinition } from '@cyanheads/mcp-ts-core/tools';
import { createWorkerHandler } from '@cyanheads/mcp-ts-core/worker';
import { expect, vi } from 'vitest';

/**
 * Returns the `inputSchema` `tools/list` advertises for a single tool definition.
 * Stubs serverless/transport/log env vars so `createWorkerHandler` does not leak
 * into later tests.
 */
export async function advertisedInputSchema(
  definition: AnyToolDefinition,
): Promise<Record<string, unknown>> {
  for (const name of ['IS_SERVERLESS', 'MCP_TRANSPORT_TYPE', 'MCP_LOG_LEVEL']) {
    vi.stubEnv(name, undefined);
  }
  try {
    const worker = createWorkerHandler({ name: 'usaspending-mcp-server', tools: [definition] });
    const response = await worker.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2026-07-28',
          'Mcp-Method': 'tools/list',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
          params: {
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
      }),
      { LOG_LEVEL: 'error' },
      { waitUntil: () => undefined, passThroughOnException: () => undefined },
    );
    const { result } = (await response.json()) as {
      result: { tools: { name: string; inputSchema: Record<string, unknown> }[] };
    };
    expect(result.tools.map((t) => t.name)).toEqual([definition.name]);
    return result.tools[0]!.inputSchema;
  } finally {
    vi.unstubAllEnvs();
  }
}
