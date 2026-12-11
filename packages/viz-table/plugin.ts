/**
 * @fileoverview Looker API v2 plugin definition for IBCS Variance Table.
 */

import {
  createBaseIbcsOptions,
  createIbcsPlugin,
  getConfigBoolean,
  type LookerVisualizationPlugin,
} from '../ibcs-core/index';
import {renderIbcsTable} from './renderer';

/** Looker Custom Visualization plugin for IBCS Financial / P&L Tables. */
export const ibcsTablePlugin: LookerVisualizationPlugin = createIbcsPlugin({
  id: 'ibcs_table',
  label: 'IBCS Variance Table',
  baseOptions: createBaseIbcsOptions({
    'total_row_position': {
      type: 'string',
      label: 'Grand Total Row',
      display: 'radio',
      values: [
        {'Top': 'top'},
        {'Bottom': 'bottom'},
        {'Hidden': 'hidden'},
      ],
      default: 'top',
      section: 'Plot',
      order: 1,
    },
    'sort_by': {
      type: 'string',
      label: 'Sort Rows By',
      display: 'select',
      values: [
        {'Highest Value First': 'primary_desc'},
        {'Query Order (LookML Sort)': 'query_order'},
        {'Best Variance First (Δ)': 'variance_desc'},
        {'Best % Variance First (Δ%)': 'variance_pct_desc'},
      ],
      default: 'primary_desc',
      section: 'Plot',
      order: 2,
    },
    'enable_hierarchy': {
      type: 'boolean',
      label: 'Group & Indent Sub-Categories',
      default: true,
      section: 'Plot',
      order: 3,
    },
    'show_inline_primary_bar': {
      type: 'boolean',
      label: 'Show Inline Value Bars',
      default: true,
      section: 'Plot',
      order: 4,
    },
    'show_inline_delta_bar': {
      type: 'boolean',
      label: 'Show Inline Absolute Variance Bars (Δ)',
      default: true,
      section: 'Plot',
      order: 5,
    },
    'show_inline_pct_pin': {
      type: 'boolean',
      label: 'Show Inline % Variance Pins (Δ%)',
      default: true,
      section: 'Plot',
      order: 6,
    },
  }),
  filterOptions: (options, {config, dimensions}) => {
    if (dimensions.length < 2) {
      delete options['enable_hierarchy'];
    }
    if (!getConfigBoolean(config, 'show_inline_pct_pin', true)) {
      delete options['outlier_cap_pct'];
    }
    if (!getConfigBoolean(config, 'show_inline_primary_bar', true)) {
      delete options['manual_max_scale'];
    }
    return options;
  },
  minDimensions: 1,
  minMeasures: 1,
  render: renderIbcsTable,
});
