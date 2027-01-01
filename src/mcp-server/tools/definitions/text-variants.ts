/**
 * @fileoverview Literal-first spellings for USAspending’s text searches.
 * @module mcp-server/tools/definitions/text-variants
 */
import type { Context } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import type { USASpendingService } from '@/services/usaspending/usaspending-service.js';

/** Fold punctuation, Latin accents and internal spaces without trimming significant edges. */
export function textVariants(value: string): [string, ...string[]] {
  if (!/['\u0080-\uFFFF]| {2}/.test(value)) return [value];
  const folded = value
    .replace(/ {2,}/g, (spaces, offset: number) =>
      offset && offset + spaces.length < value.length ? ' ' : spaces,
    )
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/(\p{Script=Latin})\p{M}*/gu, (_, letter: string) =>
      letter.charCodeAt(0) < 128 ? letter : letter.normalize('NFD').replace(/\p{M}/gu, ''),
    );
  const curly = folded.replaceAll("'", '’');
  return [
    value,
    ...(folded === value ? [] : [folded]),
    ...(curly === value || curly === folded ? [] : [curly]),
  ];
}

/** Share the service budget across every spelling, including retries and response reads. */
export function spellingDeadline(
  svc: USASpendingService,
  variants: readonly string[],
): [] | [number] {
  return variants.length > 1 ? [Math.min(svc.requestDeadline(), Date.now() + 45_000)] : [];
}

/** A failed generated spelling must not discard results for the caller's literal query. */
export async function mergeSpellings<T>(
  terms: string[],
  lookup: (term: string) => Promise<T[]>,
  key: (row: T) => string | undefined,
  notices: string[],
  ctx: Context,
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  for (const term of terms) {
    ctx.signal.throwIfAborted();
    let matches: T[];
    try {
      matches = await lookup(term);
    } catch (err) {
      if (
        ctx.signal.aborted ||
        !rows.length ||
        !(err instanceof McpError) ||
        !(
          err.code === JsonRpcErrorCode.ServiceUnavailable ||
          err.code === JsonRpcErrorCode.Timeout ||
          err.code === JsonRpcErrorCode.RateLimited ||
          err.data?.errorSource === 'FetchHttpError'
        )
      )
        throw err;
      notices.push(
        `Partial results. The alternate spelling ${JSON.stringify(term)} could not be checked. Search that spelling separately to check its matches.`,
      );
      break;
    }
    ctx.signal.throwIfAborted();
    if (term !== terms[0]) notices.push(`Also searched for ${JSON.stringify(term)}.`);
    if (terms.length === 1) return matches;
    for (const row of matches) {
      const code = key(row);
      if (code && seen.has(code)) continue;
      if (code) seen.add(code);
      rows.push(row);
    }
  }
  return rows;
}

/** A paged lookup can change spelling only on a known zero, never a page beyond the end. */
export async function lookupSpelling<T>(
  terms: [string, ...string[]],
  lookup: (term: string) => Promise<T>,
  missed: (result: T) => boolean,
  notices: string[],
  ctx: Context,
): Promise<T> {
  const [first, ...others] = terms;
  let result = await lookup(first);
  for (const term of others) {
    ctx.signal.throwIfAborted();
    if (!missed(result)) break;
    result = await lookup(term);
    ctx.signal.throwIfAborted();
    notices.push(`Also searched for ${JSON.stringify(term)}.`);
  }
  return result;
}
