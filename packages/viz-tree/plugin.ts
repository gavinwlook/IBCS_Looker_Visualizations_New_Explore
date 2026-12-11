/**
 * @fileoverview Looker API v2 plugin definition for IBCS Decomposition Tree.
 */

import {
  createBaseIbcsOptions,
  createIbcsPlugin,
  type LookerVisualizationPlugin,
} from '../ibcs-core/index';
import {renderIbcsTree} from './renderer';
import {resolveTreeMode} from './tree_model';

/** Looker Custom Visualization plugin for IBCS KPI & Dimension Decomposition Trees. */
export const ibcsTreePlugin: LookerVisualizationPlugin = createIbcsPlugin({
  id: 'ibcs_tree',
  label: 'IBCS Decomposition Tree',
  baseOptions: createBaseIbcsOptions(
    {
      'tree_mode': {
        type: 'string',
        label: 'Decomposition Type',
        display: 'radio',
        values: [
          {'Auto-Detect': 'auto'},
          {'Dimension Breakdown': 'dimension_hierarchy'},
          {'KPI Formula Tree': 'kpi_formula'},
        ],
        default: 'auto',
        section: 'Plot',
        order: 1,
      },
      'orientation': {
        type: 'string',
        label: 'Tree Orientation',
        display: 'radio',
        values: [
          {'Horizontal (Left → Right)': 'horizontal'},
          {'Vertical (Top → Bottom)': 'vertical'},
        ],
        default: 'horizontal',
        section: 'Plot',
        order: 2,
      },
      'max_branches': {
        type: 'number',
        label: 'Max Branches Per Node (Extras Folded to Other)',
        display: 'number',
        placeholder: '6',
        default: 6,
        min: 2,
        max: 15,
        step: 1,
        section: 'Plot',
        order: 3,
      },
      'custom_formula': {
        type: 'string',
        label: 'KPI Formula (Optional, Semicolon-Separated)',
        display: 'text',
        placeholder: 'e.g. ROA = Profit Margin * Asset Turnover',
        default: '',
        section: 'Plot',
        order: 4,
      },
      'show_node_bars': {
        type: 'boolean',
        label: 'Show Inline IBCS Micro-Bars in Nodes',
        default: true,
        section: 'Plot',
        order: 5,
      },
      'show_share_pct': {
        type: 'boolean',
        label: 'Show % Share of Parent',
        default: true,
        section: 'Plot',
        order: 6,
      },
    },
    {includeOutlierCap: false},
  ),
  filterOptions: (options, {config, dataset}) => {
    const mode = resolveTreeMode(config, dataset);
    if (mode === 'kpi_formula') {
      delete options['max_branches'];
    } else {
      delete options['custom_formula'];
    }
    return options;
  },
  minDimensions: 0,
  minMeasures: 1,
  render: renderIbcsTree,
});
