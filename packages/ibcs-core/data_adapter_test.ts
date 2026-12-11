import {describe, expect, it} from 'vitest';

import {
  extractQueryFields,
  inferScenarioRole,
  normalizeIbcsData,
} from './data_adapter';
import type {LookerQueryResponse, LookerRow} from './looker_types';

describe('ibcs-core data_adapter', () => {
  it('prefers rolling forecast rFC over generic FCT when inferring scenarios', () => {
    const rfc = inferScenarioRole('rFC');
    const fct = inferScenarioRole('FCT');
    const ac = inferScenarioRole('AC');
    const pl = inferScenarioRole('PL');
    const py = inferScenarioRole('PY');

    expect(rfc.role).toBe('FC');
    expect(fct.role).toBe('FC');
    expect(rfc.priority).toBeGreaterThan(fct.priority);
    expect(ac.role).toBe('AC');
    expect(pl.role).toBe('PL');
    expect(py.role).toBe('PY');
  });

  it('normalizes pivoted scenario queries and auto-splices null AC into rFC', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [
          {name: 'finance.month', label: 'Month'},
          {name: 'finance.fiscal_month_sort', label: 'Fiscal Month Sort'},
        ],
        measure_like: [
          {
            name: 'finance.sum_net_revenue',
            label: 'Net Revenue',
            value_format_name: 'eur_meur_auto',
          },
        ],
      },
      pivots: [
        {key: 'AC', data: {'finance.version': 'AC'}},
        {key: 'rFC', data: {'finance.version': 'rFC'}},
        {key: 'FCT', data: {'finance.version': 'FCT'}},
        {key: 'PY', data: {'finance.version': 'PY'}},
        {key: 'PL', data: {'finance.version': 'PL'}},
        {key: '$$$_row_total_$$$', is_total: true},
      ],
    };
    const data: LookerRow[] = [
      {
        'finance.month': {value: 'Oct'},
        'finance.fiscal_month_sort': {value: 7},
        'finance.sum_net_revenue': {
          'AC': {value: 120_000_000},
          'rFC': {value: 118_000_000},
          'FCT': {value: 300_000_000},
          'PY': {value: 100_000_000},
          'PL': {value: 115_000_000},
          '$$$_row_total_$$$': {value: 753_000_000},
        },
      },
      {
        'finance.month': {value: 'Nov'},
        'finance.fiscal_month_sort': {value: 8},
        'finance.sum_net_revenue': {
          'AC': {value: null},
          'rFC': {value: 110_000_000},
          'FCT': {value: 290_000_000},
          'PY': {value: 105_000_000},
          'PL': {value: 112_000_000},
        },
      },
    ];

    const dataset = normalizeIbcsData(data, queryResponse, {
      'comparison_scenario': 'PY',
    });

    expect(dataset.mapping.shape).toBe('pivoted_scenario');
    expect(dataset.mapping.fcKey).toBe('rFC');
    expect(dataset.dimensions.length).toBe(1);
    expect(dataset.hasForecast).toBe(true);
    expect(dataset.forecastStartIndex).toBe(1);
    expect(dataset.points[0].primaryScenario).toBe('AC');
    expect(dataset.points[0].primaryValue).toBe(120_000_000);
    expect(dataset.points[0].variance.deltaAbs).toBe(20_000_000);
    expect(dataset.points[1].primaryScenario).toBe('FC');
    expect(dataset.points[1].primaryValue).toBe(110_000_000);
    expect(dataset.points[1].variance.deltaAbs).toBe(5_000_000);
  });

  it('normalizes measure-per-scenario Shape A queries with polarity inversion', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [{name: 'cost.department', label: 'Department'}],
        measure_like: [
          {name: 'cost.actual_opex', label: 'Actual OpEx'},
          {name: 'cost.budget_opex', label: 'Budget OpEx'},
        ],
      },
    };
    const data: LookerRow[] = [
      {
        'cost.department': {value: 'R&D'},
        'cost.actual_opex': {value: 95},
        'cost.budget_opex': {value: 100},
      },
    ];

    const dataset = normalizeIbcsData(data, queryResponse, {
      'comparison_scenario': 'PL',
      'metric_polarity': 'lower_is_good',
    });

    expect(dataset.mapping.shape).toBe('measure_per_scenario');
    expect(dataset.mapping.acKey).toBe('cost.actual_opex');
    expect(dataset.mapping.plKey).toBe('cost.budget_opex');
    expect(dataset.points[0].variance.deltaAbs).toBe(-5);
    expect(dataset.points[0].variance.isFavorable).toBe(true);
  });

  it('filters out Looker row totals and includes table calculations', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [{name: 'sales.region', label: 'Region'}],
        measures: [{name: 'sales.actual', label: 'Actual'}],
        table_calculations: [{name: 'calc.plan', label: 'Plan'}],
      },
      pivots: [
        {key: 'AC', data: {'v': 'AC'}},
        {key: 'total', is_total: true},
      ],
    };

    const extracted = extractQueryFields(queryResponse);

    expect(extracted.measures.map((m) => m.name)).toEqual([
      'sales.actual',
      'calc.plan',
    ]);
    expect(extracted.activePivots.length).toBe(1);
    expect(extracted.activePivots[0].key).toBe('AC');
  });

  it('never repurposes a recognized PY or secondary forecast series as Plan', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [{name: 'fin.month', label: 'Month'}],
        measure_like: [{name: 'fin.revenue', label: 'Net Revenue'}],
      },
      // PY sorts first, as Looker orders pivot columns alphabetically.
      pivots: [
        {key: 'PY', data: {'fin.version': 'PY'}},
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'rFC', data: {'fin.version': 'rFC'}},
        {key: 'FCT', data: {'fin.version': 'FCT'}},
      ],
    };
    const data: LookerRow[] = [
      {
        'fin.month': {value: 'Apr'},
        'fin.revenue': {
          'PY': {value: 100},
          'AC': {value: 110},
          'rFC': {value: 111},
          'FCT': {value: 500},
        },
      },
    ];

    const unconfigured = normalizeIbcsData(data, queryResponse, {});
    const planRequested = normalizeIbcsData(data, queryResponse, {
      'comparison_scenario': 'PL',
    });

    for (const dataset of [unconfigured, planRequested]) {
      expect(dataset.mapping.plKey).toBeNull();
      expect(dataset.mapping.comparisonRole).toBe('PY');
      expect(dataset.mapping.comparisonKey).toBe('PY');
      expect(dataset.points[0].variance.deltaAbs).toBe(10);
    }
  });

  it('compares against Prior Year by default when both PL and PY exist', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [{name: 'fin.month', label: 'Month'}],
        measure_like: [{name: 'fin.revenue', label: 'Net Revenue'}],
      },
      pivots: [
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'PL', data: {'fin.version': 'PL'}},
        {key: 'PY', data: {'fin.version': 'PY'}},
      ],
    };
    const data: LookerRow[] = [
      {
        'fin.month': {value: 'Apr'},
        'fin.revenue': {
          'AC': {value: 110},
          'PL': {value: 120},
          'PY': {value: 100},
        },
      },
    ];

    // Looker may omit option defaults from `config` until the Edit pane is used.
    const unconfigured = normalizeIbcsData(data, queryResponse, {});
    const planRequested = normalizeIbcsData(data, queryResponse, {
      'comparison_scenario': 'PL',
    });

    expect(unconfigured.mapping.comparisonRole).toBe('PY');
    expect(unconfigured.points[0].variance.deltaAbs).toBe(10);
    expect(planRequested.mapping.comparisonRole).toBe('PL');
    expect(planRequested.points[0].variance.deltaAbs).toBe(-10);
  });

  it('still uses an unrecognized second series as the comparison', () => {
    const queryResponse: LookerQueryResponse = {
      fields: {
        dimension_like: [{name: 'sales.region', label: 'Region'}],
        measure_like: [
          {name: 'sales.current', label: 'Current'},
          {name: 'sales.benchmark', label: 'Benchmark'},
        ],
      },
    };
    const data: LookerRow[] = [
      {
        'sales.region': {value: 'Europe'},
        'sales.current': {value: 80},
        'sales.benchmark': {value: 100},
      },
    ];

    const dataset = normalizeIbcsData(data, queryResponse, {});

    expect(dataset.mapping.acKey).toBe('sales.current');
    expect(dataset.mapping.comparisonRole).toBe('PL');
    expect(dataset.mapping.comparisonKey).toBe('sales.benchmark');
    expect(dataset.points[0].variance.deltaAbs).toBe(-20);
  });
});
