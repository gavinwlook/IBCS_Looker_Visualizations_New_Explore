import {afterEach, beforeEach, describe, expect, it} from 'vitest';

import type {LookerQueryResponse, LookerRow} from '../ibcs-core/looker_types';
import {ibcsTreePlugin} from './plugin';

describe('ibcs_tree visualization', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement('div');
    container.style.width = '820px';
    container.style.height = '480px';
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  it('renders a multi-level dimension decomposition tree with share percentages', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [
          {name: 'fin.region', label: 'Region'},
          {name: 'fin.product', label: 'Product Group'},
        ],
        measure_like: [{name: 'fin.revenue', label: 'Net Revenue'}],
      },
      pivots: [
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'PY', data: {'fin.version': 'PY'}},
      ],
    };
    const data: LookerRow[] = [
      {'fin.region': {value: 'Europe'}, 'fin.product': {value: 'Oncology'}, 'fin.revenue': {'AC': {value: 300}, 'PY': {value: 280}}},
      {'fin.region': {value: 'Europe'}, 'fin.product': {value: 'Urology'}, 'fin.revenue': {'AC': {value: 100}, 'PY': {value: 110}}},
      {'fin.region': {value: 'Americas'}, 'fin.product': {value: 'Oncology'}, 'fin.revenue': {'AC': {value: 100}, 'PY': {value: 90}}},
    ];
    let doneCalled = false;

    ibcsTreePlugin.create(container, {});
    ibcsTreePlugin.updateAsync(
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
    expect(svg!.textContent).toContain('Total Net Revenue');
    expect(svg!.textContent).toContain('Europe');
    expect(svg!.textContent).toContain('Americas');
    expect(svg!.textContent).toContain('80%');
    expect(svg!.textContent).toContain('20%');
  });

  it('auto-detects DuPont ROA mathematical decomposition on zero-dimension KPI queries', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [],
        measure_like: [
          {name: 'kpi.roa', label: 'ROA', value_format_name: 'percent_1'},
          {name: 'kpi.profit_margin', label: 'Profit Margin', value_format_name: 'percent_1'},
          {name: 'kpi.asset_turnover', label: 'Asset Turnover'},
          {name: 'kpi.net_income', label: 'Net Income'},
          {name: 'kpi.revenue', label: 'Revenue'},
          {name: 'kpi.total_assets', label: 'Total Assets'},
        ],
      },
      pivots: [
        {key: 'AC', data: {'kpi.version': 'AC'}},
        {key: 'PL', data: {'kpi.version': 'PL'}},
      ],
    };
    const data: LookerRow[] = [
      {
        'kpi.roa': {'AC': {value: 0.12}, 'PL': {value: 0.10}},
        'kpi.profit_margin': {'AC': {value: 0.15}, 'PL': {value: 0.14}},
        'kpi.asset_turnover': {'AC': {value: 0.8}, 'PL': {value: 0.72}},
        'kpi.net_income': {'AC': {value: 150}, 'PL': {value: 140}},
        'kpi.revenue': {'AC': {value: 1000}, 'PL': {value: 1000}},
        'kpi.total_assets': {'AC': {value: 1250}, 'PL': {value: 1389}},
      },
    ];

    ibcsTreePlugin.create(container, {});
    ibcsTreePlugin.updateAsync(
      data,
      container,
      {'comparison_scenario': 'PL', 'orientation': 'vertical'},
      queryResponse,
      {print: true},
      () => {},
    );

    const svg = container.querySelector('svg[role="img"]');
    expect(svg).not.toBeNull();
    expect(svg!.textContent).toContain('ROA');
    expect(svg!.textContent).toContain('Profit Margin');
    expect(svg!.textContent).toContain('Asset Turnover');
    expect(svg!.textContent).toContain('0.80×');
    expect(svg!.textContent).toContain('×');
    expect(svg!.textContent).toContain('÷');
  });

  it('supports custom KPI formula expressions', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [],
        measure_like: [
          {name: 'fin.gross', label: 'Gross Revenue'},
          {name: 'fin.rebates', label: 'Rebates'},
          {name: 'fin.net', label: 'Net Revenue'},
        ],
      },
    };
    const data: LookerRow[] = [
      {
        'fin.gross': {value: 500},
        'fin.rebates': {value: 60},
        'fin.net': {value: 440},
      },
    ];

    ibcsTreePlugin.create(container, {});
    ibcsTreePlugin.updateAsync(
      data,
      container,
      {'custom_formula': 'Net Revenue = Gross Revenue - Rebates'},
      queryResponse,
      {print: true},
      () => {},
    );

    const svg = container.querySelector('svg[role="img"]');
    expect(svg).not.toBeNull();
    expect(svg!.textContent).toContain('Net Revenue');
    expect(svg!.textContent).toContain('Gross Revenue');
    expect(svg!.textContent).toContain('Rebates');
    expect(svg!.textContent).toContain('−');
  });

  it('sums absolute measures across rows even when the label sounds like a ratio', () => {
    const eur = {value_format: '#,##0.0,, "mEUR"'};
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [{name: 'fin.region', label: 'Region'}],
        measure_like: [
          {name: 'fin.turnover', label: 'Turnover', ...eur},
          {name: 'fin.cogs', label: 'COGS', ...eur},
          {name: 'fin.gross_margin', label: 'Gross Margin', ...eur},
        ],
      },
      pivots: [
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'PY', data: {'fin.version': 'PY'}},
      ],
    };
    const row = (
      region: string,
      turnover: number,
      cogs: number,
      margin: number,
    ): LookerRow => ({
      'fin.region': {value: region},
      'fin.turnover': {'AC': {value: turnover * 1e6}, 'PY': {value: turnover * 0.9e6}},
      'fin.cogs': {'AC': {value: cogs * 1e6}, 'PY': {value: cogs * 0.9e6}},
      'fin.gross_margin': {'AC': {value: margin * 1e6}, 'PY': {value: margin * 0.9e6}},
    });
    const data: LookerRow[] = [
      row('Europe', 500, 400, 100),
      row('Americas', 1000, 800, 200),
      row('APAC', 1500, 1200, 300),
    ];

    ibcsTreePlugin.create(container, {});
    ibcsTreePlugin.updateAsync(
      data,
      container,
      {
        'comparison_scenario': 'PY',
        'tree_mode': 'kpi_formula',
        'custom_formula': 'Gross Margin = Turnover - COGS',
      },
      queryResponse,
      {print: true},
      () => {},
    );

    const svg = container.querySelector('svg[role="img"]');
    expect(svg).not.toBeNull();
    // Totals across the three regions, not their averages (200 / 1,000 / 800).
    expect(svg!.textContent).toContain('600 mEUR');
    expect(svg!.textContent).toContain('3,000 mEUR');
    expect(svg!.textContent).toContain('2,400 mEUR');
  });

  it('labels the root of a percentage breakdown as an average, not a total', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [{name: 'fin.product', label: 'Product Group'}],
        measure_like: [
          {
            name: 'fin.margin_pct',
            label: 'Gross Margin %',
            value_format_name: 'percent_1',
          },
        ],
      },
      pivots: [
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'PY', data: {'fin.version': 'PY'}},
      ],
    };
    const data: LookerRow[] = [
      {'fin.product': {value: 'Oncology'}, 'fin.margin_pct': {'AC': {value: 0.62}, 'PY': {value: 0.6}}},
      {'fin.product': {value: 'Urology'}, 'fin.margin_pct': {'AC': {value: 0.41}, 'PY': {value: 0.45}}},
    ];

    ibcsTreePlugin.create(container, {});
    ibcsTreePlugin.updateAsync(
      data,
      container,
      {'comparison_scenario': 'PY', 'tree_mode': 'dimension_hierarchy'},
      queryResponse,
      {print: true},
      () => {},
    );

    expect(container.textContent).toContain('Avg Gross Margin %');
    expect(container.textContent).toContain('51.5%');
    expect(container.textContent).not.toContain('Total Gross Margin');
    expect(container.textContent).not.toContain('% in %');
  });

  it('colors divisor operands neutrally instead of as unfavorable', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [],
        measure_like: [
          {name: 'kpi.margin', label: 'Profit Margin', value_format_name: 'percent_1'},
          {name: 'kpi.income', label: 'Net Income'},
          {name: 'kpi.revenue', label: 'Net Revenue'},
        ],
      },
      pivots: [
        {key: 'AC', data: {'kpi.version': 'AC'}},
        {key: 'PY', data: {'kpi.version': 'PY'}},
      ],
    };
    const data: LookerRow[] = [
      {
        'kpi.margin': {'AC': {value: 0.15}, 'PY': {value: 0.14}},
        'kpi.income': {'AC': {value: 150}, 'PY': {value: 126}},
        'kpi.revenue': {'AC': {value: 1000}, 'PY': {value: 900}},
      },
    ];

    ibcsTreePlugin.create(container, {});
    ibcsTreePlugin.updateAsync(
      data,
      container,
      {
        'comparison_scenario': 'PY',
        'custom_formula': 'Profit Margin = Net Income / Net Revenue',
      },
      queryResponse,
      {print: true},
      () => {},
    );

    const svg = container.querySelector('svg[role="img"]');
    expect(svg).not.toBeNull();
    const accentFill = (label: string): string | null => {
      for (const rect of Array.from(svg!.querySelectorAll('rect[width="4"]'))) {
        if (rect.parentElement?.textContent?.includes(label)) {
          return rect.getAttribute('fill');
        }
      }
      return null;
    };
    // Net Income grew: favorable green. Net Revenue also grew, but as the
    // divisor it is reported in neutral grey rather than unfavorable red.
    expect(accentFill('Net Income')).toBe('#1B8A5A');
    expect(accentFill('Net Revenue')).toBe('#404040');
  });
});
