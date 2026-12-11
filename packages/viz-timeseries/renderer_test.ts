import {afterEach, beforeEach, describe, expect, it} from 'vitest';

import type {LookerQueryResponse, LookerRow} from '../ibcs-core/looker_types';
import {ibcsTimeSeriesPlugin} from './plugin';

describe('ibcs_timeseries visualization', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement('div');
    container.style.width = '720px';
    container.style.height = '420px';
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  it('renders synchronized variance tiers, forecast hatch pattern, and calls done', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [{name: 'fin.month', label: 'Month'}],
        measure_like: [{name: 'fin.revenue', label: 'Net Revenue'}],
      },
      pivots: [
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'rFC', data: {'fin.version': 'rFC'}},
        {key: 'PY', data: {'fin.version': 'PY'}},
      ],
    };
    const data: LookerRow[] = [
      {
        'fin.month': {value: 'Sep'},
        'fin.revenue': {'AC': {value: 120}, 'rFC': {value: 118}, 'PY': {value: 110}},
      },
      {
        'fin.month': {value: 'Oct'},
        'fin.revenue': {'AC': {value: 135}, 'rFC': {value: 130}, 'PY': {value: 100}},
      },
      {
        'fin.month': {value: 'Nov'},
        'fin.revenue': {'AC': {value: null}, 'rFC': {value: 125}, 'PY': {value: 120}},
      },
    ];
    let doneCalled = false;

    ibcsTimeSeriesPlugin.create(container, {});
    ibcsTimeSeriesPlugin.updateAsync(
      data,
      container,
      {'comparison_scenario': 'PY'},
      queryResponse,
      {print: true},
      () => {
        doneCalled = true;
      },
    );

    const svg = container.querySelector('svg[role="img"]');
    expect(doneCalled).toBe(true);
    expect(svg).not.toBeNull();
    expect(svg!.querySelector('pattern')).not.toBeNull();
    expect(svg!.textContent).toContain('ΔPY%');
    expect(svg!.textContent).toContain('ΔPY');
    expect(svg!.textContent).toContain('rFC');
  });

  it('renders native empty state when data is empty', () => {
    let doneCalled = false;
    const queryResponse: LookerQueryResponse = {fields: {}};

    ibcsTimeSeriesPlugin.create(container, {});
    ibcsTimeSeriesPlugin.updateAsync(
      [],
      container,
      {},
      queryResponse,
      {print: true},
      () => {
        doneCalled = true;
      },
    );

    expect(doneCalled).toBe(true);
    expect(container.textContent).toContain('No results');
  });

  it('averages percent metrics in the auto-summary without duplicating percent signs', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [{name: 'fin.month', label: 'Month'}],
        measure_like: [
          {
            name: 'fin.margin_pct',
            label: 'Margin %',
            value_format_name: 'percent_1',
          },
        ],
      },
      pivots: [
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'PL', data: {'fin.version': 'PL'}},
      ],
    };
    const data: LookerRow[] = [
      {
        'fin.month': {value: 'Apr'},
        'fin.margin_pct': {'AC': {value: 0.24}, 'PL': {value: 0.25}},
      },
      {
        'fin.month': {value: 'May'},
        'fin.margin_pct': {'AC': {value: 0.26}, 'PL': {value: 0.25}},
      },
    ];

    ibcsTimeSeriesPlugin.create(container, {});
    ibcsTimeSeriesPlugin.updateAsync(
      data,
      container,
      {'comparison_scenario': 'PL', 'chart_style': 'line', 'show_pct_variance': false},
      queryResponse,
      {print: true},
      () => {},
    );

    expect(container.textContent).toContain('Avg 25.0%');
    expect(container.textContent).not.toContain('% %');
    expect(container.textContent).not.toContain('50.0%');
  });

  it('breaks line paths across missing periods and reconciles summary delta over matched periods', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [{name: 'fin.month', label: 'Month'}],
        measure_like: [{name: 'fin.rev', label: 'Net Revenue'}],
      },
      pivots: [
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'PY', data: {'fin.version': 'PY'}},
      ],
    };
    const data: LookerRow[] = [
      {'fin.month': {value: 'Jan'}, 'fin.rev': {'AC': {value: 100}, 'PY': {value: 90}}},
      {'fin.month': {value: 'Feb'}, 'fin.rev': {'AC': {value: 110}, 'PY': {value: 95}}},
      {'fin.month': {value: 'Mar'}, 'fin.rev': {'AC': {value: null}, 'PY': {value: 98}}},
      {'fin.month': {value: 'Apr'}, 'fin.rev': {'AC': {value: 120}, 'PY': {value: 102}}},
      {'fin.month': {value: 'May'}, 'fin.rev': {'AC': {value: 125}, 'PY': {value: 108}}},
    ];

    ibcsTimeSeriesPlugin.create(container, {});
    ibcsTimeSeriesPlugin.updateAsync(
      data,
      container,
      {'comparison_scenario': 'PY', 'chart_style': 'line'},
      queryResponse,
      {print: true},
      () => {},
    );

    const paths = Array.from(container.querySelectorAll('svg path')).map(
      (el) => el.getAttribute('d') ?? '',
    );
    // AC line has two separate M...L... runs broken across the null Mar period.
    const acPath = paths.find((d) => (d.match(/M/g) ?? []).length === 2);
    expect(acPath).toBeDefined();
    // Matched delta across the 4 AC periods is 455 - 395 = +60 (+15.2% above PY).
    expect(container.textContent).toContain('+60');
    expect(container.textContent).toContain('above PY');
    expect(container.textContent).toContain('Favorable in 4/4 periods');
  });
});
