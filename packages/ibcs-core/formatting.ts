/**
 * @fileoverview IBCS number and unit formatting utilities.
 *
 * Follows the IBCS SIMPLIFY rule: display the scale unit once in the header
 * (e.g. "in mEUR", "in kSU") and keep bar/column direct data labels compact
 * without repeating currency symbols on every mark.
 */

import type {LookerField} from './looker_types';

/** User-selectable numeric display scale mode. */
export type UnitScaleMode = 'auto' | 'raw' | 'thousands' | 'millions' | 'billions';

/** Resolved numeric scaling context applied across an entire visualization. */
export interface UnitScaleContext {
  readonly divisor: number;
  readonly unitSuffix: string;
  readonly headerUnitLabel: string;
  readonly decimals: number;
  readonly isPercentMetric: boolean;
}

/** Options controlling unit scale detection. */
export interface ResolveUnitScaleOptions {
  readonly values: readonly number[];
  readonly mode?: UnitScaleMode;
  readonly measureField?: LookerField;
  readonly customUnitLabel?: string;
  readonly decimalsOverride?: number;
}

/** Detects currency or unit suffix from a Looker measure's metadata. */
export function detectBaseUnit(field: LookerField | undefined): {
  readonly currencyCode: string;
  readonly isPercent: boolean;
  readonly isUnits: boolean;
} {
  if (field == null) {
    return {currencyCode: '', isPercent: false, isUnits: false};
  }
  const fmt = `${field.value_format ?? ''} ${field.value_format_name ?? ''} ${field.label ?? ''}`.toLowerCase();
  if (fmt.includes('percent') || fmt.includes('%')) {
    return {currencyCode: '%', isPercent: true, isUnits: false};
  }
  if (fmt.includes('eur') || fmt.includes('€')) {
    return {currencyCode: 'EUR', isPercent: false, isUnits: false};
  }
  if (fmt.includes('usd') || fmt.includes('$')) {
    return {currencyCode: 'USD', isPercent: false, isUnits: false};
  }
  if (fmt.includes('gbp') || fmt.includes('£')) {
    return {currencyCode: 'GBP', isPercent: false, isUnits: false};
  }
  if (fmt.includes('ksu') || fmt.includes('unit')) {
    return {currencyCode: 'SU', isPercent: false, isUnits: true};
  }
  return {currencyCode: '', isPercent: false, isUnits: false};
}

/** Resolves a consistent IBCS scale divisor and header unit label. */
export function resolveUnitScale(
  options: ResolveUnitScaleOptions,
): UnitScaleContext {
  const {values, mode = 'auto', measureField, customUnitLabel, decimalsOverride} = options;
  const detected = detectBaseUnit(measureField);

  if (detected.isPercent) {
    return {
      divisor: 0.01,
      unitSuffix: '%',
      headerUnitLabel: customUnitLabel?.trim() || 'in %',
      decimals: decimalsOverride ?? 1,
      isPercentMetric: true,
    };
  }

  let maxAbs = 0;
  for (const val of values) {
    if (Number.isFinite(val)) {
      const absVal = Math.abs(val);
      if (absVal > maxAbs) {
        maxAbs = absVal;
      }
    }
  }

  let resolvedMode: Exclude<UnitScaleMode, 'auto'>;
  const fmtHint = `${measureField?.value_format ?? ''} ${measureField?.value_format_name ?? ''}`.toLowerCase();
  if (mode !== 'auto') {
    resolvedMode = mode;
  } else if (fmtHint.includes('meur') && maxAbs >= 1e6 && maxAbs < 1e11) {
    resolvedMode = 'millions';
  } else if (fmtHint.includes('ksu') && maxAbs >= 1e3 && maxAbs < 1e9) {
    resolvedMode = 'thousands';
  } else if (maxAbs >= 1e10) {
    resolvedMode = 'billions';
  } else if (maxAbs >= 1e6) {
    resolvedMode = 'millions';
  } else if (maxAbs >= 1e4) {
    resolvedMode = 'thousands';
  } else {
    resolvedMode = 'raw';
  }

  const divisorMap: Readonly<Record<Exclude<UnitScaleMode, 'auto'>, number>> = {
    'raw': 1,
    'thousands': 1e3,
    'millions': 1e6,
    'billions': 1e9,
  };
  const prefixMap: Readonly<Record<Exclude<UnitScaleMode, 'auto'>, string>> = {
    'raw': '',
    'thousands': 'k',
    'millions': detected.currencyCode === 'EUR' ? 'm' : 'M',
    'billions': 'B',
  };

  const divisor = divisorMap[resolvedMode];
  const prefix = prefixMap[resolvedMode];
  const unitSuffix = `${prefix}${detected.currencyCode}`.trim();

  let headerUnitLabel = customUnitLabel?.trim() ?? '';
  if (headerUnitLabel.length === 0) {
    if (unitSuffix.length > 0) {
      headerUnitLabel = `in ${unitSuffix}`;
    } else if (prefix.length > 0) {
      headerUnitLabel = `in ${prefix}`;
    }
  }

  let decimals = decimalsOverride;
  if (decimals == null) {
    const scaledMax = maxAbs / divisor;
    if (resolvedMode === 'raw' && scaledMax >= 100) {
      decimals = 0;
    } else if (scaledMax >= 100) {
      decimals = 0;
    } else {
      decimals = 1;
    }
  }

  return {
    divisor,
    unitSuffix,
    headerUnitLabel,
    decimals,
    isPercentMetric: false,
  };
}

/**
 * Returns the header unit fragment for a chart title, suppressing redundant
 * `"in %"` when the measure label already contains `"%"` (custom unit labels
 * are always preserved).
 */
export function formatTitleUnit(
  measureLabel: string,
  unit: UnitScaleContext,
): string {
  if (
    unit.isPercentMetric &&
    unit.headerUnitLabel === 'in %' &&
    measureLabel.includes('%')
  ) {
    return '';
  }
  return unit.headerUnitLabel;
}

/** Formats a primary scaled value cleanly for IBCS direct labels. */
export function formatScaledValue(
  rawValue: number | null | undefined,
  unit: UnitScaleContext,
): string {
  if (rawValue == null || !Number.isFinite(rawValue)) {
    return '';
  }
  const scaled = roundForDisplay(rawValue / unit.divisor, unit.decimals);
  const formatted = scaled.toLocaleString('en-US', {
    minimumFractionDigits: unit.decimals,
    maximumFractionDigits: unit.decimals,
  });
  return unit.isPercentMetric ? `${formatted}%` : formatted;
}

/** Formats a scaled value alongside its unit suffix without duplicating `%`. */
export function formatValueWithUnit(
  rawValue: number | null | undefined,
  unit: UnitScaleContext,
): string {
  const base = formatScaledValue(rawValue, unit);
  if (base.length === 0 || unit.isPercentMetric || unit.unitSuffix.length === 0) {
    return base;
  }
  return `${base} ${unit.unitSuffix}`;
}

/** Formats an absolute variance with an explicit leading `+` or `-` sign. */
export function formatSignedDelta(
  rawDelta: number | null | undefined,
  unit: UnitScaleContext,
): string {
  if (rawDelta == null || !Number.isFinite(rawDelta)) {
    return '';
  }
  const scaled = roundForDisplay(rawDelta / unit.divisor, unit.decimals);
  const sign = scaled > 0 ? '+' : '';
  const formatted = scaled.toLocaleString('en-US', {
    minimumFractionDigits: unit.decimals,
    maximumFractionDigits: unit.decimals,
  });
  return unit.isPercentMetric ? `${sign}${formatted}pp` : `${sign}${formatted}`;
}

/** Formats an absolute variance alongside its unit suffix without duplicating `pp`/`%`. */
export function formatDeltaWithUnit(
  rawDelta: number | null | undefined,
  unit: UnitScaleContext,
): string {
  const base = formatSignedDelta(rawDelta, unit);
  if (base.length === 0 || unit.isPercentMetric || unit.unitSuffix.length === 0) {
    return base;
  }
  return `${base} ${unit.unitSuffix}`;
}

/** Formats a relative percentage variance with explicit `+`/`-` sign. */
export function formatSignedPercent(
  pctValue: number | null | undefined,
  decimals = 1,
): string {
  if (pctValue == null || !Number.isFinite(pctValue)) {
    return 'n/a';
  }
  const normalized = roundForDisplay(pctValue, decimals);
  const sign = normalized > 0 ? '+' : '';
  return `${sign}${normalized.toFixed(decimals)}%`;
}

/** Formats a compact integer percentage for dense pin charts (`+12%`, `-4%`). */
export function formatCompactPercent(pctValue: number | null | undefined): string {
  if (pctValue == null || !Number.isFinite(pctValue)) {
    return '';
  }
  const rounded = normalizeNegativeZero(Math.round(pctValue));
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded}%`;
}

function roundForDisplay(val: number, decimals: number): number {
  const factor = Math.pow(10, Math.max(0, decimals));
  return normalizeNegativeZero(Math.round(val * factor) / factor);
}

function normalizeNegativeZero(val: number): number {
  return Object.is(val, -0) || Math.abs(val) < 1e-12 ? 0 : val;
}
