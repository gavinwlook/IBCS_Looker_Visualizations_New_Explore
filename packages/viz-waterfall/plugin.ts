/**
 * @fileoverview Looker API v2 plugin definition for IBCS Waterfall / Bridge.
 */

import {
  createBaseIbcsOptions,
  createIbcsPlugin,
  getConfigString,
  type LookerVisualizationPlugin,
} from '../ibcs-core/index';
import {renderWaterfall, resolveWaterfallEffectiveMode} from './renderer';

/** Looker Custom Visualization plugin for IBCS Waterfalls & Variance Bridges. */
export const ibcsWaterfallPlugin: LookerVisualizationPlugin = createIbcsPlugin({
  id: 'ibcs_waterfall',
  label: 'IBCS Waterfall / Bridge',
  baseOptions: createBaseIbcsOptions(
    {
      'bridge_mode': {
        type: 'string',
        label: 'Waterfall Type',
        display: 'radio',
        values: [
          {'Auto-Detect': 'auto'},
          {'Variance Bridge (Ref → Δ → Actual)': 'variance_bridge'},
          {'P&L / Account Waterfall': 'account_waterfall'},
        ],
        default: 'auto',
        section: 'Plot',
        order: 1,
      },
      'orientation': {
        type: 'string',
        label: 'Layout Orientation',
        display: 'radio',
        values: [
          {'Horizontal (Left → Right)': 'horizontal'},
          {'Vertical (Top → Bottom)': 'vertical'},
        ],
        default: 'horizontal',
        section: 'Plot',
        order: 2,
      },
      'max_bridge_steps': {
        type: 'number',
        label: 'Max Bridge Steps (Extras Grouped as Other)',
        display: 'number',
        placeholder: '8',
        default: 8,
        min: 3,
        max: 30,
        step: 1,
        section: 'Plot',
        order: 3,
      },
      'deduction_labels': {
        type: 'string',
        label: 'Cost / Deduction Keywords',
        display: 'text',
        placeholder: 'rebate, discount, cost, tax, expense',
        default: 'rebate,discount,cost,cogs,tax,expense,opex,deduction,fee',
        section: 'Plot',
        order: 4,
      },
      'subtotal_labels': {
        type: 'string',
        label: 'Subtotal Keywords',
        display: 'text',
        placeholder: 'net, margin, ebit, ebitda, profit, total',
        default: 'net,margin,ebit,ebitda,profit,total,subtotal',
        section: 'Plot',
        order: 5,
      },
    },
    {includeOutlierCap: false},
  ),
  filterOptions: (options, {config, dataset}) => {
    const effectiveMode = resolveWaterfallEffectiveMode(config, dataset);
    if (effectiveMode === 'variance_bridge') {
      delete options['deduction_labels'];
      delete options['subtotal_labels'];
    } else {
      delete options['max_bridge_steps'];
      if (
        getConfigString(config, 'bridge_mode', 'auto') ===
          'account_waterfall' ||
        dataset.mapping.comparisonKey == null
      ) {
        delete options['comparison_scenario'];
      }
    }
    return options;
  },
  minDimensions: 1,
  minMeasures: 1,
  render: renderWaterfall,
});
