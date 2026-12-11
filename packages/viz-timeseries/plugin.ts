/**
 * @fileoverview Looker API v2 plugin definition for IBCS Time-Series Variance.
 */

import {
  createBaseIbcsOptions,
  createIbcsPlugin,
  getConfigBoolean,
  type LookerVisualizationPlugin,
} from '../ibcs-core/index';
import {renderTimeSeries} from './renderer';

/** Looker Custom Visualization plugin for IBCS Time-Series Variance. */
export const ibcsTimeSeriesPlugin: LookerVisualizationPlugin = createIbcsPlugin({
  id: 'ibcs_timeseries',
  label: 'IBCS Time-Series Variance',
  baseOptions: createBaseIbcsOptions({
    'chart_style': {
      type: 'string',
      label: 'Chart Style',
      display: 'radio',
      values: [{'Columns': 'column'}, {'Lines': 'line'}],
      default: 'column',
      section: 'Plot',
      order: 1,
    },
    'show_abs_variance': {
      type: 'boolean',
      label: 'Show Absolute Variance Bars (Δ)',
      default: true,
      section: 'Plot',
      order: 2,
    },
    'show_pct_variance': {
      type: 'boolean',
      label: 'Show Percentage Variance Pins (Δ%)',
      default: true,
      section: 'Plot',
      order: 3,
    },
  }),
  filterOptions: (options, {config}) => {
    if (!getConfigBoolean(config, 'show_pct_variance', true)) {
      delete options['outlier_cap_pct'];
    }
    return options;
  },
  minDimensions: 1,
  minMeasures: 1,
  render: renderTimeSeries,
});
