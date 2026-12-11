import {describe, expect, it} from 'vitest';

import {
  buildAccountWaterfall,
  buildVarianceBridge,
  clampPercentOutlier,
  computeVariance,
} from './variance';

describe('ibcs-core variance', () => {
  it('inverts favorability when polarity is lower_is_good', () => {
    const rev = computeVariance(110, 100, 'higher_is_good');
    const costOver = computeVariance(110, 100, 'lower_is_good');
    const costUnder = computeVariance(90, 100, 'lower_is_good');

    expect(rev.deltaAbs).toBe(10);
    expect(rev.deltaPct).toBeCloseTo(10, 5);
    expect(rev.isFavorable).toBe(true);
    expect(costOver.isFavorable).toBe(false);
    expect(costUnder.isFavorable).toBe(true);
  });

  it('clamps extreme relative variances and flags outlier direction', () => {
    const high = clampPercentOutlier(245, 100);
    const low = clampPercentOutlier(-180, 100);
    const normal = clampPercentOutlier(24, 100);

    expect(high).toEqual({
      displayValue: 100,
      isOutlierHigh: true,
      isOutlierLow: false,
    });
    expect(low).toEqual({
      displayValue: -100,
      isOutlierHigh: false,
      isOutlierLow: true,
    });
    expect(normal).toEqual({
      displayValue: 24,
      isOutlierHigh: false,
      isOutlierLow: false,
    });
  });

  it('folds overflow categories into Other in variance bridges', () => {
    const steps = buildVarianceBridge({
      startLabel: 'PY',
      startValue: 100,
      startScenario: 'PY',
      endLabel: 'AC',
      endScenario: 'AC',
      contributions: [
        {label: 'Alpha', delta: 20},
        {label: 'Beta', delta: -12},
        {label: 'Gamma', delta: 5},
        {label: 'Delta', delta: 2},
      ],
      polarity: 'higher_is_good',
      maxCategories: 3,
    });

    expect(steps.map((s) => s.label)).toEqual([
      'PY',
      'Alpha',
      'Beta',
      'Other',
      'AC',
    ]);
    expect(steps[3].value).toBe(7);
    expect(steps[4].value).toBe(115);
  });

  it('inverts positive deduction rows in account waterfalls', () => {
    const steps = buildAccountWaterfall({
      items: [
        {label: 'Gross Revenue', value: 300},
        {label: 'Rebates', value: 30, isDeduction: true},
        {label: 'Cash Discounts', value: 10, isDeduction: true},
        {label: 'Net Revenue', value: 260, isSubtotal: true},
      ],
      polarity: 'higher_is_good',
    });

    expect(steps[0].endY).toBe(300);
    expect(steps[1].value).toBe(-30);
    expect(steps[1].endY).toBe(270);
    expect(steps[2].value).toBe(-10);
    expect(steps[2].endY).toBe(260);
    expect(steps[3].kind).toBe('end');
    expect(steps[3].value).toBe(260);
  });
});
