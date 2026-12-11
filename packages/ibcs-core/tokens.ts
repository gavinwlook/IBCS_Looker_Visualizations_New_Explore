/**
 * @fileoverview Canonical IBCS (International Business Communication Standards)
 * visual design tokens, scenario notation styles, and color presets.
 */

/** Canonical IBCS reporting scenario codes. */
export type IbcsScenarioCode = 'AC' | 'FC' | 'PL' | 'PY';

/** Variance color preset identifiers. */
export type VariancePalettePreset = 'ibcs_classic' | 'accessible';

/** Resolved color palette used across all IBCS custom visualizations. */
export interface IbcsPalette {
  readonly actualFill: string;
  readonly priorYearFill: string;
  readonly planFill: string;
  readonly planStroke: string;
  readonly forecastBg: string;
  readonly forecastStripe: string;
  readonly forecastStroke: string;
  readonly favorable: string;
  readonly unfavorable: string;
  readonly subtotalFill: string;
  readonly neutralConnector: string;
  readonly axisLine: string;
  readonly zeroLine: string;
  readonly dividerLine: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly textMuted: string;
  readonly surfaceBg: string;
  readonly hoverHighlight: string;
  readonly crossfilterDim: string;
  readonly rowStripe: string;
  readonly borderLight: string;
}

/** Options for resolving the active IBCS palette from Looker config. */
export interface PaletteOptions {
  readonly preset?: VariancePalettePreset;
  readonly favorableOverride?: string;
  readonly unfavorableOverride?: string;
}

/** Shared typography and layout geometry tokens (IBCS UNIFY). */
export const IBCS_TYPOGRAPHY = {
  fontFamily:
    "'Google Sans', 'Roboto', -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif",
  titleOrgSize: 12,
  titleWhatSize: 14,
  titleMsgSize: 12,
  labelSize: 11,
  axisSize: 11,
  tableHeaderSize: 11,
  tableCellSize: 12,
} as const;

/** Shared column/bar geometry ratios following IBCS visual proportions. */
export const IBCS_GEOMETRY = {
  /** Primary bar occupies ~60% of band width; reference bar shifts left. */
  primaryWidthRatio: 0.52,
  referenceWidthRatio: 0.46,
  referenceOffsetRatio: 0.14,
  varianceBarWidthRatio: 0.36,
  pinStemWidth: 1.8,
  pinHeadRadius: 3.5,
  outlierTriangleSize: 5.5,
  axisStrokeWidth: 1.5,
  zeroLineStrokeWidth: 1,
  planStrokeWidth: 1.4,
  forecastStrokeWidth: 1.2,
  connectorStrokeWidth: 1,
} as const;

const PRESET_VARIANCE_COLORS: Readonly<
  Record<VariancePalettePreset, {readonly favorable: string; readonly unfavorable: string}>
> = {
  'ibcs_classic': {
    favorable: '#8CB400',
    unfavorable: '#E2001A',
  },
  'accessible': {
    favorable: '#1B8A5A',
    unfavorable: '#D93025',
  },
};

/** Returns a complete IBCS color palette with optional variance overrides. */
export function resolveIbcsPalette(options: PaletteOptions = {}): IbcsPalette {
  const preset = options.preset ?? 'accessible';
  const presetColors = PRESET_VARIANCE_COLORS[preset];
  const favorable = isHexColor(options.favorableOverride)
    ? options.favorableOverride
    : presetColors.favorable;
  const unfavorable = isHexColor(options.unfavorableOverride)
    ? options.unfavorableOverride
    : presetColors.unfavorable;

  return {
    actualFill: '#404040',
    priorYearFill: '#A6A6A6',
    planFill: '#FFFFFF',
    planStroke: '#404040',
    forecastBg: '#FFFFFF',
    forecastStripe: '#404040',
    forecastStroke: '#404040',
    favorable,
    unfavorable,
    subtotalFill: '#404040',
    neutralConnector: '#9AA0A6',
    axisLine: '#404040',
    zeroLine: '#BDBDBD',
    dividerLine: '#757575',
    textPrimary: '#202124',
    textSecondary: '#404040',
    textMuted: '#5F6368',
    surfaceBg: '#FFFFFF',
    hoverHighlight: '#F1F3F4',
    crossfilterDim: '#DEE1E5',
    rowStripe: '#F8F9FA',
    borderLight: '#E0E0E0',
  };
}

function isHexColor(value: string | undefined): value is string {
  return value != null && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value.trim());
}

/** Returns a human-readable scenario display label for IBCS legends. */
export function scenarioDisplayName(
  code: IbcsScenarioCode,
  sourceLabel?: string,
): string {
  if (sourceLabel != null && sourceLabel.trim().length > 0) {
    return sourceLabel.trim();
  }
  switch (code) {
    case 'AC':
      return 'AC';
    case 'FC':
      return 'FC';
    case 'PL':
      return 'PL';
    case 'PY':
      return 'PY';
    default: {
      const exhaustive: never = code;
      return exhaustive;
    }
  }
}
