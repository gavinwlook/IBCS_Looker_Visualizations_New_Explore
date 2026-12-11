/**
 * @fileoverview Shared Looker Edit-pane option builders and minifier-safe config
 * accessors for all IBCS custom visualizations.
 *
 * All config keys are accessed via string literals (`config['key']`) so aggressive JS minifiers never rename option keys communicated with Looker's UI.
 */

import type {
  LookerField,
  LookerVisConfig,
  LookerVisOption,
  LookerVisOptionValue,
  LookerVisOptions,
} from './looker_types';
import type {IbcsDataset} from './data_adapter';
import type {UnitScaleMode} from './formatting';
import {
  resolveIbcsPalette,
  type IbcsPalette,
  type VariancePalettePreset,
} from './tokens';
import type {MetricPolarity} from './variance';

/** Default accessible favorable variance hex color. */
export const DEFAULT_FAVORABLE_COLOR = '#1B8A5A';

/** Default accessible unfavorable variance hex color. */
export const DEFAULT_UNFAVORABLE_COLOR = '#D93025';

/** Controls optional shared fields emitted by `createBaseIbcsOptions`. */
export interface BaseIbcsOptionsSettings {
  /** Whether to include `outlier_cap_pct` (omitted on charts without Δ% pins). */
  readonly includeOutlierCap?: boolean;
}

/** Context passed into dynamic option builders and per-plugin filter hooks. */
export interface DynamicOptionsContext {
  readonly config: LookerVisConfig;
  readonly dataset: IbcsDataset;
  readonly dimensions: readonly LookerField[];
  readonly measures: readonly LookerField[];
}

/** Hook allowing each visualization to hide controls irrelevant to current state. */
export type DynamicOptionsFilter = (
  options: LookerVisOptions,
  ctx: DynamicOptionsContext,
) => LookerVisOptions;

/** Returns a string config option with fallback. */
export function getConfigString(
  config: LookerVisConfig,
  key: string,
  fallback: string,
): string {
  const value = config[key];
  return typeof value === 'string' ? value : fallback;
}

/** Returns a color hex string from Looker's `display: 'color'` string or array. */
export function getConfigColor(
  config: LookerVisConfig,
  key: string,
  fallback: string,
): string {
  const value = config[key];
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  if (
    Array.isArray(value) &&
    value.length > 0 &&
    typeof value[0] === 'string' &&
    value[0].trim().length > 0
  ) {
    return value[0].trim();
  }
  return fallback;
}

/** Returns a boolean config option with fallback. */
export function getConfigBoolean(
  config: LookerVisConfig,
  key: string,
  fallback: boolean,
): boolean {
  const value = config[key];
  return typeof value === 'boolean' ? value : fallback;
}

/** Returns a finite numeric config option with fallback. */
export function getConfigNumber(
  config: LookerVisConfig,
  key: string,
  fallback: number,
): number {
  const value = config[key];
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

/** Returns the configured metric polarity (`higher_is_good` or `lower_is_good`). */
export function getMetricPolarity(config: LookerVisConfig): MetricPolarity {
  return getConfigString(config, 'metric_polarity', 'higher_is_good') ===
    'lower_is_good'
    ? 'lower_is_good'
    : 'higher_is_good';
}

/** Returns the configured unit scaling mode. */
export function getUnitScaleMode(config: LookerVisConfig): UnitScaleMode {
  const raw = getConfigString(config, 'unit_scale', 'auto');
  switch (raw) {
    case 'raw':
    case 'thousands':
    case 'millions':
    case 'billions':
      return raw;
    default:
      return 'auto';
  }
}

/** Returns the configured variance color preset. */
export function getVariancePreset(
  config: LookerVisConfig,
): VariancePalettePreset {
  return getConfigString(config, 'variance_palette', 'accessible') ===
    'ibcs_classic'
    ? 'ibcs_classic'
    : 'accessible';
}

/** Resolves the active IBCS palette from Looker config, honoring custom colors. */
export function resolveIbcsPaletteFromConfig(
  config: LookerVisConfig,
): IbcsPalette {
  const paletteMode = getConfigString(config, 'variance_palette', 'accessible');
  if (paletteMode === 'custom') {
    return resolveIbcsPalette({
      preset: 'accessible',
      favorableOverride: getConfigColor(
        config,
        'positive_color',
        DEFAULT_FAVORABLE_COLOR,
      ),
      unfavorableOverride: getConfigColor(
        config,
        'negative_color',
        DEFAULT_UNFAVORABLE_COLOR,
      ),
    });
  }
  return resolveIbcsPalette({preset: getVariancePreset(config)});
}

/**
 * Creates base IBCS Edit-pane options ordered like native Looker charts:
 * `Plot` (first/default) → `Header` → `Values` (with `Data` added dynamically).
 */
export function createBaseIbcsOptions(
  plotOptions: LookerVisOptions = {},
  settings: BaseIbcsOptionsSettings = {},
): LookerVisOptions {
  const includeOutlierCap = settings.includeOutlierCap !== false;
  const options: LookerVisOptions = {
    // --- Section 1: Plot (chart-specific controls first, then comparison rules) ---
    ...plotOptions,
    'comparison_scenario': {
      type: 'string',
      label: 'Compare Against',
      display: 'radio',
      values: [{'Prior Year (PY)': 'PY'}, {'Plan / Budget (PL)': 'PL'}],
      default: 'PY',
      section: 'Plot',
      order: 10,
    },
    'metric_polarity': {
      type: 'string',
      label: 'Favorable Direction',
      display: 'radio',
      values: [
        {'Higher is Better (Revenue, Margin)': 'higher_is_good'},
        {'Lower is Better (Costs, Rebates)': 'lower_is_good'},
      ],
      default: 'higher_is_good',
      section: 'Plot',
      order: 11,
    },
    'inline_style_button': {
      type: 'string',
      label: 'In-Chart Style Button',
      display: 'select',
      values: [
        {'Auto (Explore / Hover on Dashboards)': 'auto'},
        {'Always Visible': 'always'},
        {'Show on Hover Only': 'hover'},
        {'Hidden (re-enable in classic Explore)': 'hidden'},
      ],
      default: 'auto',
      section: 'Plot',
      order: 12,
    },

    // --- Section 2: Header (IBCS 3-Line Title Block) ---
    'show_ibcs_header': {
      type: 'boolean',
      label: 'Show Title Header',
      default: true,
      section: 'Header',
      order: 20,
    },
    'header_org': {
      type: 'string',
      label: 'Subtitle / Context',
      display: 'text',
      placeholder: 'e.g. Global Commercial · FY 26/27',
      default: '',
      section: 'Header',
      order: 21,
    },
    'header_title': {
      type: 'string',
      label: 'Chart Title',
      display: 'text',
      placeholder: 'Auto-generated if blank',
      default: '',
      section: 'Header',
      order: 22,
    },
    'header_message': {
      type: 'string',
      label: 'Key Takeaway Message',
      display: 'text',
      placeholder: 'Auto-summary if blank',
      default: '',
      section: 'Header',
      order: 23,
    },

    // --- Section 3: Values (Scaling, Colors & Axis Bounds) ---
    'unit_scale': {
      type: 'string',
      label: 'Number Scale',
      display: 'select',
      values: [
        {'Auto (k / m / B)': 'auto'},
        {'Exact (No Scaling)': 'raw'},
        {'Thousands (k)': 'thousands'},
        {'Millions (m)': 'millions'},
        {'Billions (B)': 'billions'},
      ],
      default: 'auto',
      display_size: 'half',
      section: 'Values',
      order: 30,
    },
    'custom_unit_label': {
      type: 'string',
      label: 'Unit Label',
      display: 'text',
      placeholder: 'e.g. in mEUR',
      default: '',
      display_size: 'half',
      section: 'Values',
      order: 31,
    },
    'variance_palette': {
      type: 'string',
      label: 'Variance Colors',
      display: 'radio',
      values: [
        {'Accessible Green / Red': 'accessible'},
        {'IBCS Classic Green / Red': 'ibcs_classic'},
        {'Custom Colors': 'custom'},
      ],
      default: 'accessible',
      section: 'Values',
      order: 32,
    },
  };

  if (includeOutlierCap) {
    options['outlier_cap_pct'] = {
      type: 'number',
      label: 'Cap % Variance At (%)',
      display: 'number',
      placeholder: '100',
      default: 100,
      min: 10,
      max: 1000,
      step: 10,
      display_size: 'half',
      section: 'Values',
      order: 35,
    };
  }

  options['manual_max_scale'] = {
    type: 'number',
    label: 'Manual Axis Maximum',
    display: 'number',
    placeholder: '0 = Automatic',
    default: 0,
    min: 0,
    display_size: includeOutlierCap ? 'half' : 'normal',
    section: 'Values',
    order: 36,
  };

  return sortOptionsByOrder(options);
}

/**
 * Generates dynamic scenario & measure options with progressive disclosure for
 * Looker's `registerOptions` event.
 *
 * The returned `signature` hashes only the resulting option schema (never typed
 * text/number values), so editing inputs never re-triggers `registerOptions` or
 * steals focus, while toggles and query changes immediately refresh controls.
 */
export function buildDynamicScenarioOptions(
  baseOptions: LookerVisOptions,
  ctx: DynamicOptionsContext,
  filterOptions?: DynamicOptionsFilter,
): {readonly options: LookerVisOptions; readonly signature: string} {
  const {config, dataset, measures} = ctx;
  const mapping = dataset.mapping;

  let working = cloneOptionsMap(baseOptions);

  // Progressive disclosure: hide header text fields when title header is off.
  if (!getConfigBoolean(config, 'show_ibcs_header', true)) {
    delete working['header_org'];
    delete working['header_title'];
    delete working['header_message'];
  }

  // Progressive disclosure: expose custom favorable/unfavorable color pickers
  // only when the user selects "Custom Colors".
  if (getConfigString(config, 'variance_palette', 'accessible') === 'custom') {
    working['positive_color'] = {
      type: 'string',
      label: 'Favorable Color',
      display: 'color',
      default: DEFAULT_FAVORABLE_COLOR,
      display_size: 'half',
      section: 'Values',
      order: 33,
    };
    working['negative_color'] = {
      type: 'string',
      label: 'Unfavorable Color',
      display: 'color',
      default: DEFAULT_UNFAVORABLE_COLOR,
      display_size: 'half',
      section: 'Values',
      order: 34,
    };
  }

  // --- Section 4: Data (Advanced auto-detected series overrides) ---
  const createCandidateValues = (): LookerVisOptionValue[] => {
    const values: LookerVisOptionValue[] = [
      {'Auto-Detect': '__auto__'},
      {'None (Disabled)': '__none__'},
    ];
    for (const cand of mapping.availableCandidates) {
      values.push({[cand.label]: cand.key});
    }
    return values;
  };

  if (mapping.shape === 'pivoted_scenario' && measures.length > 1) {
    working['measure_field'] = {
      type: 'string',
      label: 'Metric to Plot',
      display: 'select',
      values: measures.map((m) => ({
        [m.label || m.label_short || m.name]: m.name,
      })),
      default: measures[0]?.name ?? '',
      section: 'Data',
      order: 40,
    };
  }

  working['scenario_ac'] = {
    type: 'string',
    label: 'Actuals (AC) Series',
    display: 'select',
    values: createCandidateValues(),
    default: '__auto__',
    display_size: 'half',
    section: 'Data',
    order: 41,
  };
  working['scenario_fc'] = {
    type: 'string',
    label: 'Forecast (FC / rFC) Series',
    display: 'select',
    values: createCandidateValues(),
    default: '__auto__',
    display_size: 'half',
    section: 'Data',
    order: 42,
  };
  working['scenario_pl'] = {
    type: 'string',
    label: 'Plan / Budget (PL) Series',
    display: 'select',
    values: createCandidateValues(),
    default: '__auto__',
    display_size: 'half',
    section: 'Data',
    order: 43,
  };
  working['scenario_py'] = {
    type: 'string',
    label: 'Prior Year (PY) Series',
    display: 'select',
    values: createCandidateValues(),
    default: '__auto__',
    display_size: 'half',
    section: 'Data',
    order: 44,
  };

  if (filterOptions != null) {
    working = filterOptions(working, ctx);
  }

  // Keep Values numeric row tidy: expand to full width when its pair is hidden.
  const hasOutlierCap = working['outlier_cap_pct'] != null;
  const hasManualMax = working['manual_max_scale'] != null;
  if (hasManualMax && !hasOutlierCap) {
    working['manual_max_scale'] = {
      ...working['manual_max_scale'],
      display_size: 'normal',
    };
  } else if (hasOutlierCap && !hasManualMax) {
    working['outlier_cap_pct'] = {
      ...working['outlier_cap_pct'],
      display_size: 'normal',
    };
  }

  const ordered = sortOptionsByOrder(working);
  return {options: ordered, signature: JSON.stringify(ordered)};
}

function cloneOptionsMap(options: LookerVisOptions): LookerVisOptions {
  const copy: LookerVisOptions = {};
  for (const [key, opt] of Object.entries(options)) {
    const cloned: LookerVisOption = {...opt};
    if (opt.values != null) {
      cloned.values = opt.values.map((entry) => ({...entry}));
    }
    copy[key] = cloned;
  }
  return copy;
}

function sortOptionsByOrder(options: LookerVisOptions): LookerVisOptions {
  const entries = Object.entries(options).sort(([, a], [, b]) => {
    const orderA = a.order ?? Number.MAX_SAFE_INTEGER;
    const orderB = b.order ?? Number.MAX_SAFE_INTEGER;
    return orderA - orderB;
  });
  const sorted: LookerVisOptions = {};
  for (const [key, opt] of entries) {
    sorted[key] = opt;
  }
  return sorted;
}
