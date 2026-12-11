import {describe, expect, it} from 'vitest';

import {scaleBand, scaleLinear} from './d3_adapter';

describe('ibcs-core d3_adapter', () => {
  it('maps values linearly across inverted and negative ranges', () => {
    const y = scaleLinear().domain([-50, 150]).range([200, 0]);

    expect(y(-50)).toBe(200);
    expect(y(0)).toBe(150);
    expect(y(150)).toBe(0);
  });

  it('handles zero-span linear domains without NaN', () => {
    const s = scaleLinear().domain([10, 10]).range([0, 100]);

    expect(s(10)).toBe(50);
  });

  it('computes band positions and bandwidth matching D3 scaleBand', () => {
    const x = scaleBand<string>()
      .domain(['Apr', 'May', 'Jun'])
      .range([0, 300])
      .paddingInner(0.2)
      .paddingOuter(0.1);

    expect(x.step()).toBeCloseTo(100, 5);
    expect(x.bandwidth()).toBeCloseTo(80, 5);
    expect(x('Apr')).toBeCloseTo(10, 5);
    expect(x('May')).toBeCloseTo(110, 5);
    expect(x('Jun')).toBeCloseTo(210, 5);
    expect(x('Unknown')).toBeUndefined();
  });
});
