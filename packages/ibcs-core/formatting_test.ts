import {describe, expect, it} from 'vitest';

import {
  formatCompactPercent,
  formatDeltaWithUnit,
  formatScaledValue,
  formatSignedDelta,
  formatSignedPercent,
  formatTitleUnit,
  formatValueWithUnit,
  resolveUnitScale,
} from './formatting';

describe('ibcs-core formatting', () => {
  it('auto-scales EUR million figures into mEUR header units', () => {
    const unit = resolveUnitScale({
      values: [195_400_000, 210_200_000],
      mode: 'auto',
      measureField: {
        name: 'fin.sum_net_revenue',
        label: 'Net Revenue',
        value_format_name: 'eur_meur_auto',
      },
    });

    expect(unit.divisor).toBe(1e6);
    expect(unit.unitSuffix).toBe('mEUR');
    expect(unit.headerUnitLabel).toBe('in mEUR');
    expect(formatScaledValue(195_400_000, unit)).toBe('195');
    expect(formatSignedDelta(14_800_000, unit)).toBe('+15');
  });

  it('formats percent metrics with percentage-point deltas', () => {
    const unit = resolveUnitScale({
      values: [0.245, 0.22],
      mode: 'auto',
      measureField: {
        name: 'fin.margin_pct',
        label: 'Margin %',
        value_format_name: 'percent_1',
      },
    });

    expect(unit.isPercentMetric).toBe(true);
    expect(formatScaledValue(0.245, unit)).toBe('24.5%');
    expect(formatValueWithUnit(0.245, unit)).toBe('24.5%');
    expect(formatSignedDelta(0.025, unit)).toBe('+2.5pp');
    expect(formatDeltaWithUnit(0.025, unit)).toBe('+2.5pp');
    expect(formatCompactPercent(-4.6)).toBe('-5%');
  });

  it('normalizes rounded negative zeros across scaled values, deltas, and percentages', () => {
    const unit = resolveUnitScale({
      values: [1_360_000_000],
      mode: 'millions',
      measureField: {
        name: 'fin.sum_net_revenue',
        label: 'Net Revenue',
        value_format_name: 'eur_meur_auto',
      },
    });

    expect(formatScaledValue(-40_000, unit)).toBe('0');
    expect(formatSignedDelta(-40_000, unit)).toBe('0');
    expect(formatSignedPercent(-0.004, 1)).toBe('0.0%');
    expect(formatValueWithUnit(1_360_000_000, unit)).toBe('1,360 mEUR');
  });

  it('suppresses duplicate "in %" in chart titles while preserving custom labels', () => {
    const autoPct = resolveUnitScale({
      values: [0.42],
      measureField: {name: 'fin.gm', label: 'Gross Margin %', value_format_name: 'percent_1'},
    });
    expect(formatTitleUnit('Gross Margin %', autoPct)).toBe('');
    expect(formatTitleUnit('Gross Margin', autoPct)).toBe('in %');

    const customPct = resolveUnitScale({
      values: [0.42],
      measureField: {name: 'fin.gm', label: 'Gross Margin %', value_format_name: 'percent_1'},
      customUnitLabel: '(% of Net Sales)',
    });
    expect(formatTitleUnit('Gross Margin %', customPct)).toBe('(% of Net Sales)');
  });
});
