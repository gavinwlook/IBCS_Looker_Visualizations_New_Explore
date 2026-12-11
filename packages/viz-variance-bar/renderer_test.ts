import {afterEach, beforeEach, describe, expect, it} from 'vitest';

import type {LookerQueryResponse, LookerRow} from '../ibcs-core/looker_types';
import {ibcsVarianceBarPlugin} from './plugin';

describe('ibcs_variance_bar visualization', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement('div');
    container.style.width = '760px';
    container.style.height = '440px';
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  it('renders shared-scale small multiples when a second grouping dimension is present', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [
          {name: 'fin.product_group', label: 'Product Group'},
          {name: 'fin.region', label: 'Region'},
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
        'fin.product_group': {value: 'Alpha'},
        'fin.region': {value: 'Europe'},
        'fin.net_revenue': {'AC': {value: 200}, 'PY': {value: 180}},
      },
      {
        'fin.product_group': {value: 'Beta'},
        'fin.region': {value: 'Europe'},
        'fin.net_revenue': {'AC': {value: 150}, 'PY': {value: 160}},
      },
      {
        'fin.product_group': {value: 'Alpha'},
        'fin.region': {value: 'Americas'},
        'fin.net_revenue': {'AC': {value: 80}, 'PY': {value: 60}},
      },
    ];
    let doneCalled = false;

    ibcsVarianceBarPlugin.create(container, {});
    ibcsVarianceBarPlugin.updateAsync(
      data,
      container,
      {'comparison_scenario': 'PY', 'enable_small_multiples': true},
      queryResponse,
      {print: true},
      () => {
        doneCalled = true;
      },
    );

    const panels = container.querySelectorAll('svg[role="img"]');
    expect(doneCalled).toBe(true);
    expect(panels.length).toBe(2);
    expect(container.textContent).toContain('Europe');
    expect(container.textContent).toContain('Americas');
  });

  it('averages percent metrics in small-multiples headers and honors cost polarity sorting', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [
          {name: 'fin.product', label: 'Product'},
          {name: 'fin.region', label: 'Region'},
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
        'fin.product': {value: 'Alpha'},
        'fin.region': {value: 'EMEA'},
        'fin.gm': {'AC': {value: 0.64}, 'PY': {value: 0.62}},
      },
      {
        'fin.product': {value: 'Beta'},
        'fin.region': {value: 'EMEA'},
        'fin.gm': {'AC': {value: 0.58}, 'PY': {value: 0.60}},
      },
      {
        'fin.product': {value: 'Alpha'},
        'fin.region': {value: 'US'},
        'fin.gm': {'AC': {value: 0.72}, 'PY': {value: 0.68}},
      },
      {
        'fin.product': {value: 'Beta'},
        'fin.region': {value: 'US'},
        'fin.gm': {'AC': {value: 0.68}, 'PY': {value: 0.70}},
      },
    ];

    ibcsVarianceBarPlugin.create(container, {});
    ibcsVarianceBarPlugin.updateAsync(
      data,
      container,
      {
        'comparison_scenario': 'PY',
        'metric_polarity': 'lower_is_good',
        'sort_order': 'variance_desc',
        'enable_small_multiples': true,
      },
      queryResponse,
      {print: true},
      () => {},
    );

    expect(container.textContent).toContain('70.0% (+1.0pp vs PY)');
    expect(container.textContent).toContain('61.0% (0.0pp vs PY)');
    expect(container.textContent).not.toContain('140.0%');
    expect(container.textContent).not.toContain('% in %');
    // Under lower_is_good, Beta (-2pp) must precede Alpha (+4pp) inside US panel.
    const usPanelText = container.querySelectorAll('svg[role="img"]')[0].textContent ?? '';
    expect(usPanelText.indexOf('Beta')).toBeLessThan(usPanelText.indexOf('Alpha'));
  });
});
