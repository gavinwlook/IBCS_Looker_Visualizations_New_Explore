/**
 * @fileoverview Looker API v2 plugin definition for IBCS Pin / Lollipop Variance.
 */

import {
  createBaseIbcsOptions,
  createIbcsPlugin,
  getConfigBoolean,
  getConfigString,
  type LookerVisualizationPlugin,
} from '../ibcs-core/index';
import {renderPinChart, resolvePinOrientation} from './renderer';

/** Looker Custom Visualization plugin for IBCS Pin / Lollipop Variance charts. */
export const ibcsPinPlugin: LookerVisualizationPlugin = createIbcsPlugin({
  id: 'ibcs_pin_chart',
  label: 'IBCS Pin / Lollipop Variance',
  baseOptions: createBaseIbcsOptions({
    'pin_metric': {
      type: 'string',
      label: 'Variance Metric',
      display: 'radio',
      values: [
        {'Relative Variance (Δ%)': 'pct'},
        {'Absolute Variance (Δ)': 'abs'},
      ],
      default: 'pct',
      section: 'Plot',
      order: 1,
    },
    'orientation': {
      type: 'string',
      label: 'Layout Orientation',
      display: 'radio',
      values: [
        {'Auto-Detect': 'auto'},
        {'Horizontal (Categories)': 'horizontal'},
        {'Vertical (Time Series)': 'vertical'},
      ],
      default: 'auto',
      section: 'Plot',
      order: 2,
    },
    'sort_order': {
      type: 'string',
      label: 'Sort Categories By',
      display: 'select',
      values: [
        {'Best % Variance First': 'variance_pct_desc'},
        {'Largest Variance Magnitude': 'variance_abs_desc'},
        {'Highest Value First': 'primary_desc'},
        {'Query Order (LookML Sort)': 'query_order'},
      ],
      default: 'variance_pct_desc',
      section: 'Plot',
      order: 3,
    },
    'show_context_values': {
      type: 'boolean',
      label: 'Show Reference Values Alongside Labels',
      default: true,
      section: 'Plot',
      order: 4,
    },
    'enable_small_multiples': {
      type: 'boolean',
      label: 'Small Multiples Grid (2nd Dimension)',
      default: true,
      section: 'Plot',
      order: 5,
    },
    'swap_group_dimension': {
      type: 'boolean',
      label: 'Swap Grid Panels & Pin Categories',
      default: false,
      section: 'Plot',
      order: 6,
    },
  }),
  filterOptions: (options, {config, dataset, dimensions}) => {
    const pinMetric = getConfigString(config, 'pin_metric', 'pct');
    const effOrientation = resolvePinOrientation(config, dataset);
    if (pinMetric !== 'pct') {
      delete options['outlier_cap_pct'];
    } else {
      delete options['manual_max_scale'];
    }
    if (effOrientation === 'vertical') {
      delete options['sort_order'];
      delete options['show_context_values'];
    }
    if (dimensions.length < 2) {
      delete options['enable_small_multiples'];
      delete options['swap_group_dimension'];
    } else if (!getConfigBoolean(config, 'enable_small_multiples', true)) {
      delete options['swap_group_dimension'];
    }
    return options;
  },
  minDimensions: 1,
  minMeasures: 1,
  render: renderPinChart,
});
