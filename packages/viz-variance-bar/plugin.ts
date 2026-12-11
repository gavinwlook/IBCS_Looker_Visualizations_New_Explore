/**
 * @fileoverview Looker API v2 plugin definition for IBCS Structural Variance Bar
 * and Small Multiples.
 */

import {
  createBaseIbcsOptions,
  createIbcsPlugin,
  getConfigBoolean,
  type LookerVisualizationPlugin,
} from '../ibcs-core/index';
import {renderVarianceBar} from './renderer';

/** Looker Custom Visualization plugin for IBCS Structural Variance Bars. */
export const ibcsVarianceBarPlugin: LookerVisualizationPlugin = createIbcsPlugin({
  id: 'ibcs_variance_bar',
  label: 'IBCS Structural Variance Bar',
  baseOptions: createBaseIbcsOptions({
    'sort_order': {
      type: 'string',
      label: 'Sort Categories By',
      display: 'select',
      values: [
        {'Highest Value First': 'primary_desc'},
        {'Query Order (LookML Sort)': 'query_order'},
        {'Best Variance First': 'variance_desc'},
        {'Largest Variance First': 'variance_abs_desc'},
      ],
      default: 'primary_desc',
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
    'enable_small_multiples': {
      type: 'boolean',
      label: 'Small Multiples Grid (2nd Dimension)',
      default: true,
      section: 'Plot',
      order: 4,
    },
    'swap_group_dimension': {
      type: 'boolean',
      label: 'Swap Grid Panels & Bar Categories',
      default: false,
      section: 'Plot',
      order: 5,
    },
  }),
  filterOptions: (options, {config, dimensions}) => {
    if (!getConfigBoolean(config, 'show_pct_variance', true)) {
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
  render: renderVarianceBar,
});
