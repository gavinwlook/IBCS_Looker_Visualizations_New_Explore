/**
 * Synthetic Looker Visualization API v2 `json_detail` fixtures covering both
 * LookML data shapes (Shape B pivoted `version`: AC/rFC/PL/PY and Shape A flat
 * scenario measures) for local browser testing of all 7 compiled IBCS bundles.
 */
window.IBCS_MOCK_FIXTURES = {
  // Shape B: Pivoted scenario fiscal time series (Apr-Oct AC, Nov-Mar rFC vs PY & PL)
  timeseriesPivoted: {
    queryResponse: {
      fields: {
        dimension_like: [
          {name: 'finance.mon_en', label: 'Month', label_short: 'Month'},
          {name: 'finance.fiscal_month_sort', label: 'Fiscal Month Sort'},
        ],
        measure_like: [
          {
            name: 'finance.sum_net_revenue',
            label: 'Net Revenue',
            label_short: 'Net Revenue',
            value_format_name: 'eur_meur_auto',
          },
        ],
      },
      pivots: [
        {key: 'AC', data: {'finance.version': 'AC'}},
        {key: 'rFC', data: {'finance.version': 'rFC'}},
        {key: 'PY', data: {'finance.version': 'PY'}},
        {key: 'PL', data: {'finance.version': 'PL'}},
      ],
    },
    data: [
      {m: 'Apr', s: 1, AC: 184e6, rFC: 186e6, PY: 176e6, PL: 180e6},
      {m: 'May', s: 2, AC: 179e6, rFC: 181e6, PY: 174e6, PL: 182e6},
      {m: 'Jun', s: 3, AC: 172e6, rFC: 175e6, PY: 178e6, PL: 179e6},
      {m: 'Jul', s: 4, AC: 196e6, rFC: 192e6, PY: 185e6, PL: 188e6},
      {m: 'Aug', s: 5, AC: 181e6, rFC: 180e6, PY: 184e6, PL: 185e6},
      {m: 'Sep', s: 6, AC: 192e6, rFC: 190e6, PY: 183e6, PL: 187e6},
      {m: 'Oct', s: 7, AC: 208e6, rFC: 198e6, PY: 189e6, PL: 195e6},
      {m: 'Nov', s: 8, AC: null, rFC: 186e6, PY: 181e6, PL: 190e6},
      {m: 'Dec', s: 9, AC: null, rFC: 174e6, PY: 162e6, PL: 176e6},
      {m: 'Jan', s: 10, AC: null, rFC: 188e6, PY: 180e6, PL: 186e6},
      {m: 'Feb', s: 11, AC: null, rFC: 191e6, PY: 187e6, PL: 189e6},
      {m: 'Mar', s: 12, AC: null, rFC: 202e6, PY: 190e6, PL: 196e6},
    ].map((r) => ({
      'finance.mon_en': {value: r.m},
      'finance.fiscal_month_sort': {value: r.s},
      'finance.sum_net_revenue': {
        'AC': {value: r.AC, links: [{label: `Drill ${r.m}`, url: '#drill'}]},
        'rFC': {value: r.rFC},
        'PY': {value: r.PY},
        'PL': {value: r.PL},
      },
    })),
  },

  // Shape B: 2-dimension small multiples (Product Group x Region)
  smallMultiplesPivoted: {
    queryResponse: {
      fields: {
        dimension_like: [
          {name: 'finance.product_group', label: 'Product Group', label_short: 'Product Group'},
          {name: 'finance.region', label: 'Region', label_short: 'Region'},
        ],
        measure_like: [
          {
            name: 'finance.sum_net_revenue',
            label: 'Net Revenue',
            label_short: 'Net Revenue',
            value_format_name: 'eur_meur_auto',
          },
        ],
      },
      pivots: [
        {key: 'AC', data: {'finance.version': 'AC'}},
        {key: 'PY', data: {'finance.version': 'PY'}},
        {key: 'PL', data: {'finance.version': 'PL'}},
      ],
    },
    data: [
      {pg: 'Oncology', reg: 'Europe', AC: 392e6, PY: 378e6, PL: 385e6},
      {pg: 'Hematology', reg: 'Europe', AC: 234e6, PY: 221e6, PL: 230e6},
      {pg: 'Immunology', reg: 'Europe', AC: 168e6, PY: 175e6, PL: 172e6},
      {pg: 'Urology', reg: 'Europe', AC: 144e6, PY: 149e6, PL: 142e6},
      {pg: 'Other', reg: 'Europe', AC: 112e6, PY: 126e6, PL: 118e6},
      {pg: 'Oncology', reg: 'MEAPAC', AC: 84e6, PY: 76e6, PL: 80e6},
      {pg: 'Hematology', reg: 'MEAPAC', AC: 62e6, PY: 66e6, PL: 64e6},
      {pg: 'Immunology', reg: 'MEAPAC', AC: 58e6, PY: 51e6, PL: 54e6},
      {pg: 'Urology', reg: 'MEAPAC', AC: 42e6, PY: 36e6, PL: 39e6},
      {pg: 'Other', reg: 'MEAPAC', AC: 49e6, PY: 52e6, PL: 50e6},
      {pg: 'Oncology', reg: 'Americas', AC: 34e6, PY: 14e6, PL: 28e6},
      {pg: 'Hematology', reg: 'Americas', AC: 26e6, PY: 19e6, PL: 24e6},
      {pg: 'Immunology', reg: 'Americas', AC: 22e6, PY: 24e6, PL: 25e6},
      {pg: 'Urology', reg: 'Americas', AC: 12e6, PY: 10e6, PL: 11e6},
      {pg: 'Other', reg: 'Americas', AC: 18e6, PY: 15e6, PL: 16e6},
    ].map((r) => ({
      'finance.product_group': {value: r.pg},
      'finance.region': {value: r.reg},
      'finance.sum_net_revenue': {
        'AC': {value: r.AC, links: [{label: `Drill ${r.reg} / ${r.pg}`, url: '#drill'}]},
        'PY': {value: r.PY},
        'PL': {value: r.PL},
      },
    })),
  },

  // Shape B: Multi-measure P&L Waterfall (Gross -> Rebates -> Cash Discounts -> Net -> Margin)
  pnlWaterfall: {
    queryResponse: {
      fields: {
        dimension_like: [{name: 'finance.product_group', label: 'Product Group'}],
        measure_like: [
          {name: 'finance.sum_gross_revenue', label: 'Gross Revenue', label_short: 'Gross Revenue', value_format_name: 'eur_meur_auto'},
          {name: 'finance.sum_rebates', label: 'Rebates', label_short: 'Rebates', value_format_name: 'eur_meur_auto'},
          {name: 'finance.sum_cash_discounts', label: 'Cash Discounts', label_short: 'Cash Discounts', value_format_name: 'eur_meur_auto'},
          {name: 'finance.sum_net_revenue', label: 'Net Revenue', label_short: 'Net Revenue', value_format_name: 'eur_meur_auto'},
        ],
      },
      pivots: [
        {key: 'AC', data: {'finance.version': 'AC'}},
        {key: 'PY', data: {'finance.version': 'PY'}},
      ],
    },
    data: [
      {
        'finance.product_group': {value: 'All Portfolio'},
        'finance.sum_gross_revenue': {'AC': {value: 1510e6}, 'PY': {value: 1470e6}},
        'finance.sum_rebates': {'AC': {value: 152e6}, 'PY': {value: 148e6}},
        'finance.sum_cash_discounts': {'AC': {value: 38e6}, 'PY': {value: 36e6}},
        'finance.sum_net_revenue': {'AC': {value: 1320e6}, 'PY': {value: 1286e6}},
      },
    ],
  },

  // Shape A: Measure-per-scenario (flat columns, no pivots) for Variance Bridge & Table
  flatMeasures: {
    queryResponse: {
      fields: {
        dimension_like: [{name: 'finance.product_group', label: 'Product Group', label_short: 'Product Group'}],
        measure_like: [
          {name: 'finance.net_revenue_ac', label: 'Net Revenue AC', label_short: 'AC', value_format_name: 'eur_meur_auto'},
          {name: 'finance.net_revenue_py', label: 'Net Revenue PY', label_short: 'PY', value_format_name: 'eur_meur_auto'},
          {name: 'finance.net_revenue_pl', label: 'Net Revenue PL', label_short: 'PL', value_format_name: 'eur_meur_auto'},
        ],
      },
    },
    data: [
      {pg: 'Oncology', ac: 510e6, py: 468e6, pl: 493e6},
      {pg: 'Hematology', ac: 322e6, py: 306e6, pl: 318e6},
      {pg: 'Immunology', ac: 248e6, py: 250e6, pl: 251e6},
      {pg: 'Urology', ac: 198e6, py: 195e6, pl: 192e6},
      {pg: 'Other', ac: 179e6, py: 193e6, pl: 184e6},
    ].map((r) => ({
      'finance.product_group': {value: r.pg},
      'finance.net_revenue_ac': {value: r.ac, links: [{label: `Drill ${r.pg}`, url: '#drill'}]},
      'finance.net_revenue_py': {value: r.py},
      'finance.net_revenue_pl': {value: r.pl},
    })),
  },

  // Zero-dimension KPI Formula fixture (DuPont ROA decomposition)
  dupontRoa: {
    queryResponse: {
      fields: {
        dimension_like: [],
        measure_like: [
          {name: 'kpi.roa', label: 'Return on Assets (ROA)', label_short: 'ROA', value_format_name: 'percent_1'},
          {name: 'kpi.profit_margin', label: 'Profit Margin', label_short: 'Profit Margin', value_format_name: 'percent_1'},
          {name: 'kpi.asset_turnover', label: 'Asset Turnover', label_short: 'Asset Turnover'},
          {name: 'kpi.net_income', label: 'Net Income', label_short: 'Net Income', value_format_name: 'eur_meur_auto'},
          {name: 'kpi.revenue', label: 'Net Revenue', label_short: 'Net Revenue', value_format_name: 'eur_meur_auto'},
          {name: 'kpi.total_assets', label: 'Total Assets', label_short: 'Total Assets', value_format_name: 'eur_meur_auto'},
        ],
      },
      pivots: [
        {key: 'AC', data: {'kpi.version': 'AC'}},
        {key: 'PY', data: {'kpi.version': 'PY'}},
        {key: 'PL', data: {'kpi.version': 'PL'}},
      ],
    },
    data: [
      {
        'kpi.roa': {'AC': {value: 0.124}, 'PY': {value: 0.112}, 'PL': {value: 0.118}},
        'kpi.profit_margin': {'AC': {value: 0.155}, 'PY': {value: 0.144}, 'PL': {value: 0.150}},
        'kpi.asset_turnover': {'AC': {value: 0.80}, 'PY': {value: 0.78}, 'PL': {value: 0.79}},
        'kpi.net_income': {'AC': {value: 205e6}, 'PY': {value: 185e6}, 'PL': {value: 196e6}},
        'kpi.revenue': {'AC': {value: 1320e6}, 'PY': {value: 1286e6}, 'PL': {value: 1308e6}},
        'kpi.total_assets': {'AC': {value: 1650e6}, 'PY': {value: 1648e6}, 'PL': {value: 1655e6}},
      },
    ],
  },
};
