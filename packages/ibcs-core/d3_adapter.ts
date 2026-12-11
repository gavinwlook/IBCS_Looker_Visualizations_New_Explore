/**
 * @fileoverview Lightweight D3-compatible scale utilities (`scaleLinear` and
 * `scaleBand`) isolated to a single adapter module.
 *
 * Keeps compiled Looker bundles ultra-compact (~30 KB) with zero external
 * runtime dependencies. Can either remain zero-dependency or be swapped to
 * `export {scaleBand, scaleLinear} from 'd3-scale';` with identical callers.
 */

/** Minimal D3-compatible linear scale interface. */
export interface ScaleLinear<Range = number, Output = Range> {
  (value: number): Output;
  domain(): readonly number[];
  domain(d: readonly number[]): ScaleLinear<Range, Output>;
  range(): readonly Range[];
  range(r: readonly Range[]): ScaleLinear<Range, Output>;
}

/** Minimal D3-compatible band scale interface. */
export interface ScaleBand<Domain extends string = string> {
  (value: Domain): number | undefined;
  domain(): readonly Domain[];
  domain(d: readonly Domain[]): ScaleBand<Domain>;
  range(): readonly [number, number];
  range(r: readonly [number, number]): ScaleBand<Domain>;
  paddingInner(): number;
  paddingInner(p: number): ScaleBand<Domain>;
  paddingOuter(): number;
  paddingOuter(p: number): ScaleBand<Domain>;
  bandwidth(): number;
  step(): number;
}

/** Creates a D3-compatible continuous linear scale mapping domain to range. */
export function scaleLinear<Range = number, Output = Range>(): ScaleLinear<
  Range,
  Output
> {
  let dom: readonly number[] = [0, 1];
  let rng: readonly number[] = [0, 1];

  const scale = ((value: number): number => {
    const d0 = dom[0] ?? 0;
    const d1 = dom[1] ?? 1;
    const r0 = rng[0] ?? 0;
    const r1 = rng[1] ?? 1;
    const span = d1 - d0;
    if (span === 0 || !Number.isFinite(span)) {
      return (r0 + r1) / 2;
    }
    return r0 + ((value - d0) / span) * (r1 - r0);
  }) as unknown as ScaleLinear<Range, Output>;

  scale.domain = ((d?: readonly number[]) => {
    if (d == null) {
      return dom;
    }
    dom = [...d];
    return scale;
  }) as ScaleLinear<Range, Output>['domain'];

  scale.range = ((r?: readonly Range[]) => {
    if (r == null) {
      return rng as unknown as readonly Range[];
    }
    rng = [...(r as unknown as readonly number[])];
    return scale;
  }) as ScaleLinear<Range, Output>['range'];

  return scale;
}

/** Creates a D3-compatible ordinal band scale with inner and outer padding. */
export function scaleBand<Domain extends string = string>(): ScaleBand<Domain> {
  let dom: readonly Domain[] = [];
  let rng: readonly [number, number] = [0, 1];
  let padInner = 0;
  let padOuter = 0;
  let stepSize = 0;
  let bandW = 0;
  let positions = new Map<Domain, number>();

  const rescale = (): void => {
    positions = new Map<Domain, number>();
    const n = dom.length;
    const start = rng[0];
    const stop = rng[1];
    if (n === 0) {
      stepSize = 0;
      bandW = 0;
      return;
    }
    const reverse = stop < start;
    const lo = reverse ? stop : start;
    const hi = reverse ? start : stop;
    const denom = Math.max(1, n - padInner + padOuter * 2);
    stepSize = (hi - lo) / denom;
    bandW = stepSize * (1 - padInner);
    const offset = lo + stepSize * padOuter;
    for (let i = 0; i < n; i++) {
      const idx = reverse ? n - 1 - i : i;
      positions.set(dom[idx], offset + i * stepSize);
    }
  };

  const scale = ((value: Domain): number | undefined => {
    return positions.get(value);
  }) as ScaleBand<Domain>;

  scale.domain = ((d?: readonly Domain[]) => {
    if (d == null) {
      return dom;
    }
    dom = [...d];
    rescale();
    return scale;
  }) as ScaleBand<Domain>['domain'];

  scale.range = ((r?: readonly [number, number]) => {
    if (r == null) {
      return rng;
    }
    rng = [r[0], r[1]];
    rescale();
    return scale;
  }) as ScaleBand<Domain>['range'];

  scale.paddingInner = ((p?: number) => {
    if (p == null) {
      return padInner;
    }
    padInner = Math.max(0, Math.min(1, p));
    rescale();
    return scale;
  }) as ScaleBand<Domain>['paddingInner'];

  scale.paddingOuter = ((p?: number) => {
    if (p == null) {
      return padOuter;
    }
    padOuter = Math.max(0, Math.min(1, p));
    rescale();
    return scale;
  }) as ScaleBand<Domain>['paddingOuter'];

  scale.bandwidth = () => bandW;
  scale.step = () => stepSize;

  rescale();
  return scale;
}
