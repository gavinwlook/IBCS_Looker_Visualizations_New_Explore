import {afterEach, beforeEach, describe, expect, it} from 'vitest';

import type {LookerQueryResponse, LookerRow} from '../ibcs-core/looker_types';
import {ibcsLinePlugin} from './plugin';

describe('ibcs_line visualization', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement('div');
    container.style.width = '760px';
    container.style.height = '420px';
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  it('renders continuous trend paths, explicit markers, variance shading, and AC/FC split', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [{name: 'fin.month', label: 'Month'}],
        measure_like: [{name: 'fin.revenue', label: 'Net Revenue'}],
      },
      pivots: [
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'rFC', data: {'fin.version': 'rFC'}},
        {key: 'PL', data: {'fin.version': 'PL'}},
      ],
    };
    const months = [
      ['Apr', 180, 180, 175],
      ['May', 185, 185, 182],
      ['Jun', 178, 178, 184],
      ['Jul', 192, 192, 186],
      ['Aug', 196, 196, 190],
      ['Sep', 201, 201, 194],
      ['Oct', 210, 210, 198],
      ['Nov', null, 204, 200],
      ['Dec', null, 198, 202],
      ['Jan', null, 208, 205],
    ] as const;
    const data: LookerRow[] = months.map(([m, ac, fc, pl]) => ({
      'fin.month': {value: m},
      'fin.revenue': {'AC': {value: ac}, 'rFC': {value: fc}, 'PL': {value: pl}},
    }));
    let doneCalled = false;

    ibcsLinePlugin.create(container, {});
    ibcsLinePlugin.updateAsync(
      data,
      container,
      {'comparison_scenario': 'PL', 'show_variance_shading': true},
      queryResponse,
      {print: true},
      () => {
        doneCalled = true;
      },
    );

    const svg = container.querySelector('svg[role="img"]');
    expect(doneCalled).toBe(true);
    expect(svg).not.toBeNull();
    // Explicit markers on every point: 10 AC/FC circles + 10 PL square markers.
    expect(svg!.querySelectorAll('circle').length).toBe(10);
    expect(svg!.querySelectorAll('path').length).toBeGreaterThanOrEqual(3);
    expect(svg!.querySelectorAll('polygon').length).toBeGreaterThan(0);
    expect(svg!.textContent).toContain('rFC');
  });

  it('supports shared-scale small multiples for 2-dimension trends', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [
          {name: 'fin.month', label: 'Month'},
          {name: 'fin.region', label: 'Region'},
        ],
        measure_like: [{name: 'fin.revenue', label: 'Net Revenue'}],
      },
      pivots: [
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'PY', data: {'fin.version': 'PY'}},
      ],
    };
    const data: LookerRow[] = [
      {'fin.month': {value: 'Apr'}, 'fin.region': {value: 'Europe'}, 'fin.revenue': {'AC': {value: 100}, 'PY': {value: 95}}},
      {'fin.month': {value: 'May'}, 'fin.region': {value: 'Europe'}, 'fin.revenue': {'AC': {value: 112}, 'PY': {value: 100}}},
      {'fin.month': {value: 'Apr'}, 'fin.region': {value: 'Americas'}, 'fin.revenue': {'AC': {value: 50}, 'PY': {value: 45}}},
      {'fin.month': {value: 'May'}, 'fin.region': {value: 'Americas'}, 'fin.revenue': {'AC': {value: 62}, 'PY': {value: 48}}},
    ];

    ibcsLinePlugin.create(container, {});
    ibcsLinePlugin.updateAsync(
      data,
      container,
      {'comparison_scenario': 'PY', 'enable_small_multiples': true},
      queryResponse,
      {print: true},
      () => {},
    );

    expect(container.querySelectorAll('svg[role="img"]').length).toBe(2);
    expect(container.textContent).toContain('Europe');
    expect(container.textContent).toContain('Americas');
  });

  it('breaks the line at a missing period instead of interpolating across it', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [{name: 'fin.month', label: 'Month'}],
        measure_like: [{name: 'fin.revenue', label: 'Net Revenue'}],
      },
      pivots: [
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'PY', data: {'fin.version': 'PY'}},
      ],
    };
    const months = [
      ['Apr', 100, 95],
      ['May', 104, 97],
      ['Jun', null, null],
      ['Jul', 110, 101],
      ['Aug', 113, 103],
    ] as const;
    const data: LookerRow[] = months.map(([m, ac, py]) => ({
      'fin.month': {value: m},
      'fin.revenue': {'AC': {value: ac}, 'PY': {value: py}},
    }));

    ibcsLinePlugin.create(container, {});
    ibcsLinePlugin.updateAsync(
      data,
      container,
      {'comparison_scenario': 'PY'},
      queryResponse,
      {print: true},
      () => {},
    );

    const svg = container.querySelector('svg[role="img"]');
    expect(svg).not.toBeNull();
    // Apr-May and Jul-Aug are drawn as separate segments on both lines.
    expect(svg!.querySelectorAll('path[stroke-width="2.5"]').length).toBe(2);
    expect(svg!.querySelectorAll('path[stroke-width="1.8"]').length).toBe(2);
    // Four periods have data: four AC markers plus four PY markers.
    expect(svg!.querySelectorAll('circle').length).toBe(8);
  });

  it('draws a recognized Prior Year series with PY notation when unconfigured', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [{name: 'fin.month', label: 'Month'}],
        measure_like: [{name: 'fin.revenue', label: 'Net Revenue'}],
      },
      pivots: [
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'PY', data: {'fin.version': 'PY'}},
      ],
    };
    const data: LookerRow[] = [
      {'fin.month': {value: 'Apr'}, 'fin.revenue': {'AC': {value: 100}, 'PY': {value: 95}}},
      {'fin.month': {value: 'May'}, 'fin.revenue': {'AC': {value: 104}, 'PY': {value: 97}}},
    ];

    ibcsLinePlugin.create(container, {});
    // Empty config: Looker has not injected the option defaults yet.
    ibcsLinePlugin.updateAsync(data, container, {}, queryResponse, {print: true}, () => {});

    const svg = container.querySelector('svg[role="img"]');
    expect(svg).not.toBeNull();
    // PY is a solid grey line with round markers, never dashed Plan squares.
    expect(svg!.querySelectorAll('path[stroke-dasharray="4,3"]').length).toBe(0);
    expect(svg!.querySelectorAll('rect[stroke-width="1.4"]').length).toBe(0);
    expect(svg!.querySelectorAll('circle').length).toBe(4);
  });

  it('summarizes small multiples without comparing the first and last panel', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [
          {name: 'fin.month', label: 'Month'},
          {name: 'fin.region', label: 'Region'},
        ],
        measure_like: [{name: 'fin.revenue', label: 'Net Revenue'}],
      },
      pivots: [
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'PY', data: {'fin.version': 'PY'}},
      ],
    };
    const data: LookerRow[] = [
      {
        'fin.month': {value: 'Apr'},
        'fin.region': {value: 'North'},
        'fin.revenue': {'AC': {value: 100}, 'PY': {value: 90}},
      },
      {
        'fin.month': {value: 'May'},
        'fin.region': {value: 'North'},
        'fin.revenue': {'AC': {value: 110}, 'PY': {value: 95}},
      },
      {
        'fin.month': {value: 'Apr'},
        'fin.region': {value: 'South'},
        'fin.revenue': {'AC': {value: 40}, 'PY': {value: 50}},
      },
      {
        'fin.month': {value: 'May'},
        'fin.region': {value: 'South'},
        'fin.revenue': {'AC': {value: 45}, 'PY': {value: 44}},
      },
    ];

    ibcsLinePlugin.create(container, {});
    ibcsLinePlugin.updateAsync(
      data,
      container,
      {'comparison_scenario': 'PY', 'enable_small_multiples': true},
      queryResponse,
      {print: true},
      () => {},
    );

    const text = container.textContent ?? '';
    expect(text).toContain('2 panels on a shared scale');
    expect(text).toContain('Favorable (above PY) in 3/4 periods');
    // North April (100) must never be presented as trending to South May (45).
    expect(text).not.toContain('Apr: 100');
  });
});
