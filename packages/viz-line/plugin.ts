/**
 * @fileoverview Looker API v2 plugin definition for IBCS Line Chart.
 */

import {
  createBaseIbcsOptions,
  createIbcsPlugin,
  getConfigBoolean,
  type LookerVisualizationPlugin,
} from '../ibcs-core/index';
import {renderIbcsLine} from './renderer';

/** Looker Custom Visualization plugin for IBCS Continuous Trend Line Charts. */
export const ibcsLinePlugin: LookerVisualizationPlugin = createIbcsPlugin({
  id: 'ibcs_line',
  label: 'IBCS Line Chart',
  baseOptions: createBaseIbcsOptions({
    'value_label_mode': {
      type: 'string',
      label: 'Data Point Labels',
      display: 'radio',
      values: [
        {'Smart (Avoid Overlap)': 'smart'},
        {'All Points': 'all'},
        {'Hidden': 'hidden'},
      ],
      default: 'smart',
      section: 'Plot',
      order: 1,
    },
    'show_variance_shading': {
      type: 'boolean',
      label: 'Shade Variance Band Between Lines',
      default: true,
      section: 'Plot',
      order: 2,
    },
    'start_y_at_zero': {
      type: 'boolean',
      label: 'Start Y-Axis at Zero (IBCS Standard)',
      default: true,
      section: 'Plot',
      order: 3,
    },
    'show_abs_variance': {
      type: 'boolean',
      label: 'Show Absolute Variance Tier (Δ)',
      default: false,
      section: 'Plot',
      order: 4,
    },
    'show_pct_variance': {
      type: 'boolean',
      label: 'Show Percentage Variance Pin Tier (Δ%)',
      default: false,
      section: 'Plot',
      order: 5,
    },
    'enable_small_multiples': {
      type: 'boolean',
      label: 'Small Multiples Grid (2nd Dimension)',
      default: true,
      section: 'Plot',
      order: 6,
    },
    'swap_group_dimension': {
      type: 'boolean',
      label: 'Swap Grid Panels & X-Axis Dimension',
      default: false,
      section: 'Plot',
      order: 7,
    },
  }),
  filterOptions: (options, {config, dimensions}) => {
    if (!getConfigBoolean(config, 'show_pct_variance', false)) {
      delete options['outlier_cap_pct'];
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
  render: renderIbcsLine,
});
