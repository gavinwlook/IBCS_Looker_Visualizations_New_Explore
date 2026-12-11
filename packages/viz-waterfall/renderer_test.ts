import {afterEach, beforeEach, describe, expect, it} from 'vitest';

import type {LookerQueryResponse, LookerRow} from '../ibcs-core/looker_types';
import {ibcsWaterfallPlugin} from './plugin';

describe('ibcs_waterfall visualization', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement('div');
    container.style.width = '720px';
    container.style.height = '400px';
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  it('renders a variance bridge with start, delta steps, connectors, and end bar', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [{name: 'fin.segment', label: 'Segment'}],
        measure_like: [{name: 'fin.net_revenue', label: 'Net Revenue'}],
      },
      pivots: [
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'PY', data: {'fin.version': 'PY'}},
      ],
    };
    const data: LookerRow[] = [
      {
        'fin.segment': {value: 'Core'},
        'fin.net_revenue': {'AC': {value: 140}, 'PY': {value: 120}},
      },
      {
        'fin.segment': {value: 'Legacy'},
        'fin.net_revenue': {'AC': {value: 75}, 'PY': {value: 80}},
      },
    ];
    let doneCalled = false;

    ibcsWaterfallPlugin.create(container, {});
    ibcsWaterfallPlugin.updateAsync(
      data,
      container,
      {'comparison_scenario': 'PY', 'bridge_mode': 'variance_bridge'},
      queryResponse,
      {print: true},
      () => {
        doneCalled = true;
      },
    );

    const svg = container.querySelector('svg[role="img"]');
    expect(doneCalled).toBe(true);
    expect(svg).not.toBeNull();
    expect(svg!.textContent).toContain('PY');
    expect(svg!.textContent).toContain('Core');
    expect(svg!.textContent).toContain('AC');
    expect(svg!.querySelectorAll('line[stroke-dasharray="2,2"]').length).toBe(3);
  });

  it('bridges new and discontinued categories so Start + Sum(Delta) equals End', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [{name: 'fin.product', label: 'Product'}],
        measure_like: [{name: 'fin.rev', label: 'Net Revenue'}],
      },
      pivots: [
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'PY', data: {'fin.version': 'PY'}},
      ],
    };
    const data: LookerRow[] = [
      {'fin.product': {value: 'Core'}, 'fin.rev': {'AC': {value: 110}, 'PY': {value: 100}}},
      {'fin.product': {value: 'Discontinued'}, 'fin.rev': {'AC': {value: null}, 'PY': {value: 40}}},
      {'fin.product': {value: 'New Launch'}, 'fin.rev': {'AC': {value: 50}, 'PY': {value: null}}},
    ];

    ibcsWaterfallPlugin.create(container, {});
    ibcsWaterfallPlugin.updateAsync(
      data,
      container,
      {'comparison_scenario': 'PY', 'bridge_mode': 'variance_bridge'},
      queryResponse,
      {print: true},
      () => {},
    );

    const text = container.textContent ?? '';
    // PY = 140, Core = +10, Discontinued = -40, New Launch = +50 -> AC = 160.
    expect(text).toContain('PY: 140 → AC: 160');
    expect(text).toContain('New Launch');
    expect(text).toContain('Discontinued');
  });

  it('uses word-boundary keyword matching in account waterfalls', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [{name: 'fin.line', label: 'Line'}],
        measure_like: [{name: 'fin.amt', label: 'Amount'}],
      },
    };
    const data: LookerRow[] = [
      {'fin.line': {value: 'Gross Sales'}, 'fin.amt': {value: 100}},
      {'fin.line': {value: 'Internet Channel'}, 'fin.amt': {value: 20}},
      {'fin.line': {value: 'Coffee & Tea'}, 'fin.amt': {value: 5}},
      {'fin.line': {value: 'Rebates'}, 'fin.amt': {value: 15}},
      {'fin.line': {value: 'Net Revenue'}, 'fin.amt': {value: 110}},
    ];

    ibcsWaterfallPlugin.create(container, {});
    ibcsWaterfallPlugin.updateAsync(
      data,
      container,
      {'bridge_mode': 'account_waterfall'},
      queryResponse,
      {print: true},
      () => {},
    );

    const svgText = container.querySelector('svg[role="img"]')?.textContent ?? '';
    // Internet Channel (+20) and Coffee & Tea (+5) must stay positive deltas,
    // while Rebates (-15) is inverted as a deduction.
    expect(svgText).toContain('+20');
    expect(svgText).toContain('+5');
    expect(svgText).toContain('-15');
  });
});
