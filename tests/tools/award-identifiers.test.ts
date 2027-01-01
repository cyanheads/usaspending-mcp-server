/**
 * @fileoverview Whole identifier recognition and preservation of literal filters.
 * @module tests/tools/award-identifiers.test
 */
import { describe, expect, it } from 'vitest';
import {
  awardIdVariants,
  keywordIdVariants,
} from '@/mcp-server/tools/definitions/award-identifiers.js';

describe('printed award numbers', () => {
  it.each([
    ['N00024-17-C-2117', ['N00024-17-C-2117', 'N0002417C2117']],
    ['n00024-17-c-21ab1234', ['n00024-17-c-21ab1234', 'N00024-17-C-21AB1234', 'N0002417C21AB1234']],
    ['W911NF-22-1-ABCD', ['W911NF-22-1-ABCD', 'W911NF221ABCD']],
    ['W911NF-22-2-0156', ['W911NF-22-2-0156', 'W911NF2220156']],
    ['W911NF-22-3-0156', ['W911NF-22-3-0156', 'W911NF2230156']],
  ] as const)('keeps %s and adds uppercase and compact forms', (value, expected) => {
    expect(keywordIdVariants(value)).toEqual(expected);
    expect(awardIdVariants(value)).toEqual(expected);
  });

  it.each(['n0002417c2117', 'w911nf2220156'])('only expands compact %s for award_ids', (value) => {
    expect(awardIdVariants(value)).toEqual([value, value.toUpperCase()]);
    expect(keywordIdVariants(value)).toEqual([value]);
  });

  it.each([
    'nnk14ma74c',
    'EMT-2023-PD-0003',
    'N00024-17-C-211',
    'N00024-17-C-211712345',
    'W911NF-22-4-0156',
    'W911NF-22-2-01567',
    'N00024-17-C-2117 work',
    'N00024-17-C-2117 ',
    'N00024-17C-2117',
    'N00024-17-C-2117\n',
    'N00024-1Z-C-2117',
    'A005ßA-17-C-2117',
  ])('leaves %j alone', (value) => {
    expect(awardIdVariants(value)).toEqual([value]);
    expect(keywordIdVariants(value)).toEqual([value]);
  });
});
