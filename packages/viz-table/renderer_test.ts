import {afterEach, beforeEach, describe, expect, it} from 'vitest';

import type {LookerQueryResponse, LookerRow} from '../ibcs-core/looker_types';
import {ibcsTablePlugin} from './plugin';

describe('ibcs_table visualization', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement('div');
    container.style.width = '780px';
    container.style.height = '420px';
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  it('renders hierarchical subtotal rows, inline SVG variance visuals, and emits printSize', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [
          {name: 'fin.region', label: 'Region'},
          {name: 'fin.product', label: 'Product'},
        ],
        measure_like: [{name: 'fin.net_revenue', label: 'Net Revenue'}],
      },
      pivots: [
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'PY', data: {'fin.version': 'PY'}},
      ],
    };
    const data: LookerRow[] = [
      {
        'fin.region': {value: 'Europe'},
        'fin.product': {value: 'Alpha'},
        'fin.net_revenue': {'AC': {value: 200}, 'PY': {value: 180}},
      },
      {
        'fin.region': {value: 'Europe'},
        'fin.product': {value: 'Beta'},
        'fin.net_revenue': {'AC': {value: 100}, 'PY': {value: 110}},
      },
    ];
    let doneCalled = false;
    let printHeightReported = 0;

    ibcsTablePlugin.trigger = (event: string, payload: unknown) => {
      if (
        event === 'printSize' &&
        payload != null &&
        typeof payload === 'object' &&
        'heightExpanded' in payload
      ) {
        printHeightReported = Number(
          (payload as {heightExpanded: number}).heightExpanded,
        );
      }
    };

    ibcsTablePlugin.create(container, {});
    ibcsTablePlugin.updateAsync(
      data,
      container,
      {'comparison_scenario': 'PY', 'total_row_position': 'top'},
      queryResponse,
      {print: true},
      () => {
        doneCalled = true;
      },
    );

    const rows = container.querySelectorAll('tbody tr');
    expect(doneCalled).toBe(true);
    // Grand Total + Europe subtotal + 2 leaf rows = 4 rows.
    expect(rows.length).toBe(4);
    expect(rows[0].textContent).toContain('Total');
    expect(rows[1].textContent).toContain('Europe');
    expect(container.querySelectorAll('tbody svg').length).toBeGreaterThan(0);
    expect(printHeightReported).toBeGreaterThan(0);
  });

  it('averages percent metrics in grand total and parent subtotal rows', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [
          {name: 'fin.region', label: 'Region'},
          {name: 'fin.product', label: 'Product'},
        ],
        measure_like: [
          {name: 'fin.gm', label: 'Gross Margin %', value_format_name: 'percent_1'},
        ],
      },
      pivots: [
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'PY', data: {'fin.version': 'PY'}},
      ],
    };
    const data: LookerRow[] = [
      {
        'fin.region': {value: 'Europe'},
        'fin.product': {value: 'Alpha'},
        'fin.gm': {'AC': {value: 0.62}, 'PY': {value: 0.60}},
      },
      {
        'fin.region': {value: 'Europe'},
        'fin.product': {value: 'Beta'},
        'fin.gm': {'AC': {value: 0.66}, 'PY': {value: 0.64}},
      },
    ];

    ibcsTablePlugin.create(container, {});
    ibcsTablePlugin.updateAsync(
      data,
      container,
      {'comparison_scenario': 'PY', 'total_row_position': 'top'},
      queryResponse,
      {print: true},
      () => {},
    );

    const rows = container.querySelectorAll('tbody tr');
    expect(rows[0].textContent).toContain('Average');
    expect(rows[0].textContent).toContain('64.0%');
    expect(rows[1].textContent).toContain('Europe');
    expect(rows[1].textContent).toContain('64.0%');
    expect(container.textContent).not.toContain('128.0%');
    expect(container.textContent).not.toContain('% in %');
  });

  it('respects lower_is_good polarity when sorting by best variance first', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [{name: 'fin.dept', label: 'Department'}],
        measure_like: [{name: 'fin.cost', label: 'OpEx'}],
      },
      pivots: [
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'PY', data: {'fin.version': 'PY'}},
      ],
    };
    const data: LookerRow[] = [
      {'fin.dept': {value: 'Overrun'}, 'fin.cost': {'AC': {value: 150}, 'PY': {value: 100}}},
      {'fin.dept': {value: 'Saving'}, 'fin.cost': {'AC': {value: 80}, 'PY': {value: 100}}},
    ];

    ibcsTablePlugin.create(container, {});
    ibcsTablePlugin.updateAsync(
      data,
      container,
      {
        'comparison_scenario': 'PY',
        'metric_polarity': 'lower_is_good',
        'sort_by': 'variance_desc',
        'total_row_position': 'hidden',
      },
      queryResponse,
      {print: true},
      () => {},
    );

    const rows = container.querySelectorAll('tbody tr');
    expect(rows[0].textContent).toContain('Saving');
    expect(rows[1].textContent).toContain('Overrun');
  });
});
