/**
 * @fileoverview IBCS variance, polarity, outlier clamping, and waterfall bridge
 * calculations shared across all visualization types.
 */

/** Polarity rule defining whether positive deltas are favorable or unfavorable. */
export type MetricPolarity = 'higher_is_good' | 'lower_is_good';

/** Computed absolute and relative variance between primary and comparison. */
export interface VarianceResult {
  readonly deltaAbs: number | null;
  readonly deltaPct: number | null;
  readonly isFavorable: boolean | null;
}

/** Result of clamping a percentage variance against an IBCS outlier cap. */
export interface ClampedPercent {
  readonly displayValue: number;
  readonly isOutlierHigh: boolean;
  readonly isOutlierLow: boolean;
}

/** Step role inside an IBCS waterfall or variance bridge. */
export type WaterfallStepKind = 'start' | 'delta' | 'subtotal' | 'end';

/** Computed geometry row for a waterfall/bridge step. */
export interface WaterfallStep {
  readonly label: string;
  readonly kind: WaterfallStepKind;
  readonly value: number;
  readonly startY: number;
  readonly endY: number;
  readonly isFavorable: boolean | null;
  readonly scenario?: 'AC' | 'FC' | 'PL' | 'PY';
}

/** Computes IBCS absolute variance, relative %, and semantic favorability. */
export function computeVariance(
  primary: number | null,
  comparison: number | null,
  polarity: MetricPolarity,
): VarianceResult {
  if (
    primary == null ||
    comparison == null ||
    !Number.isFinite(primary) ||
    !Number.isFinite(comparison)
  ) {
    return {deltaAbs: null, deltaPct: null, isFavorable: null};
  }

  const deltaAbs = primary - comparison;
  let deltaPct: number | null = null;
  if (Math.abs(comparison) > 1e-9) {
    deltaPct = (deltaAbs / Math.abs(comparison)) * 100;
  }

  let isFavorable: boolean;
  if (polarity === 'higher_is_good') {
    isFavorable = deltaAbs >= 0;
  } else {
    isFavorable = deltaAbs <= 0;
  }

  return {deltaAbs, deltaPct, isFavorable};
}

/** Clamps a percentage value to `[-capPct, +capPct]` and flags outliers. */
export function clampPercentOutlier(
  pctValue: number,
  capPct: number,
): ClampedPercent {
  const safeCap = Math.max(5, Math.abs(capPct));
  if (pctValue > safeCap) {
    return {displayValue: safeCap, isOutlierHigh: true, isOutlierLow: false};
  }
  if (pctValue < -safeCap) {
    return {displayValue: -safeCap, isOutlierHigh: false, isOutlierLow: true};
  }
  return {displayValue: pctValue, isOutlierHigh: false, isOutlierLow: false};
}

/** Input item for constructing a variance bridge from comparison to primary. */
export interface BridgeContribution {
  readonly label: string;
  readonly delta: number;
}

/** Builds IBCS variance bridge steps (Start Ref -> category deltas -> End AC). */
export function buildVarianceBridge(options: {
  readonly startLabel: string;
  readonly startValue: number;
  readonly startScenario: 'PL' | 'PY';
  readonly endLabel: string;
  readonly endScenario: 'AC' | 'FC';
  readonly contributions: readonly BridgeContribution[];
  readonly polarity: MetricPolarity;
  readonly maxCategories?: number;
}): readonly WaterfallStep[] {
  const {
    startLabel,
    startValue,
    startScenario,
    endLabel,
    endScenario,
    contributions,
    polarity,
    maxCategories = 10,
  } = options;

  // Sort contributors by descending absolute magnitude, folding tail into Other.
  const sorted = [...contributions].sort(
    (a, b) => Math.abs(b.delta) - Math.abs(a.delta),
  );
  const kept: BridgeContribution[] = [];
  if (sorted.length > maxCategories && maxCategories >= 2) {
    const visibleCount = maxCategories - 1;
    for (let i = 0; i < visibleCount; i++) {
      kept.push(sorted[i]);
    }
    let otherDelta = 0;
    for (let i = visibleCount; i < sorted.length; i++) {
      otherDelta += sorted[i].delta;
    }
    kept.push({label: 'Other', delta: otherDelta});
  } else {
    kept.push(...sorted);
  }

  const steps: WaterfallStep[] = [
    {
      label: startLabel,
      kind: 'start',
      value: startValue,
      startY: 0,
      endY: startValue,
      isFavorable: null,
      scenario: startScenario,
    },
  ];

  let running = startValue;
  for (const item of kept) {
    const next = running + item.delta;
    const favorable =
      polarity === 'higher_is_good' ? item.delta >= 0 : item.delta <= 0;
    steps.push({
      label: item.label,
      kind: 'delta',
      value: item.delta,
      startY: running,
      endY: next,
      isFavorable: favorable,
    });
    running = next;
  }

  steps.push({
    label: endLabel,
    kind: 'end',
    value: running,
    startY: 0,
    endY: running,
    isFavorable: null,
    scenario: endScenario,
  });

  return steps;
}

/** Input step for a P&L account contribution waterfall (e.g., Gross -> Net). */
export interface AccountWaterfallInput {
  readonly label: string;
  readonly value: number;
  readonly isSubtotal?: boolean;
  readonly isDeduction?: boolean;
}

/** Builds IBCS P&L contribution waterfall steps with subtotals and deductions. */
export function buildAccountWaterfall(options: {
  readonly items: readonly AccountWaterfallInput[];
  readonly polarity: MetricPolarity;
  readonly scenario?: 'AC' | 'FC' | 'PL' | 'PY';
}): readonly WaterfallStep[] {
  const {items, polarity, scenario = 'AC'} = options;
  const steps: WaterfallStep[] = [];
  let running = 0;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const isFirst = i === 0;
    const isLast = i === items.length - 1;

    if (isFirst) {
      running = item.value;
      steps.push({
        label: item.label,
        kind: 'start',
        value: item.value,
        startY: 0,
        endY: item.value,
        isFavorable: null,
        scenario,
      });
      continue;
    }

    if (item.isSubtotal || isLast) {
      const subtotalValue = item.isSubtotal ? item.value : item.value;
      running = subtotalValue;
      steps.push({
        label: item.label,
        kind: isLast ? 'end' : 'subtotal',
        value: subtotalValue,
        startY: 0,
        endY: subtotalValue,
        isFavorable: null,
        scenario,
      });
      continue;
    }

    const signedVal =
      item.isDeduction && item.value > 0 ? -item.value : item.value;
    const next = running + signedVal;
    const favorable =
      polarity === 'higher_is_good' ? signedVal >= 0 : signedVal <= 0;
    steps.push({
      label: item.label,
      kind: 'delta',
      value: signedVal,
      startY: running,
      endY: next,
      isFavorable: favorable,
    });
    running = next;
  }

  return steps;
}
