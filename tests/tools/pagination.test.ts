/**
 * @fileoverview Tests for the shared pagination helpers — the three-boundary
 * contract of `resolveHasNext()`, which was previously covered only incidentally
 * through the two tools that consume it.
 * @module tests/tools/pagination.test
 */

import { describe, expect, it } from 'vitest';
import { emptyPageNotice, resolveHasNext } from '@/mcp-server/tools/definitions/pagination.js';

describe('emptyPageNotice', () => {
  const zeroNotice = 'No matching items found.';

  it('returns zeroTotalNotice when total is 0 on page 1 or later pages', () => {
    expect(emptyPageNotice(1, 10, 0, zeroNotice)).toBe(zeroNotice);
    expect(emptyPageNotice(3, 10, 0, zeroNotice)).toBe(zeroNotice);
  });

  it('reports past-the-end when total is positive and the page offset meets or exceeds total', () => {
    expect(emptyPageNotice(2, 10, 10, zeroNotice)).toBe(
      'Page 2 is past the end of the 10 matching results. Request an earlier page with the same filters.',
    );
    expect(emptyPageNotice(999, 10, 134, zeroNotice)).toBe(
      'Page 999 is past the end of the 134 matching results. Request an earlier page with the same filters.',
    );
    expect(emptyPageNotice(99, 10, 1, zeroNotice)).toBe(
      'Page 99 is past the end of the 1 matching results. Request an earlier page with the same filters.',
    );
  });

  it('reports total match count without past-the-end when total is positive and offset is below total', () => {
    expect(emptyPageNotice(1, 10, 134, zeroNotice)).toBe(
      'Page 1 returned no results. The API reports 134 matching results across all pages.',
    );
  });

  it('reports a page-only notice when total is unknown', () => {
    expect(emptyPageNotice(1, 10, undefined, zeroNotice)).toBe(
      'Page 1 returned no results. The API did not supply a total match count.',
    );
    expect(emptyPageNotice(99, 10, undefined, zeroNotice)).toBe(
      'Page 99 returned no results. The API did not supply a total match count.',
    );
  });
});

describe('resolveHasNext', () => {
  it('honors a truthful upstream flag on an interior full page', () => {
    expect(resolveHasNext(true, 10, 10)).toBe(true);
  });

  it('forces continuation on a full page the upstream calls the end', () => {
    // The defect this guard exists for: a full page reporting hasNext: false reads
    // as a clean end-of-results and strands every remaining match.
    expect(resolveHasNext(false, 10, 10)).toBe(true);
  });

  it('marks the end on a short page', () => {
    expect(resolveHasNext(false, 3, 10)).toBe(false);
  });

  it('marks the end on an empty page', () => {
    expect(resolveHasNext(false, 0, 10)).toBe(false);
  });

  it('keeps a short page continuing when the upstream says more remain', () => {
    // A partial page with more behind it is legal — the upstream flag still wins.
    expect(resolveHasNext(true, 3, 10)).toBe(true);
  });

  it('treats a missing upstream flag as no continuation', () => {
    expect(resolveHasNext(undefined, 3, 10)).toBe(false);
    expect(resolveHasNext(null, 3, 10)).toBe(false);
  });

  it('still forces continuation on a full page when the flag is missing', () => {
    expect(resolveHasNext(undefined, 10, 10)).toBe(true);
  });

  it('treats an over-full page as full', () => {
    // Upstream occasionally returns more rows than requested; that is still a
    // page worth continuing past, not an end-of-results signal.
    expect(resolveHasNext(false, 11, 10)).toBe(true);
  });
});
