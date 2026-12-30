/**
 * @fileoverview Unit tests for the shared buildFilters utility.
 * @module tests/utils/filters.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANALYTICS_RECIPIENT_NAME_FIELD,
  AWARD_SCOPE_FILTER_FIELDS,
  awardScopeEcho,
  describeAwardScope,
  resolveAwardScope,
  subawardRecipientTypesNotice,
} from '@/mcp-server/tools/definitions/award-scope-filters.js';
import {
  analyticsTypeMismatch,
  applyContractFilters,
  applyLocationFilters,
  awardTypeCodesField,
  buildFilters,
  CODE_FILTER_FIELDS,
  CONTRACT_FILTER_FIELDS,
  contractFilterEcho,
  defaultAwardTypeCodesField,
  describeContractFilters,
  describeLocationFilters,
  LOCATION_FILTER_FIELDS,
  locationFilterEcho,
  NESTED_LOCATION_FILTER_FIELDS,
  normalizeAwardTypeCodes,
  normalizeCodeFilters,
  normalizeContractFilters,
  normalizeEffectiveFilters,
  resolveLocationFilters,
} from '@/mcp-server/tools/definitions/filters.js';
import { LocationFilterSchema, resolveLocation } from '@/mcp-server/tools/definitions/locations.js';

describe('effective filter validation', () => {
  it.each(['P', 'C', 'R'])('preserves recipient level %s', (level) => {
    expect(
      normalizeEffectiveFilters({ recipient_id: `00000000-0000-0000-0000-000000000000-${level}` }),
    ).toEqual({ recipient_id: `00000000-0000-0000-0000-000000000000-${level}` });
  });
  it.each([
    'ABCDEFGHIJKL',
    '00000000-0000-0000-0000-000000000000',
    '00000000-0000-0000-0000-000000000000-PC',
    '00000000-0000-0000-0000-000000000000-X',
    '00000000-0000-0000-0000-00000000000Z-P',
  ])('rejects malformed recipient %s', (recipient_id) => {
    expect(normalizeEffectiveFilters({ recipient_id })).toMatchObject({
      reason: 'invalid_recipient_id',
    });
  });
  it('keeps scanner and reused code-filter paths within linear thread CPU bounds', () => {
    const guard = (small: number, large: number) => {
      if (large >= 1_000_000 || large / Math.max(small, 1) >= 256)
        throw new Error('CPU guard exceeded');
    };
    expect(() => guard(1, 257)).toThrow('CPU guard exceeded');
    expect(() => guard(100_000, 1_000_000)).toThrow('CPU guard exceeded');
    const shapes = [
      (n: number) => `${'0'.repeat(n)}54`,
      (n: number) => `${'5_'.repeat(n)}4`,
      (n: number) => `${'+('.repeat(n)}54`,
      (n: number) => `${'0'.repeat(n)}54\n`,
      (n: number) => `${'0\n'.repeat(n)}54`,
    ];
    for (const shape of shapes) {
      const readings: number[] = [];
      for (const size of [1250, 5000, 20000, 80000]) {
        const value = shape(size);
        const run = () => {
          normalizeEffectiveFilters({ naics_codes: [value], recipient_id: value });
          normalizeAwardTypeCodes([value]);
          awardTypeCodesField('test').safeParse(value);
          CODE_FILTER_FIELDS.def_codes.safeParse([value]);
          normalizeCodeFilters({ def_codes: [value] });
          for (const field of Object.values(CONTRACT_FILTER_FIELDS)) field.safeParse([value]);
          normalizeContractFilters({ set_aside_type_codes: [value] });
        };
        // Warm each size before samples so tier transitions cannot masquerade as growth.
        for (let i = 0; i < 30; i++) run();
        const samples = [];
        for (let sample = 0; sample < 3; sample++) {
          const start = process.threadCpuUsage();
          for (let i = 0; i < 20; i++) run();
          const usage = process.threadCpuUsage(start);
          samples.push(usage.user + usage.system);
        }
        readings.push(Math.min(...samples));
        expect(normalizeEffectiveFilters({ recipient_id: value })).toMatchObject({
          reason: 'invalid_recipient_id',
        });
        expect(CODE_FILTER_FIELDS.def_codes.safeParse([value]).success).toBe(false);
        expect(normalizeCodeFilters({ def_codes: [value] }).def_codes).toEqual([
          value.toUpperCase(),
        ]);
        for (const field of Object.values(CONTRACT_FILTER_FIELDS)) {
          expect(field.safeParse([value]).success).toBe(false);
        }
        expect(normalizeContractFilters({ set_aside_type_codes: [value] })).toEqual({
          set_aside_type_codes: [value.toUpperCase()],
        });
        const normalized = normalizeEffectiveFilters({ naics_codes: [value] });
        if (value.includes('_')) expect(normalized).toMatchObject({ reason: 'invalid_naics_code' });
        else if (value.includes('(') || value.slice(0, -1).includes('\n'))
          expect(normalized).toEqual({ naics_codes: [value] });
        else expect(normalized).toEqual({ naics_codes: ['54'] });
      }
      guard(readings[0]!, readings[3]!);
    }
    // Synchronous: vitest cannot interrupt the body, so a wall-clock timeout guards no hang
    // and only fails linear work on a loaded machine; the thread-CPU guard bounds growth.
  }, 0);
  it.each([
    ['054', '54'],
    ['+54', '54'],
    [' 54 ', '54'],
    ['00541512', '541512'],
    ['54_15', '5415'],
    ['５４', '５４'],
  ])('normalizes %s to %s', (value, expected) => {
    expect(normalizeEffectiveFilters({ naics_codes: [value] })).toEqual({
      naics_codes: [expected],
    });
  });
  it.each(['abc', '541', '54151', '00'])('rejects known invalid NAICS %s', (value) => {
    expect(normalizeEffectiveFilters({ naics_codes: [value] })).toMatchObject({
      reason: 'invalid_naics_code',
    });
  });
  it('preserves significant keyword whitespace and rejects short effective keywords', () => {
    expect(normalizeEffectiveFilters({ keywords: [' AI'] })).toEqual({ keywords: [' AI'] });
    expect(normalizeEffectiveFilters({ keywords: ['AI'] })).toMatchObject({
      reason: 'invalid_keyword',
    });
  });
  it('normalizes arbitrary recipient hash bits without UUID restrictions', () => {
    expect(
      normalizeEffectiveFilters({ recipient_id: 'ABCDEF12-1234-0000-0000-ABCDEF123456-R' }),
    ).toEqual({ recipient_id: 'abcdef12-1234-0000-0000-abcdef123456-R' });
    expect(normalizeEffectiveFilters({ recipient_id: '' })).toEqual({});
    expect(normalizeEffectiveFilters({ recipient_id: 'not-a-hash' })).toMatchObject({
      reason: 'invalid_recipient_id',
      message: expect.stringContaining('usaspending_search_recipients'),
    });
  });
});

describe('buildFilters', () => {
  it.each([
    'Department of the Interior',
    'U.S. Geological Survey',
    'Office of the Secretary',
    'ZZZ invented agency',
  ])('matches both tiers for %s without a parent restriction', (name) => {
    expect(buildFilters({ agency_name: name }).filters.agencies).toEqual([
      { type: 'awarding', tier: 'toptier', name },
      { type: 'awarding', tier: 'subtier', name },
    ]);
  });
  it('returns empty filters and no time period for null input', () => {
    expect(buildFilters(null)).toEqual({
      filters: {},
      timePeriod: undefined,
      codes: {},
      contracts: {},
    });
  });

  it('returns empty filters and no time period for undefined input', () => {
    expect(buildFilters(undefined)).toEqual({
      filters: {},
      timePeriod: undefined,
      codes: {},
      contracts: {},
    });
  });

  it('returns empty filters when all fields are absent', () => {
    expect(buildFilters({})).toEqual({
      filters: {},
      timePeriod: undefined,
      codes: {},
      contracts: {},
    });
  });

  it('maps keywords array to filters.keywords', () => {
    const { filters } = buildFilters({ keywords: ['cloud', 'defense'] });
    expect(filters.keywords).toEqual(['cloud', 'defense']);
  });

  it('omits keywords when array is empty', () => {
    const { filters } = buildFilters({ keywords: [] });
    expect(filters.keywords).toBeUndefined();
  });

  it('maps award_type_codes to filters.award_type_codes', () => {
    const { filters } = buildFilters({ award_type_codes: ['A', 'B'] });
    expect(filters.award_type_codes).toEqual(['A', 'B']);
  });

  it('omits award_type_codes when array is empty', () => {
    const { filters } = buildFilters({ award_type_codes: [] });
    expect(filters.award_type_codes).toBeUndefined();
  });

  it('maps agency_name to both awarding tiers', () => {
    const { filters } = buildFilters({ agency_name: 'Department of Defense' });
    expect(filters.agencies).toEqual([
      { type: 'awarding', tier: 'toptier', name: 'Department of Defense' },
      { type: 'awarding', tier: 'subtier', name: 'Department of Defense' },
    ]);
  });

  it('omits agencies when agency_name is absent', () => {
    const { filters } = buildFilters({ keywords: ['cloud'] });
    expect(filters.agencies).toBeUndefined();
  });

  it('pairs both funding tiers and composes them with both awarding tiers', () => {
    const funding_agency_name = 'Department of the Navy';
    const funding = [
      { type: 'funding', tier: 'toptier', name: funding_agency_name },
      { type: 'funding', tier: 'subtier', name: funding_agency_name },
    ];
    expect(buildFilters({ funding_agency_name }).filters.agencies).toEqual(funding);
    const agency_name = 'General Services Administration';
    expect(buildFilters({ agency_name, funding_agency_name }).filters.agencies).toEqual([
      { type: 'awarding', tier: 'toptier', name: agency_name },
      { type: 'awarding', tier: 'subtier', name: agency_name },
      ...funding,
    ]);
  });

  it('maps recipient_id to filters.recipient_id', () => {
    const { filters } = buildFilters({ recipient_id: 'abc123-P' });
    expect(filters.recipient_id).toBe('abc123-P');
  });

  it('maps naics_codes array to naics_codes.require', () => {
    const { filters } = buildFilters({ naics_codes: ['541512', '541511'] });
    expect(filters.naics_codes).toEqual({ require: ['541512', '541511'] });
  });

  it('omits naics_codes when array is empty', () => {
    const { filters } = buildFilters({ naics_codes: [] });
    expect(filters.naics_codes).toBeUndefined();
  });

  it('maps time_period_start and time_period_end to time_period array', () => {
    const { filters, timePeriod } = buildFilters({
      time_period_start: '2023-01-01',
      time_period_end: '2023-12-31',
    });
    expect(filters.time_period).toEqual([{ start_date: '2023-01-01', end_date: '2023-12-31' }]);
    expect(timePeriod).toEqual({ start_date: '2023-01-01', end_date: '2023-12-31' });
  });

  it('zero-pads unpadded dates in the time_period it sends', () => {
    const { filters } = buildFilters({
      time_period_start: '2023-1-5',
      time_period_end: '2023-9-3',
    });
    expect(filters.time_period).toEqual([{ start_date: '2023-01-05', end_date: '2023-09-03' }]);
  });

  it('omits time_period when both dates are blank', () => {
    const { filters, timePeriod } = buildFilters({ time_period_start: '', time_period_end: '' });
    expect(filters.time_period).toBeUndefined();
    expect(timePeriod).toBeUndefined();
  });

  describe('half-open ranges (#62)', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-09-24T12:00:00Z'));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('closes a lone start at today (UTC) and reports the filled end', () => {
      const { filters, timePeriod } = buildFilters({ time_period_start: '2023-01-01' });
      expect(filters.time_period).toEqual([{ start_date: '2023-01-01', end_date: '2026-09-24' }]);
      expect(timePeriod?.filled).toBe('end_date');
    });

    it('opens a lone end at the 2007-10-01 floor and reports the filled start', () => {
      const { filters, timePeriod } = buildFilters({ time_period_end: '2023-12-31' });
      expect(filters.time_period).toEqual([{ start_date: '2007-10-01', end_date: '2023-12-31' }]);
      expect(timePeriod?.filled).toBe('start_date');
    });
  });

  it('combines multiple fields correctly', () => {
    const { filters } = buildFilters({
      keywords: ['AI'],
      award_type_codes: ['A'],
      agency_name: 'DoD',
      naics_codes: ['541512'],
      time_period_start: '2022-01-01',
      time_period_end: '2022-12-31',
    });
    expect(filters.keywords).toEqual(['AI']);
    expect(filters.award_type_codes).toEqual(['A']);
    expect(filters.agencies).toEqual([
      { type: 'awarding', tier: 'toptier', name: 'DoD' },
      { type: 'awarding', tier: 'subtier', name: 'DoD' },
    ]);
    expect(filters.naics_codes).toEqual({ require: ['541512'] });
    expect(filters.time_period).toEqual([{ start_date: '2022-01-01', end_date: '2022-12-31' }]);
  });

  it('handles single-element keyword array', () => {
    const { filters } = buildFilters({ keywords: ['cybersecurity'] });
    expect(filters.keywords).toEqual(['cybersecurity']);
  });

  it('does not include undefined recipient_id', () => {
    const { filters } = buildFilters({ keywords: ['test'] });
    expect('recipient_id' in filters).toBe(false);
  });

  describe('code filters (#77)', () => {
    it('sends assistance_listings as program_numbers, psc_codes as a list, and def_codes', () => {
      const { filters, codes } = buildFilters({
        assistance_listings: ['15.507', '11.67A'],
        psc_codes: ['Y1NE', 'R4'],
        def_codes: ['Z', 'AAB'],
      });
      expect(filters.program_numbers).toEqual(['15.507', '11.67A']);
      expect(filters.psc_codes).toEqual(['Y1NE', 'R4']);
      expect(filters.def_codes).toEqual(['Z', 'AAB']);
      expect(filters).not.toHaveProperty('assistance_listings');
      expect(codes).toEqual({
        assistance_listings: ['15.507', '11.67A'],
        psc_codes: ['Y1NE', 'R4'],
        def_codes: ['Z', 'AAB'],
      });
    });

    it('uppercases PSC and DEF codes, the only case upstream accepts', () => {
      const { filters, codes } = buildFilters({
        psc_codes: ['y1ne', 'r4'],
        def_codes: ['z', 'aab'],
      });
      expect(filters.psc_codes).toEqual(['Y1NE', 'R4']);
      expect(filters.def_codes).toEqual(['Z', 'AAB']);
      expect(codes).toEqual({ psc_codes: ['Y1NE', 'R4'], def_codes: ['Z', 'AAB'] });
    });

    it('treats an empty list as unset, since upstream 422s on one', () => {
      const { filters, codes } = buildFilters({
        assistance_listings: [],
        psc_codes: [],
        def_codes: [],
      });
      expect(filters).toEqual({});
      expect(codes).toEqual({});
    });
  });
});

describe('analyticsTypeMismatch (#77)', () => {
  const FIELD = 'filters.award_type_codes';

  it('never rejects when no award types are named — every type can match', () => {
    const codes = { assistance_listings: ['15.507'], psc_codes: ['Y1NE'] };
    expect(analyticsTypeMismatch(codes, undefined, FIELD)).toBeUndefined();
    expect(analyticsTypeMismatch(codes, [], FIELD)).toBeUndefined();
  });

  it.each([[['A', 'B', 'C', 'D']], [['IDV_A', 'IDV_E']], [['A', 'IDV_B']]])(
    'rejects listings when every code in %j is a contract or IDV code',
    (types) => {
      expect(analyticsTypeMismatch({ assistance_listings: ['15.507'] }, types, FIELD)).toEqual({
        filter: 'assistance_listings',
        message: `assistance_listings match only assistance awards, but ${FIELD} [${types.join(', ')}] holds only contract and IDV codes, which carry no listings.`,
      });
    },
  );

  it.each([
    [['02', '03', '04', '05']],
    [['06', '10', 'F006']],
    [['07', '08', '09', '11', '-1', 'F010']],
  ])('rejects psc_codes when every code in %j is an assistance code', (types) => {
    expect(analyticsTypeMismatch({ psc_codes: ['Y1NE'] }, types, FIELD)).toEqual({
      filter: 'psc_codes',
      message: `psc_codes match only contracts and IDVs, but ${FIELD} [${types.join(', ')}] holds only assistance codes, which carry no PSC.`,
    });
  });

  it('runs both filters when the award types span both kinds', () => {
    const codes = { assistance_listings: ['15.507'], psc_codes: ['Y1NE'] };
    expect(analyticsTypeMismatch(codes, ['A', '02'], FIELD)).toBeUndefined();
  });

  it('leaves an unrecognized award type code for upstream to judge', () => {
    expect(
      analyticsTypeMismatch({ assistance_listings: ['15.507'] }, ['A', 'ZZ'], FIELD),
    ).toBeUndefined();
    expect(analyticsTypeMismatch({ psc_codes: ['Y1NE'] }, ['02', 'ZZ'], FIELD)).toBeUndefined();
  });

  it('never rejects def_codes, which every award type can carry', () => {
    expect(analyticsTypeMismatch({ def_codes: ['Z'] }, ['A'], FIELD)).toBeUndefined();
    expect(analyticsTypeMismatch({ def_codes: ['Z'] }, ['02'], FIELD)).toBeUndefined();
  });
});

describe('contract filters (#119)', () => {
  const KEYS = [
    'extent_competed_type_codes',
    'set_aside_type_codes',
    'contract_pricing_type_codes',
  ] as const;

  it('declares the three keys award search sends under the same names', () => {
    expect(Object.keys(CONTRACT_FILTER_FIELDS)).toEqual(KEYS);
  });

  it.each(['F', 'C', 'cdo', 'Ndo', 'SBA', '8AN', 'EDWOSBSS', '1', 'j'])(
    'accepts %j on every key: 1–8 ASCII letters or digits, either case',
    (value) => {
      for (const key of KEYS) {
        expect({ key, ok: CONTRACT_FILTER_FIELDS[key].safeParse([value]).success }).toEqual({
          key,
          ok: true,
        });
      }
    },
  );

  it.each(['', 'E Civ', ' F', 'F\n', 'EDWOSBSS1', 'HS-2', '８A', 'é'])(
    'rejects %j on every key, naming the expected grammar',
    (value) => {
      for (const key of KEYS) {
        const parsed = CONTRACT_FILTER_FIELDS[key].safeParse([value]);
        expect({ key, ok: parsed.success }).toEqual({ key, ok: false });
        expect(parsed.error?.issues[0]?.message).toBe(
          'Expected an FPDS code of 1–8 letters or digits',
        );
      }
    },
  );

  it('accepts an absent or empty list at the schema, as unset', () => {
    for (const key of KEYS) {
      expect(CONTRACT_FILTER_FIELDS[key].safeParse(undefined).success).toBe(true);
      expect(CONTRACT_FILTER_FIELDS[key].safeParse([]).success).toBe(true);
    }
  });

  it('uppercases each list, the only case upstream matches, and drops an empty or absent one', () => {
    expect(
      normalizeContractFilters({
        extent_competed_type_codes: ['c', 'Ndo'],
        set_aside_type_codes: [],
        contract_pricing_type_codes: undefined,
      }),
    ).toEqual({ extent_competed_type_codes: ['C', 'NDO'] });
    expect(
      normalizeContractFilters({
        extent_competed_type_codes: ['F'],
        set_aside_type_codes: ['sba', '8an'],
        contract_pricing_type_codes: ['j', '1'],
      }),
    ).toEqual({
      extent_competed_type_codes: ['F'],
      set_aside_type_codes: ['SBA', '8AN'],
      contract_pricing_type_codes: ['J', '1'],
    });
    expect(normalizeContractFilters({})).toEqual({});
  });

  it('echoes and describes each list sent, comma-joined, and nothing when unset', () => {
    const codes = {
      extent_competed_type_codes: ['C', 'G'],
      set_aside_type_codes: ['SBA'],
      contract_pricing_type_codes: ['J', 'Y'],
    };
    expect(contractFilterEcho(codes)).toEqual({
      applied_extent_competed_type_codes: 'C, G',
      applied_set_aside_type_codes: 'SBA',
      applied_contract_pricing_type_codes: 'J, Y',
    });
    expect(describeContractFilters(codes)).toEqual([
      'extent_competed_type_codes=C,G',
      'set_aside_type_codes=SBA',
      'contract_pricing_type_codes=J,Y',
    ]);
    expect(contractFilterEcho({ set_aside_type_codes: ['NONE'] })).toEqual({
      applied_set_aside_type_codes: 'NONE',
    });
    expect(describeContractFilters({ set_aside_type_codes: ['NONE'] })).toEqual([
      'set_aside_type_codes=NONE',
    ]);
    expect(contractFilterEcho({})).toEqual({});
    expect(describeContractFilters({})).toEqual([]);
  });
});

/**
 * One shape per failure branch of `resolveLocation`, with the field each
 * message must name: the offending field, quoted value included when it has one.
 */
const LOCATION_FAILURES = [
  ['a county under a non-USA country', { country: 'CAN', county: '049' }, 'county "049"'],
  ['a FIPS-number state under a non-USA country', { country: 'CAN', state: '35' }, 'state "35"'],
  ['an unknown US state', { state: 'ZZ' }, 'state "ZZ"'],
  ['a state contradicting a territory code', { country: 'PRI', state: 'NM' }, 'state "NM"'],
  ['a 5-digit county with an unknown state prefix', { county: '99049' }, 'county "99049"'],
  [
    'a 5-digit county with an armed-forces state',
    { state: 'AE', county: '35049' },
    'county "35049"',
  ],
  ['a 5-digit county contradicting state', { state: 'NM', county: '06037' }, 'county "06037"'],
  ['a 3-digit county without state', { county: '049' }, 'county "049"'],
  ['a 3-digit county with an armed-forces state', { state: 'AE', county: '049' }, 'county "049"'],
] as const;

describe('resolveLocation field path (#109)', () => {
  it('names location_filter when no field is given, as award search calls it', () => {
    expect(resolveLocation({ county: '049' })).toEqual({
      ok: false,
      message:
        'location_filter.county "049" needs location_filter.state: a 3-digit county code is unique only within its state. Add state, or send the 5-digit state + county code.',
    });
  });

  it.each(LOCATION_FAILURES)(
    'names the given field for %s, never location_filter',
    (_label, location, named) => {
      const result = resolveLocation(location, 'filters.recipient_location');

      expect(result.ok).toBe(false);
      const { message } = result as { message: string };
      expect(message).toContain(`filters.recipient_location.${named}`);
      expect(message).not.toContain('location_filter');
    },
  );
});

interface LocationNode {
  additionalProperties?: boolean;
  description?: string;
  properties: Record<string, { description?: string }>;
}

/** An object of location fields as `tools/list` advertises it. */
const advertised = (fields: z.ZodRawShape) =>
  z.toJSONSchema(z.object(fields), { io: 'input' }) as {
    properties: Record<string, LocationNode>;
    required?: string[];
  };

/** A schema node with every description removed: the part validation reads. */
const stripDescriptions = (node: unknown): unknown =>
  JSON.parse(JSON.stringify(node, (key, value) => (key === 'description' ? undefined : value)));

const CODE_FIELDS = ['country', 'state', 'county', 'district'] as const;

describe('location filters (#109)', () => {
  /** Award search's top-level location_filter, the full statement of the location fields. */
  const locationFilter = advertised({ location_filter: LocationFilterSchema }).properties
    .location_filter!;

  it('declares both keys as strict location objects, the location fields stated in full once (#131)', () => {
    const { properties, required } = advertised(LOCATION_FILTER_FIELDS);
    const { place_of_performance_location: pop, recipient_location: recipient } = properties;

    expect(required ?? []).toEqual([]);
    for (const field of [pop, recipient]) {
      expect(Object.keys(field?.properties ?? {})).toEqual([...CODE_FIELDS, 'city']);
      expect(field?.additionalProperties).toBe(false);
    }
    expect(pop?.description).toContain('usaspending_autocomplete_filters type=location');
    expect(pop?.description).toContain('applied_location');
    expect(pop?.properties).toEqual(locationFilter.properties);
    expect(recipient?.description).toMatch(/^Same as filters\.place_of_performance_location, /);
    expect(recipient?.description).toContain('applied_recipient_location');
    expect(stripDescriptions(recipient)).toEqual(stripDescriptions(pop));
    for (const key of CODE_FIELDS) {
      expect(recipient?.properties[key]?.description).toBe(
        `Same as filters.place_of_performance_location.${key}.`,
      );
    }
  });

  it("points award search's nested copy at its top-level location_filter (#131)", () => {
    const { place_of_performance_location: pop, recipient_location: recipient } = advertised(
      NESTED_LOCATION_FILTER_FIELDS,
    ).properties;

    expect(pop?.description).toBe('Same as the top-level location_filter.');
    expect(recipient?.description).toMatch(/^Same as the top-level location_filter, /);
    expect(recipient?.description).toContain('applied_recipient_location');
    for (const field of [pop, recipient]) {
      expect(stripDescriptions(field)).toEqual(stripDescriptions(locationFilter));
      for (const key of CODE_FIELDS) {
        expect(field?.properties[key]?.description).toBe(`Same as location_filter.${key}.`);
      }
    }
  });

  it('resolves no key to no location', () => {
    expect(resolveLocationFilters({})).toEqual({ ok: true, locations: {} });
  });

  it('normalizes each key as award search normalizes location_filter', () => {
    expect(
      resolveLocationFilters({
        place_of_performance_location: { county: '35049' },
        recipient_location: { country: 'PRI' },
      }),
    ).toEqual({
      ok: true,
      locations: {
        place_of_performance_location: { country: 'USA', state: 'NM', county: '049' },
        recipient_location: { country: 'USA', state: 'PR' },
      },
    });
    expect(resolveLocationFilters({ recipient_location: { state: '53' } })).toEqual({
      ok: true,
      locations: { recipient_location: { country: 'USA', state: 'WA' } },
    });
  });

  it('treats an all-blank object as no filter on either key', () => {
    const blank = { country: '', state: ' ', county: '', city: '' };
    expect(
      resolveLocationFilters({
        place_of_performance_location: blank,
        recipient_location: blank,
      }),
    ).toEqual({ ok: true, locations: {} });
  });

  it.each([
    ['place_of_performance_location', 'recipient_location'],
    ['recipient_location', 'place_of_performance_location'],
  ] as const)('names filters.%s when that key fails, beside a valid %s', (bad, good) => {
    const result = resolveLocationFilters({
      [good]: { state: 'WA' },
      [bad]: { state: 'NM', county: '06037' },
    });

    expect(result).toEqual({
      ok: false,
      message: expect.stringContaining(`filters.${bad}.county "06037"`),
    });
    expect((result as { message: string }).message).not.toContain('location_filter');
    expect((result as { message: string }).message).not.toContain(good);
  });

  it('writes each location as a one-element upstream list, and nothing when unset', () => {
    const filters: Record<string, unknown> = { keywords: ['bridge'] };
    applyLocationFilters(filters, {});
    expect(filters).toEqual({ keywords: ['bridge'] });

    applyLocationFilters(filters, {
      place_of_performance_location: { country: 'USA', state: 'NM' },
      recipient_location: { country: 'USA', state: 'WA', county: '033' },
    });
    expect(filters).toEqual({
      keywords: ['bridge'],
      place_of_performance_locations: [{ country: 'USA', state: 'NM' }],
      recipient_locations: [{ country: 'USA', state: 'WA', county: '033' }],
    });
  });

  it('echoes and describes each location sent, and nothing when unset', () => {
    const locations = {
      place_of_performance_location: { country: 'USA', state: 'NM', county: '049' },
      recipient_location: { country: 'CAN', state: 'ON', city: 'Ottawa' },
    };
    expect(locationFilterEcho(locations)).toEqual({
      applied_location: 'country=USA, state=NM, county=049',
      applied_recipient_location: 'country=CAN, state=ON, city=Ottawa',
    });
    expect(describeLocationFilters(locations)).toEqual([
      'place_of_performance_location="country=USA, state=NM, county=049"',
      'recipient_location="country=CAN, state=ON, city=Ottawa"',
    ]);
    expect(locationFilterEcho({})).toEqual({});
    expect(describeLocationFilters({})).toEqual([]);
  });
});

describe('blank effective filter normalization (#147)', () => {
  it('drops blank and whitespace-only keywords while preserving significant whitespace on nonblank terms', () => {
    expect(normalizeEffectiveFilters({ keywords: [''] })).toEqual({});
    expect(normalizeEffectiveFilters({ keywords: ['   ', '\t\n'] })).toEqual({});
    expect(normalizeEffectiveFilters({ keywords: ['', '   ', 'bridge'] })).toEqual({
      keywords: ['bridge'],
    });
    // Nonblank keywords are not trimmed, so 3-char "ab " still passes while "ab" fails.
    expect(normalizeEffectiveFilters({ keywords: ['ab '] })).toEqual({ keywords: ['ab '] });
    expect(normalizeEffectiveFilters({ keywords: ['   ', 'ab '] })).toEqual({
      keywords: ['ab '],
    });
    expect(normalizeEffectiveFilters({ keywords: ['   ', 'ab'] })).toEqual({
      reason: 'invalid_keyword',
      message: expect.stringMatching(/whitespace-only.*ignored/i),
    });
  });

  it('drops blank and whitespace-only naics_codes entries before normalization', () => {
    expect(normalizeEffectiveFilters({ naics_codes: [''] })).toEqual({});
    expect(normalizeEffectiveFilters({ naics_codes: ['   ', '\t'] })).toEqual({});
    expect(normalizeEffectiveFilters({ naics_codes: ['', '   ', '541512'] })).toEqual({
      naics_codes: ['541512'],
    });
    expect(normalizeEffectiveFilters({ naics_codes: ['', '054'] })).toEqual({
      naics_codes: ['54'],
    });
    expect(normalizeEffectiveFilters({ naics_codes: ['', 'abc'] })).toMatchObject({
      reason: 'invalid_naics_code',
    });
  });

  it('treats whitespace-only recipient_id as unset and trims padded valid IDs', () => {
    expect(normalizeEffectiveFilters({ recipient_id: '   ' })).toEqual({});
    expect(normalizeEffectiveFilters({ recipient_id: '\t\n' })).toEqual({});
    expect(
      normalizeEffectiveFilters({
        recipient_id: '  ABCDEF12-1234-0000-0000-ABCDEF123456-p  ',
      }),
    ).toEqual({ recipient_id: 'abcdef12-1234-0000-0000-abcdef123456-P' });
    expect(normalizeEffectiveFilters({ recipient_id: '  not-a-hash  ' })).toMatchObject({
      reason: 'invalid_recipient_id',
    });
  });
});

describe('award_type_codes normalization in buildFilters and analyticsTypeMismatch (#149)', () => {
  it('normalizeAwardTypeCodes trims, uppercases, drops blanks, and returns undefined when empty', () => {
    expect(normalizeAwardTypeCodes(undefined)).toBeUndefined();
    expect(normalizeAwardTypeCodes([])).toBeUndefined();
    expect(normalizeAwardTypeCodes(['', '   ', '\t\n'])).toBeUndefined();
    expect(normalizeAwardTypeCodes(['a', ' b ', '', 'idv_a', 'f003', '   '])).toEqual([
      'A',
      'B',
      'IDV_A',
      'F003',
    ]);
    expect(normalizeAwardTypeCodes(['-1', '02', 'zz'])).toEqual(['-1', '02', 'ZZ']);
  });

  it('trims, uppercases, and drops blank award_type_codes in buildFilters', () => {
    expect(buildFilters({ award_type_codes: ['a', ' b ', '', 'idv_a', '   '] }).filters).toEqual({
      award_type_codes: ['A', 'B', 'IDV_A'],
    });
    expect(buildFilters({ award_type_codes: ['', '   '] }).filters).toEqual({});
    expect(buildFilters({ award_type_codes: ['zz', '-1'] }).filters).toEqual({
      award_type_codes: ['ZZ', '-1'],
    });
  });

  it('normalizes lowercase and padded award_type_codes inside analyticsTypeMismatch', () => {
    expect(
      analyticsTypeMismatch(
        { assistance_listings: ['15.507'] },
        ['a', ' idv_a ', ''],
        'filters.award_type_codes',
      ),
    ).toEqual({
      filter: 'assistance_listings',
      message:
        'assistance_listings match only assistance awards, but filters.award_type_codes [A, IDV_A] holds only contract and IDV codes, which carry no listings.',
    });
    expect(
      analyticsTypeMismatch({ psc_codes: ['Y1NE'] }, ['02', ' f001 '], 'filters.award_type_codes'),
    ).toEqual({
      filter: 'psc_codes',
      message:
        'psc_codes match only contracts and IDVs, but filters.award_type_codes [02, F001] holds only assistance codes, which carry no PSC.',
    });
    expect(
      analyticsTypeMismatch({ psc_codes: ['Y1NE'] }, ['', '   '], 'filters.award_type_codes'),
    ).toBeUndefined();
  });

  it.each([
    ['contracts', ['A', 'B', 'C', 'D']],
    ['contract', ['A', 'B', 'C', 'D']],
    ['Contracts', ['A', 'B', 'C', 'D']],
    ['idvs', ['IDV_A', 'IDV_B', 'IDV_B_A', 'IDV_B_B', 'IDV_B_C', 'IDV_C', 'IDV_D', 'IDV_E']],
    ['idv', ['IDV_A', 'IDV_B', 'IDV_B_A', 'IDV_B_B', 'IDV_B_C', 'IDV_C', 'IDV_D', 'IDV_E']],
    ['IDVs', ['IDV_A', 'IDV_B', 'IDV_B_A', 'IDV_B_B', 'IDV_B_C', 'IDV_C', 'IDV_D', 'IDV_E']],
    ['grants', ['02', '03', '04', '05', 'F001', 'F002']],
    ['grant', ['02', '03', '04', '05', 'F001', 'F002']],
    ['GRANTS', ['02', '03', '04', '05', 'F001', 'F002']],
    ['direct_payments', ['06', '10', 'F006', 'F007']],
    ['direct_payment', ['06', '10', 'F006', 'F007']],
    ['direct-payments', ['06', '10', 'F006', 'F007']],
    ['direct-payment', ['06', '10', 'F006', 'F007']],
    ['direct payments', ['06', '10', 'F006', 'F007']],
    ['Direct Payment', ['06', '10', 'F006', 'F007']],
    ['loans', ['07', '08', 'F003', 'F004']],
    ['loan', ['07', '08', 'F003', 'F004']],
    ['LOANS', ['07', '08', 'F003', 'F004']],
    ['other', ['09', '11', '-1', 'F005', 'F008', 'F009', 'F010']],
    ['other_assistance', ['09', '11', '-1', 'F005', 'F008', 'F009', 'F010']],
    ['other assistance', ['09', '11', '-1', 'F005', 'F008', 'F009', 'F010']],
    ['other-assistance', ['09', '11', '-1', 'F005', 'F008', 'F009', 'F010']],
    ['other_financial_assistance', ['09', '11', '-1', 'F005', 'F008', 'F009', 'F010']],
    ['other financial assistance', ['09', '11', '-1', 'F005', 'F008', 'F009', 'F010']],
    ['Other-Financial Assistance', ['09', '11', '-1', 'F005', 'F008', 'F009', 'F010']],
  ])('expands group name %j in normalizeAwardTypeCodes (#156)', (input, expected) => {
    expect(normalizeAwardTypeCodes([input])).toEqual(expected);
    expect(normalizeAwardTypeCodes([`  ${input}  `])).toEqual(expected);
  });

  it('deduplicates codes and mixed group names in first-seen order and ignores prototype keys (#156)', () => {
    expect(normalizeAwardTypeCodes(['grants', '02'])).toEqual([
      '02',
      '03',
      '04',
      '05',
      'F001',
      'F002',
    ]);
    expect(normalizeAwardTypeCodes(['05', 'grants', '02'])).toEqual([
      '05',
      '02',
      '03',
      '04',
      'F001',
      'F002',
    ]);
    expect(normalizeAwardTypeCodes(['a', 'A', ' a ', 'contracts', 'b'])).toEqual([
      'A',
      'B',
      'C',
      'D',
    ]);
    expect(normalizeAwardTypeCodes(['loans', 'contract'])).toEqual([
      '07',
      '08',
      'F003',
      'F004',
      'A',
      'B',
      'C',
      'D',
    ]);
    expect(
      normalizeAwardTypeCodes(['constructor', '__proto__', 'toString', 'constructor']),
    ).toEqual(['CONSTRUCTOR', '__PROTO__', 'TOSTRING']);
  });

  it('applies analyticsTypeMismatch after group-name expansion (#156)', () => {
    expect(
      analyticsTypeMismatch(
        { assistance_listings: ['15.507'] },
        ['contracts'],
        'filters.award_type_codes',
      ),
    ).toMatchObject({
      filter: 'assistance_listings',
      message: expect.stringContaining('[A, B, C, D]'),
    });
    expect(
      analyticsTypeMismatch({ psc_codes: ['Y1NE'] }, ['grants'], 'filters.award_type_codes'),
    ).toMatchObject({
      filter: 'psc_codes',
      message: expect.stringContaining('[02, 03, 04, 05, F001, F002]'),
    });
    expect(
      analyticsTypeMismatch({}, ['loans'], 'filters.award_type_codes', {
        set_aside_type_codes: ['SBA'],
      }),
    ).toMatchObject({
      filter: 'contract_filters',
      message: expect.stringContaining('[07, 08, F003, F004]'),
    });
    expect(
      analyticsTypeMismatch({}, ['contracts', 'grants'], 'filters.award_type_codes', {
        set_aside_type_codes: ['SBA'],
      }),
    ).toBeUndefined();
  });

  it('tables shared awardTypeCodesField and defaultAwardTypeCodesField preprocessing (#156)', () => {
    const optionalField = awardTypeCodesField('Optional award types');
    const defaultField = defaultAwardTypeCodesField('Defaulting award types');

    // Blank strings map to undefined (optional → undefined; defaulting → contracts).
    for (const blank of ['', '   ', '\t\n']) {
      expect(optionalField.parse(blank)).toBeUndefined();
      expect(defaultField.parse(blank)).toEqual(['A', 'B', 'C', 'D']);
    }

    // Comma-separated strings and lone tokens split on ','.
    expect(optionalField.parse('02,03,04,05')).toEqual(['02', '03', '04', '05']);
    expect(defaultField.parse('grants')).toEqual(['grants']);
    expect(optionalField.parse(' 02 , , 03 , ')).toEqual([' 02 ', ' ', ' 03 ', ' ']);

    // Strings whose trimmed form opens '[' or '{' pass through untouched (fail raw schema; JSON repair runs in contract).
    for (const jsonLike of ['["02","03"]', ' [ "02", "03" ] ', '[02,03]', '{"a":1}', ' {"a":1}']) {
      expect(optionalField.safeParse(jsonLike).success, jsonLike).toBe(false);
      expect(defaultField.safeParse(jsonLike).success, jsonLike).toBe(false);
    }

    // Empty arrays: allowed on optional, rejected on defaulting (min(1)).
    expect(optionalField.parse([])).toEqual([]);
    expect(defaultField.safeParse([]).success).toBe(false);

    // Wrong non-string types fail both schemas.
    for (const bad of [123, {}, true, null]) {
      expect(optionalField.safeParse(bad).success, String(bad)).toBe(false);
      expect(defaultField.safeParse(bad).success, String(bad)).toBe(false);
    }
  });
});

describe('contract filters in buildFilters and analyticsTypeMismatch (#150)', () => {
  it('applyContractFilters writes active keys and omits empty ones', () => {
    const filters: Record<string, unknown> = { keywords: ['cloud'] };
    applyContractFilters(filters, {});
    expect(filters).toEqual({ keywords: ['cloud'] });
    applyContractFilters(filters, {
      extent_competed_type_codes: ['C'],
      set_aside_type_codes: ['SBA'],
    });
    expect(filters).toEqual({
      keywords: ['cloud'],
      extent_competed_type_codes: ['C'],
      set_aside_type_codes: ['SBA'],
    });
  });

  it('normalizes and writes contract filters in buildFilters, dropping empty lists', () => {
    const built = buildFilters({
      extent_competed_type_codes: ['c', 'ndo'],
      set_aside_type_codes: ['sba'],
      contract_pricing_type_codes: ['u', 'r', 'v'],
    });
    expect(built.filters).toEqual({
      extent_competed_type_codes: ['C', 'NDO'],
      set_aside_type_codes: ['SBA'],
      contract_pricing_type_codes: ['U', 'R', 'V'],
    });
    expect(built.contracts).toEqual({
      extent_competed_type_codes: ['C', 'NDO'],
      set_aside_type_codes: ['SBA'],
      contract_pricing_type_codes: ['U', 'R', 'V'],
    });

    const empty = buildFilters({
      extent_competed_type_codes: [],
      set_aside_type_codes: [],
      contract_pricing_type_codes: [],
    });
    expect(empty.filters).toEqual({});
    expect(empty.contracts).toEqual({});
  });

  it('rejects contract filters on assistance-only award types, keeping psc_codes precedence', () => {
    expect(
      analyticsTypeMismatch({}, ['02', '03', 'f001'], 'filters.award_type_codes', {
        extent_competed_type_codes: ['C'],
        contract_pricing_type_codes: ['J'],
      }),
    ).toEqual({
      filter: 'contract_filters',
      message:
        'extent_competed_type_codes, contract_pricing_type_codes match only contracts and IDVs, but filters.award_type_codes [02, 03, F001] holds only assistance codes, which carry no competition, set-aside, or pricing codes.',
    });

    // psc_codes takes precedence over contract_filters when both apply.
    expect(
      analyticsTypeMismatch({ psc_codes: ['Y1NE'] }, ['02', '03'], 'filters.award_type_codes', {
        extent_competed_type_codes: ['C'],
      }),
    ).toMatchObject({ filter: 'psc_codes' });

    // Mixed, omitted, procurement-only, unknown-mixed, and empty contract filters all proceed.
    expect(
      analyticsTypeMismatch({}, ['A', '02'], 'filters.award_type_codes', {
        extent_competed_type_codes: ['C'],
      }),
    ).toBeUndefined();
    expect(
      analyticsTypeMismatch({}, undefined, 'filters.award_type_codes', {
        extent_competed_type_codes: ['C'],
      }),
    ).toBeUndefined();
    expect(
      analyticsTypeMismatch({}, ['A', 'IDV_A'], 'filters.award_type_codes', {
        set_aside_type_codes: ['SBA'],
      }),
    ).toBeUndefined();
    expect(
      analyticsTypeMismatch({}, ['02', 'ZZ'], 'filters.award_type_codes', {
        extent_competed_type_codes: ['C'],
      }),
    ).toBeUndefined();
    expect(analyticsTypeMismatch({}, ['02', '03'], 'filters.award_type_codes', {})).toBeUndefined();
    expect(
      analyticsTypeMismatch({}, ['02', '03'], 'filters.award_type_codes', {
        extent_competed_type_codes: [],
      }),
    ).toBeUndefined();
  });
});

describe('award-scope-filters (#145, #147)', () => {
  it('preserves nonblank recipient_name untrimmed and validates federal_accounts and recipient_types', () => {
    expect(
      resolveAwardScope({
        federal_accounts: ['014-1125'],
        recipient_types: ['nonprofit'],
        recipient_name: ' Palantir ',
      }),
    ).toEqual({
      scope: {
        federal_accounts: ['014-1125'],
        recipient_types: ['nonprofit'],
        recipient_name: ' Palantir ',
      },
    });
    expect(resolveAwardScope({ federal_accounts: ['bad'] })).toMatchObject({
      reason: 'invalid_federal_account',
    });
    expect(resolveAwardScope({ recipient_types: ['not_a_type'] })).toMatchObject({
      reason: 'invalid_recipient_type',
    });
  });

  it('treats blank and whitespace-only recipient_name as unset with no echo or empty notice (#147)', () => {
    for (const blank of ['', '   ', '\t\n']) {
      const resolved = resolveAwardScope({ recipient_name: blank });
      expect(resolved).toEqual({ scope: {} });
      if ('scope' in resolved) {
        expect(awardScopeEcho(resolved.scope)).toEqual({});
        expect(describeAwardScope(resolved.scope)).toEqual([]);
      }
    }
    expect(ANALYTICS_RECIPIENT_NAME_FIELD.description).toMatch(/blank/i);
  });

  it('discloses subaward prime-recipient matching on recipient_types and via subawardRecipientTypesNotice (#145)', () => {
    const desc = AWARD_SCOPE_FILTER_FIELDS.recipient_types.description ?? '';
    expect(desc).toMatch(/subawards: true/i);
    expect(desc).toMatch(/prime recipient/i);
    expect(desc).toMatch(/sub-awardee/i);

    const notice = subawardRecipientTypesNotice(true, ['nonprofit']);
    expect(notice).toBeDefined();
    expect(notice).toMatch(/prime recipient/i);
    expect(notice).toMatch(/sub-awardee/i);
    expect(subawardRecipientTypesNotice(false, ['nonprofit'])).toBeUndefined();
    expect(subawardRecipientTypesNotice(true, [])).toBeUndefined();
    expect(subawardRecipientTypesNotice(true, undefined)).toBeUndefined();
    expect(subawardRecipientTypesNotice(false, undefined)).toBeUndefined();
  });
});
