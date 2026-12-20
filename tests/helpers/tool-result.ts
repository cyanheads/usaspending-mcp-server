/**
 * @fileoverview Helpers for reading text content from `runToolContract` results.
 * @module tests/helpers/tool-result
 */

import type { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { markdownText } from './markdown-text.js';

export type ContractResult = Awaited<ReturnType<typeof runToolContract>>;

/** Joins all text content blocks from a tool contract result. */
export function contentText(result: ContractResult): string {
  return result.content.map((b) => (b.type === 'text' ? b.text : '')).join('\n');
}

/** Joins and CommonMark-decodes all text content blocks from a tool contract result. */
export function renderedContentText(result: ContractResult): string {
  return markdownText(contentText(result));
}
