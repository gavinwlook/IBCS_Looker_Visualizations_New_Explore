import {describe, expect, it} from 'vitest';

import {selectCategoryLabelIndices} from './svg_primitives';

describe('ibcs-core svg_primitives', () => {
  const yearMonths = Array.from(
    {length: 12},
    (_, i) => `2026-${String(i + 1).padStart(2, '0')}`,
  );

  it('keeps every short label when the bands are wide enough', () => {
    const selection = selectCategoryLabelIndices({
      labels: ['Apr', 'May', 'Jun', 'Jul'],
      bandStep: 40,
    });

    expect(selection.stride).toBe(1);
    expect(Array.from(selection.visible)).toEqual([0, 1, 2, 3]);
  });

  it('thins long period labels instead of truncating them', () => {
    // Seven characters at 11px need about 53px: every second 30px band.
    const selection = selectCategoryLabelIndices({
      labels: yearMonths,
      bandStep: 30,
    });

    expect(selection.stride).toBe(2);
    expect(selection.maxChars).toBeGreaterThanOrEqual(7);
    expect(Array.from(selection.visible)).toEqual([0, 2, 4, 6, 8, 10]);
  });

  it('keeps the final label and drops the neighbour it would collide with', () => {
    const selection = selectCategoryLabelIndices({
      labels: yearMonths,
      bandStep: 30,
      alwaysShowLast: true,
    });

    expect(Array.from(selection.visible).sort((a, b) => a - b)).toEqual([
      0, 2, 4, 6, 8, 11,
    ]);
  });

  it('never drops below a stride required by the caller', () => {
    const selection = selectCategoryLabelIndices({
      labels: ['a', 'b', 'c', 'd', 'e', 'f'],
      bandStep: 100,
      minStride: 3,
    });

    expect(Array.from(selection.visible)).toEqual([0, 3]);
  });
});
