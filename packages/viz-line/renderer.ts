/**
 * @fileoverview Renderer for the dedicated IBCS Line Chart visualization.
 *
 * Optimized for continuous time-series trends (10+ periods) per IBCS EXPRESS:
 * - Explicit scenario data markers on every point:
 *     AC: solid dark-grey line + solid filled circular markers
 *     FC: dashed dark-grey line + hollow white circular markers
 *     PY: solid light-grey line + solid grey circular markers
 *     PL: dashed dark-grey line + hollow square markers
 * - Optional translucent favorable/unfavorable variance shading between curves
 * - Smart label placement preventing overlap across dense multi-year series
 * - Optional synchronized Δ and Δ% variance tiers
 * - Automatic shared-scale Small Multiples grid when 2 dimensions are present
 */

import {
  clampPercentOutlier,
  createIbcsHeaderElement,
  createVariancePin,
  formatCompactPercent,
  formatScaledValue,
  formatSignedDelta,
  formatSignedPercent,
  formatTitleUnit,
  formatValueWithUnit,
  getConfigBoolean,
  getConfigNumber,
  getConfigString,
  getMetricPolarity,
  getScenarioLabel,
  getUnitScaleMode,
  handleIbcsPointClick,
  htmlEl,
  IBCS_GEOMETRY,
  IBCS_TYPOGRAPHY,
  IbcsTooltip,
  isPointCrossfilterDimmed,
  resolveIbcsPaletteFromConfig,
  resolveUnitScale,
  scaleBand,
  scaleLinear,
  selectCategoryLabelIndices,
  svgEl,
  truncateLabel,
  type IbcsDataPoint,
  type IbcsDataset,
  type IbcsLegendItem,
  type IbcsPalette,
  type IbcsRenderContext,
  type MetricPolarity,
  type TooltipRow,
  type UnitScaleContext,
} from '../ibcs-core/index';

interface GlobalLineScaleBounds {
  readonly minVal: number;
  readonly maxVal: number;
  readonly startAtZero: boolean;
  readonly maxAbsVar: number;
  readonly maxPctVar: number;
}

/** Renders the IBCS Continuous Trend Line Chart (or Small Multiples grid). */
export function renderIbcsLine(ctx: IbcsRenderContext): void {
  const {container, dataset, config, width, height, isPrint, isCrossfilterEnabled} =
    ctx;
  const palette = resolveIbcsPaletteFromConfig(config);
  const polarity = getMetricPolarity(config);
  const showHeader = getConfigBoolean(config, 'show_ibcs_header', true);
  const labelMode = getConfigString(config, 'value_label_mode', 'smart');
  const showShading = getConfigBoolean(config, 'show_variance_shading', true);
  const startAtZero = getConfigBoolean(config, 'start_y_at_zero', true);
  const showAbsTier = getConfigBoolean(config, 'show_abs_variance', false);
  const showPctTier = getConfigBoolean(config, 'show_pct_variance', false);
  const enableSmallMultiples = getConfigBoolean(
    config,
    'enable_small_multiples',
    true,
  );
  const outlierCap = Math.max(10, getConfigNumber(config, 'outlier_cap_pct', 100));
  const manualMax = getConfigNumber(config, 'manual_max_scale', 0);

  const unit = resolveUnitScale({
    values: dataset.allNumericValues,
    mode: getUnitScaleMode(config),
    measureField: dataset.mapping.primaryMeasureField,
    customUnitLabel: getConfigString(config, 'custom_unit_label', ''),
  });

  const cmpCode = dataset.mapping.comparisonRole;
  const cmpLabel = getScenarioLabel(dataset.mapping, cmpCode);
  const acLabel = getScenarioLabel(dataset.mapping, 'AC');
  const fcLabel = getScenarioLabel(dataset.mapping, 'FC');
  const hasComparison = dataset.mapping.comparisonKey != null;
  const useSmallMultiples = enableSmallMultiples && dataset.groups.length > 1;

  // --- Optional 3-Line IBCS Header ---
  let headerHeight = 0;
  if (showHeader) {
    const legendItems: IbcsLegendItem[] = [{scenario: 'AC', label: acLabel}];
    if (dataset.hasForecast) {
      legendItems.push({scenario: 'FC', label: fcLabel});
    }
    if (hasComparison) {
      legendItems.push({scenario: cmpCode, label: cmpLabel});
    }
    const measureLabel =
      dataset.mapping.primaryMeasureField?.label_short ||
      dataset.mapping.primaryMeasureField?.label ||
      'Metric';
    const defaultTitle = [
      measureLabel,
      formatTitleUnit(measureLabel, unit),
      hasComparison
        ? `· ${acLabel}${dataset.hasForecast ? `+${fcLabel}` : ''} vs ${cmpLabel}`
        : '',
      useSmallMultiples ? '(Shared Scale Trends)' : '',
    ]
      .filter((s) => s.length > 0)
      .join(' ');

    const headerEl = createIbcsHeaderElement({
      orgLine: getConfigString(config, 'header_org', ''),
      titleLine: getConfigString(config, 'header_title', '') || defaultTitle,
      messageLine:
        getConfigString(config, 'header_message', '') ||
        buildLineSummary(
          dataset,
          unit,
          polarity,
          useSmallMultiples ? dataset.groups.length : 1,
        ),
      legendItems,
      palette,
    });
    container.appendChild(headerEl);
    headerHeight = headerEl.getBoundingClientRect().height || 58;
  }

  const tooltip = isPrint ? null : new IbcsTooltip(container, palette);
  const bounds = computeGlobalLineBounds(
    dataset.points,
    startAtZero,
    manualMax,
    outlierCap,
  );

  const body = htmlEl('div', {
    style: [
      'flex:1 1 auto;min-height:0;width:100%',
      isPrint ? 'overflow:visible' : 'overflow-y:auto',
      'position:relative',
    ].join(';'),
  });
  container.appendChild(body);

  const availW = Math.max(260, width - 12);
  const availH = Math.max(180, height - headerHeight - 16);

  if (useSmallMultiples) {
    const cols =
      dataset.groups.length >= 3 && availW >= 620
        ? 3
        : dataset.groups.length >= 2 && availW >= 420
          ? 2
          : 1;
    const grid = htmlEl('div', {
      style: `display:grid;grid-template-columns:repeat(${cols},minmax(0,1fr));gap:10px;width:100%;box-sizing:border-box;`,
    });
    body.appendChild(grid);

    const cardW = Math.max(210, Math.floor((availW - (cols - 1) * 10) / cols));
    for (const groupName of dataset.groups) {
      const pts = dataset.points.filter((p) => p.group === groupName);
      const card = htmlEl('div', {
        style: `border:1px solid ${palette.borderLight};border-radius:3px;padding:6px;background:${palette.surfaceBg};min-width:0;`,
      });
      card.appendChild(
        createLineCardHeader(groupName, pts, unit, cmpLabel, palette),
      );
      drawLineSvg({
        host: card,
        points: pts,
        width: cardW - 14,
        height: 195,
        bounds,
        unit,
        palette,
        dataset,
        polarity,
        hasComparison,
        labelMode,
        showShading,
        showAbsTier: false,
        showPctTier: false,
        outlierCap,
        isCrossfilterEnabled,
        tooltip,
        compact: true,
      });
      grid.appendChild(card);
    }
    ctx.reportPrintHeight(body.scrollHeight + headerHeight + 20);
    return;
  }

  drawLineSvg({
    host: body,
    points: dataset.points,
    width: availW,
    height: availH,
    bounds,
    unit,
    palette,
    dataset,
    polarity,
    hasComparison,
    labelMode,
    showShading,
    showAbsTier,
    showPctTier,
    outlierCap,
    isCrossfilterEnabled,
    tooltip,
    compact: false,
  });
  ctx.reportPrintHeight(availH + headerHeight + 18);
}

function computeGlobalLineBounds(
  points: readonly IbcsDataPoint[],
  startAtZero: boolean,
  manualMax: number,
  outlierCap: number,
): GlobalLineScaleBounds {
  let minVal = startAtZero ? 0 : Infinity;
  let maxVal = startAtZero ? 0 : -Infinity;
  let maxAbsVar = 0;
  let maxPctVar = 10;

  for (const pt of points) {
    if (pt.primaryValue != null) {
      minVal = Math.min(minVal, pt.primaryValue);
      maxVal = Math.max(maxVal, pt.primaryValue);
    }
    if (pt.comparisonValue != null) {
      minVal = Math.min(minVal, pt.comparisonValue);
      maxVal = Math.max(maxVal, pt.comparisonValue);
    }
    if (pt.variance.deltaAbs != null) {
      maxAbsVar = Math.max(maxAbsVar, Math.abs(pt.variance.deltaAbs));
    }
    if (pt.variance.deltaPct != null) {
      maxPctVar = Math.max(
        maxPctVar,
        Math.abs(clampPercentOutlier(pt.variance.deltaPct, outlierCap).displayValue),
      );
    }
  }

  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
    minVal = 0;
    maxVal = 1;
  }
  if (manualMax > 0) {
    maxVal = manualMax;
  }
  if (maxVal === minVal) {
    maxVal = minVal + 1;
  }
  if (maxAbsVar === 0) {
    maxAbsVar = 1;
  }
  return {
    minVal,
    maxVal,
    startAtZero: startAtZero || minVal <= 0,
    maxAbsVar,
    maxPctVar,
  };
}

interface DrawLineSvgParams {
  readonly host: HTMLElement;
  readonly points: readonly IbcsDataPoint[];
  readonly width: number;
  readonly height: number;
  readonly bounds: GlobalLineScaleBounds;
  readonly unit: UnitScaleContext;
  readonly palette: IbcsPalette;
  readonly dataset: IbcsDataset;
  readonly polarity: MetricPolarity;
  readonly hasComparison: boolean;
  readonly labelMode: string;
  readonly showShading: boolean;
  readonly showAbsTier: boolean;
  readonly showPctTier: boolean;
  readonly outlierCap: number;
  readonly isCrossfilterEnabled: boolean;
  readonly tooltip: IbcsTooltip | null;
  readonly compact: boolean;
}

function drawLineSvg(params: DrawLineSvgParams): void {
  const {
    host,
    points,
    width,
    height,
    bounds,
    unit,
    palette,
    dataset,
    polarity,
    hasComparison,
    labelMode,
    showShading,
    showAbsTier,
    showPctTier,
    outlierCap,
    isCrossfilterEnabled,
    tooltip,
    compact,
  } = params;

  const svg = svgEl('svg', {
    width,
    height,
    viewBox: `0 0 ${width} ${height}`,
    style: `display:block;font-family:${IBCS_TYPOGRAPHY.fontFamily};user-select:none;`,
    role: 'img',
    'aria-label': 'IBCS Line Chart',
  });
  host.appendChild(svg);

  const cmpCode = dataset.mapping.comparisonRole;
  const cmpLabel = getScenarioLabel(dataset.mapping, cmpCode);
  const acLabel = getScenarioLabel(dataset.mapping, 'AC');
  const fcLabel = getScenarioLabel(dataset.mapping, 'FC');

  const hasFcInPanel = points.some((p) => p.primaryScenario === 'FC');
  let panelFcStart: number | null = null;
  let seenAc = false;
  for (let i = 0; i < points.length; i++) {
    if (points[i].primaryValue != null) {
      if (points[i].primaryScenario === 'AC') {
        seenAc = true;
      } else if (seenAc && panelFcStart == null) {
        panelFcStart = i;
      }
    }
  }

  const marginLeft = compact ? 40 : 54;
  const marginRight = 18;
  const topPad = 14;
  const bottomPad = hasFcInPanel && !compact ? 38 : 24;
  const innerW = Math.max(120, width - marginLeft - marginRight);
  const totalTierH = Math.max(110, height - topPad - bottomPad);

  const effPct = showPctTier && hasComparison && !compact;
  const effAbs = showAbsTier && hasComparison && !compact;
  const pctShare = effPct ? 0.22 : 0;
  const absShare = effAbs ? 0.22 : 0;
  const primShare = 1 - pctShare - absShare;

  const pctH = totalTierH * pctShare;
  const absH = totalTierH * absShare;
  const primH = totalTierH * primShare;

  const pctTop = topPad;
  const absTop = pctTop + pctH;
  const primTop = absTop + absH;

  const xBand = scaleBand<string>()
    .domain(points.map((p) => `${p.index}:${p.category}`))
    .range([marginLeft, marginLeft + innerW])
    .paddingInner(0.08)
    .paddingOuter(0.06);
  const bw = xBand.bandwidth();
  const xTickStride = bw < 36 ? Math.ceil(36 / Math.max(8, bw)) : 1;
  // Long period labels (e.g. `2026-04`) are thinned rather than truncated.
  const xLabels = selectCategoryLabelIndices({
    labels: points.map((p) => p.category),
    bandStep: xBand.step(),
    fontSize: compact ? 9.5 : IBCS_TYPOGRAPHY.axisSize,
    minStride: xTickStride,
    alwaysShowLast: true,
  });

  // Primary Y scale
  const span = Math.max(1e-9, bounds.maxVal - bounds.minVal);
  const domMin = bounds.startAtZero
    ? bounds.minVal < 0
      ? bounds.minVal * 1.12
      : 0
    : bounds.minVal - span * 0.14;
  const domMax = bounds.maxVal + span * 0.16;
  const yPrim = scaleLinear()
    .domain([domMin, domMax])
    .range([primTop + primH - 8, primTop + 18]);
  const yBaseline = bounds.startAtZero ? yPrim(0) : primTop + primH - 8;

  // Variance tier scales
  const yAbs = scaleLinear()
    .domain([-bounds.maxAbsVar * 1.08, bounds.maxAbsVar * 1.08])
    .range([absTop + absH - 14, absTop + 14]);
  const yAbsZero = yAbs(0);

  const yPct = scaleLinear()
    .domain([-bounds.maxPctVar * 1.08, bounds.maxPctVar * 1.08])
    .range([pctTop + pctH - 14, pctTop + 14]);
  const yPctZero = yPct(0);

  // Tier labels & horizontal baselines
  if (effPct) {
    svg.appendChild(
      svgEl(
        'text',
        {
          x: 2,
          y: yPctZero + 4,
          fill: palette.textMuted,
          'font-size': IBCS_TYPOGRAPHY.axisSize,
          'font-weight': 600,
        },
        `Δ${cmpCode}%`,
      ),
    );
    svg.appendChild(
      svgEl('line', {
        x1: marginLeft,
        y1: yPctZero,
        x2: marginLeft + innerW,
        y2: yPctZero,
        stroke: palette.zeroLine,
        'stroke-width': IBCS_GEOMETRY.zeroLineStrokeWidth,
      }),
    );
  }

  if (effAbs) {
    svg.appendChild(
      svgEl(
        'text',
        {
          x: 2,
          y: yAbsZero + 4,
          fill: palette.textMuted,
          'font-size': IBCS_TYPOGRAPHY.axisSize,
          'font-weight': 600,
        },
        `Δ${cmpCode}`,
      ),
    );
    svg.appendChild(
      svgEl('line', {
        x1: marginLeft,
        y1: yAbsZero,
        x2: marginLeft + innerW,
        y2: yAbsZero,
        stroke: palette.zeroLine,
        'stroke-width': IBCS_GEOMETRY.zeroLineStrokeWidth,
      }),
    );
  }

  // Subtle Y guides at round values of the displayed unit (e.g. 50 / 100 / 150).
  const guideValues = computeNiceGuideValues(
    domMin,
    domMax,
    unit.divisor,
    compact ? 2 : 3,
    bounds.startAtZero ? 0 : null,
  );
  for (const val of guideValues) {
    const gy = yPrim(val);
    svg.appendChild(
      svgEl('line', {
        x1: marginLeft,
        y1: gy,
        x2: marginLeft + innerW,
        y2: gy,
        stroke: palette.borderLight,
        'stroke-width': 1,
        'stroke-dasharray': '2,3',
      }),
    );
    svg.appendChild(
      svgEl(
        'text',
        {
          x: marginLeft - 5,
          y: gy + 3,
          'text-anchor': 'end',
          fill: palette.textMuted,
          'font-size': 9.5,
        },
        formatScaledValue(val, unit),
      ),
    );
  }

  // Primary X baseline
  svg.appendChild(
    svgEl('line', {
      x1: marginLeft,
      y1: yBaseline,
      x2: marginLeft + innerW,
      y2: yBaseline,
      stroke: palette.axisLine,
      'stroke-width': IBCS_GEOMETRY.axisStrokeWidth,
    }),
  );

  // Explicit IBCS scale-break indicator when Y-axis does not start at 0
  if (!bounds.startAtZero) {
    const bx = marginLeft;
    const by = yBaseline - 8;
    svg.appendChild(
      svgEl('path', {
        d: `M${bx - 4},${by + 3} L${bx + 4},${by - 1} M${bx - 4},${by + 7} L${bx + 4},${by + 3}`,
        fill: 'none',
        stroke: palette.axisLine,
        'stroke-width': 1.4,
      }),
    );
  }

  // AC | FC vertical cutoff divider
  if (panelFcStart != null && panelFcStart > 0 && panelFcStart < points.length) {
    const prevPt = points[panelFcStart - 1];
    const nextPt = points[panelFcStart];
    const xPrev = (xBand(`${prevPt.index}:${prevPt.category}`) ?? marginLeft) + bw / 2;
    const xNext = (xBand(`${nextPt.index}:${nextPt.category}`) ?? marginLeft) + bw / 2;
    const xSplit = (xPrev + xNext) / 2;
    svg.appendChild(
      svgEl('line', {
        x1: xSplit,
        y1: topPad,
        x2: xSplit,
        y2: height - 4,
        stroke: palette.dividerLine,
        'stroke-width': 1,
        'stroke-dasharray': '3,3',
      }),
    );
    if (!compact) {
      svg.appendChild(
        svgEl(
          'text',
          {
            x: (marginLeft + xSplit) / 2,
            y: height - 5,
            'text-anchor': 'middle',
            fill: palette.textPrimary,
            'font-size': IBCS_TYPOGRAPHY.axisSize,
            'font-weight': 600,
          },
          acLabel,
        ),
      );
      svg.appendChild(
        svgEl(
          'text',
          {
            x: (xSplit + marginLeft + innerW) / 2,
            y: height - 5,
            'text-anchor': 'middle',
            fill: palette.textMuted,
            'font-size': IBCS_TYPOGRAPHY.axisSize,
            'font-style': 'italic',
          },
          fcLabel,
        ),
      );
    }
  }

  // --- Optional Variance Shading Between Primary and Comparison Lines ---
  if (showShading && hasComparison && points.length >= 2) {
    drawVarianceBandShading(svg, points, xBand, bw, yPrim, palette, polarity);
  }

  // --- Polyline Paths (Reference behind, AC & FC in front) ---
  // A period without a value breaks the line: joining its neighbours would
  // silently interpolate data that does not exist.
  type Coord = {readonly x: number; readonly y: number};
  const refRuns: Coord[][] = [[]];
  const acRuns: Coord[][] = [[]];
  const fcRuns: Coord[][] = [[]];
  const endRun = (runs: Coord[][]): void => {
    if (runs[runs.length - 1].length > 0) {
      runs.push([]);
    }
  };
  let prevPrimary: {
    readonly coord: Coord;
    readonly scenario: 'AC' | 'FC';
  } | null = null;

  for (const pt of points) {
    const cx = (xBand(`${pt.index}:${pt.category}`) ?? marginLeft) + bw / 2;
    if (hasComparison && pt.comparisonValue != null) {
      refRuns[refRuns.length - 1].push({x: cx, y: yPrim(pt.comparisonValue)});
    } else {
      endRun(refRuns);
    }
    if (pt.primaryValue == null) {
      endRun(acRuns);
      endRun(fcRuns);
      prevPrimary = null;
      continue;
    }
    const coord: Coord = {x: cx, y: yPrim(pt.primaryValue)};
    if (pt.primaryScenario === 'AC') {
      endRun(fcRuns);
      acRuns[acRuns.length - 1].push(coord);
    } else {
      const fcRun = fcRuns[fcRuns.length - 1];
      // Seamless AC -> FC handoff: the forecast line starts at the last actual.
      if (
        fcRun.length === 0 &&
        prevPrimary != null &&
        prevPrimary.scenario === 'AC'
      ) {
        fcRun.push(prevPrimary.coord);
      }
      endRun(acRuns);
      fcRun.push(coord);
    }
    prevPrimary = {coord, scenario: pt.primaryScenario};
  }

  const toPath = (coords: readonly Coord[]): string =>
    coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(' ');

  for (const run of refRuns) {
    if (run.length < 2) {
      continue;
    }
    svg.appendChild(
      svgEl('path', {
        d: toPath(run),
        fill: 'none',
        stroke: cmpCode === 'PL' ? palette.planStroke : palette.priorYearFill,
        'stroke-width': cmpCode === 'PL' ? 1.5 : 1.8,
        'stroke-dasharray': cmpCode === 'PL' ? '4,3' : 'none',
      }),
    );
  }
  for (const run of acRuns) {
    if (run.length < 2) {
      continue;
    }
    svg.appendChild(
      svgEl('path', {
        d: toPath(run),
        fill: 'none',
        stroke: palette.actualFill,
        'stroke-width': 2.5,
      }),
    );
  }
  for (const run of fcRuns) {
    if (run.length < 2) {
      continue;
    }
    svg.appendChild(
      svgEl('path', {
        d: toPath(run),
        fill: 'none',
        stroke: palette.forecastStroke,
        'stroke-width': 2.2,
        'stroke-dasharray': '5,3',
      }),
    );
  }

  // Decide which point indices display primary value labels
  const labelIndices = selectLabelIndices(points, labelMode, bw, panelFcStart);
  const absBarW = Math.min(18, Math.max(5, bw * 0.34));

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    const x0 = xBand(`${pt.index}:${pt.category}`) ?? marginLeft;
    const cx = x0 + bw / 2;
    const dimmed = isPointCrossfilterDimmed(pt, isCrossfilterEnabled);
    const showXTick = xLabels.visible.has(i);

    const group = svgEl('g', {style: 'cursor:pointer;'});
    const hitRect = svgEl('rect', {
      x: x0,
      y: topPad,
      width: bw,
      height: totalTierH + 18,
      rx: 2,
      fill: 'transparent',
    });
    group.appendChild(hitRect);

    const varColor =
      pt.variance.isFavorable == null
        ? palette.neutralConnector
        : pt.variance.isFavorable
          ? palette.favorable
          : palette.unfavorable;

    // Optional Δ% pin tier
    if (effPct && pt.variance.deltaPct != null) {
      const clamped = clampPercentOutlier(pt.variance.deltaPct, outlierCap);
      const yTip = yPct(clamped.displayValue);
      const isOutlier = clamped.isOutlierHigh || clamped.isOutlierLow;
      group.appendChild(
        createVariancePin({
          orientation: 'vertical',
          baseCoord: yPctZero,
          tipCoord: yTip,
          crossCoord: cx,
          color: dimmed ? palette.crossfilterDim : varColor,
          isOutlier,
          isPositive: clamped.displayValue >= 0,
        }),
      );
      if (showXTick) {
        group.appendChild(
          svgEl(
            'text',
            {
              x: cx,
              y:
                clamped.displayValue >= 0
                  ? yTip - (isOutlier ? 9 : 6)
                  : yTip + (isOutlier ? 16 : 13),
              'text-anchor': 'middle',
              fill: dimmed ? palette.textMuted : varColor,
              'font-size': 10.5,
              'font-weight': 500,
            },
            formatCompactPercent(pt.variance.deltaPct),
          ),
        );
      }
    }

    // Optional Δ absolute variance tier
    if (effAbs && pt.variance.deltaAbs != null) {
      const yVal = yAbs(pt.variance.deltaAbs);
      const barTop = Math.min(yAbsZero, yVal);
      const barH = Math.max(1.5, Math.abs(yVal - yAbsZero));
      group.appendChild(
        svgEl('rect', {
          x: cx - absBarW / 2,
          y: barTop,
          width: absBarW,
          height: barH,
          fill: dimmed ? palette.crossfilterDim : varColor,
        }),
      );
      if (showXTick) {
        group.appendChild(
          svgEl(
            'text',
            {
              x: cx,
              y: pt.variance.deltaAbs >= 0 ? barTop - 4 : barTop + barH + 11,
              'text-anchor': 'middle',
              fill: dimmed ? palette.textMuted : palette.textPrimary,
              'font-size': 10,
            },
            formatSignedDelta(pt.variance.deltaAbs, unit),
          ),
        );
      }
    }

    // Explicit IBCS comparison line marker (square for PL, circle for PY)
    if (hasComparison && pt.comparisonValue != null) {
      const yRef = yPrim(pt.comparisonValue);
      if (cmpCode === 'PL') {
        const size = compact ? 5 : 6;
        group.appendChild(
          svgEl('rect', {
            x: cx - size / 2,
            y: yRef - size / 2,
            width: size,
            height: size,
            fill: palette.planFill,
            stroke: dimmed ? palette.crossfilterDim : palette.planStroke,
            'stroke-width': 1.4,
          }),
        );
      } else {
        group.appendChild(
          svgEl('circle', {
            cx,
            cy: yRef,
            r: compact ? 2.6 : 3.2,
            fill: dimmed ? palette.crossfilterDim : palette.priorYearFill,
            stroke: palette.surfaceBg,
            'stroke-width': 1,
          }),
        );
      }
    }

    // Explicit IBCS primary line marker (solid circle for AC, hollow circle for FC)
    if (pt.primaryValue != null) {
      const yVal = yPrim(pt.primaryValue);
      const isFc = pt.primaryScenario === 'FC';
      group.appendChild(
        svgEl('circle', {
          cx,
          cy: yVal,
          r: compact ? 3.2 : 4,
          fill: dimmed
            ? palette.crossfilterDim
            : isFc
              ? palette.forecastBg
              : palette.actualFill,
          stroke: dimmed
            ? palette.neutralConnector
            : isFc
              ? palette.forecastStroke
              : palette.surfaceBg,
          'stroke-width': isFc ? 1.8 : 1.3,
        }),
      );

      if (labelIndices.has(i)) {
        const placeAbove =
          pt.comparisonValue == null
            ? true
            : pt.primaryValue >= pt.comparisonValue;
        const yLabel = placeAbove ? yVal - 8 : yVal + 15;
        group.appendChild(
          svgEl(
            'text',
            {
              x: cx,
              y: yLabel,
              'text-anchor': 'middle',
              fill: dimmed ? palette.textMuted : palette.textPrimary,
              'font-size': compact ? 9.5 : 10.5,
              'font-weight': 600,
              'paint-order': 'stroke',
              stroke: '#FFFFFF',
              'stroke-width': 3,
              'stroke-linejoin': 'round',
            },
            formatScaledValue(pt.primaryValue, unit),
          ),
        );
      }
    }

    // X-axis period tick
    if (showXTick) {
      group.appendChild(
        svgEl(
          'text',
          {
            x: cx,
            y: primTop + primH + 12,
            'text-anchor': 'middle',
            fill:
              pt.primaryScenario === 'FC'
                ? palette.textMuted
                : palette.textPrimary,
            'font-size': compact ? 9.5 : IBCS_TYPOGRAPHY.axisSize,
            'font-style': pt.primaryScenario === 'FC' ? 'italic' : 'normal',
          },
          truncateLabel(pt.category, xLabels.maxChars),
        ),
      );
    }

    // Tooltip + drill/cross-filter
    if (tooltip != null) {
      group.addEventListener('mouseenter', (ev) => {
        hitRect.setAttribute('fill', palette.hoverHighlight);
        const rows: TooltipRow[] = [];
        const primLabel = getScenarioLabel(dataset.mapping, pt.primaryScenario);
        if (pt.primaryValue != null) {
          rows.push({
            label: primLabel,
            value: formatValueWithUnit(pt.primaryValue, unit),
          });
        }
        if (hasComparison && pt.comparisonValue != null) {
          rows.push({
            label: cmpLabel,
            value: formatValueWithUnit(pt.comparisonValue, unit),
          });
        }
        if (pt.variance.deltaAbs != null) {
          rows.push({
            label: `Δ ${cmpLabel}`,
            value: `${formatSignedDelta(pt.variance.deltaAbs, unit)} (${formatSignedPercent(pt.variance.deltaPct)})`,
            color: varColor,
          });
        }
        const title =
          pt.group != null
            ? `${pt.group} · ${pt.category} (${primLabel})`
            : `${pt.category} (${primLabel})`;
        const hint = isCrossfilterEnabled
          ? 'Click to cross-filter'
          : pt.links.length > 0
            ? 'Click to drill'
            : undefined;
        tooltip.show(ev as MouseEvent, title, rows, hint);
      });
      group.addEventListener('mousemove', (ev) => {
        tooltip.move(ev as MouseEvent);
      });
      group.addEventListener('mouseleave', () => {
        hitRect.setAttribute('fill', 'transparent');
        tooltip.hide();
      });
    }

    group.addEventListener('click', (ev) => {
      handleIbcsPointClick(ev, pt, isCrossfilterEnabled);
    });

    svg.appendChild(group);
  }
}

function drawVarianceBandShading(
  svg: SVGSVGElement,
  points: readonly IbcsDataPoint[],
  xBand: ReturnType<typeof scaleBand<string>>,
  bw: number,
  yPrim: ReturnType<typeof scaleLinear<number, number>>,
  palette: IbcsPalette,
  polarity: MetricPolarity,
): void {
  const shadeGroup = svgEl('g', {opacity: '0.14'});
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (
      a.primaryValue == null ||
      a.comparisonValue == null ||
      b.primaryValue == null ||
      b.comparisonValue == null
    ) {
      continue;
    }
    const x1 = (xBand(`${a.index}:${a.category}`) ?? 0) + bw / 2;
    const x2 = (xBand(`${b.index}:${b.category}`) ?? 0) + bw / 2;
    const yp1 = yPrim(a.primaryValue);
    const yc1 = yPrim(a.comparisonValue);
    const yp2 = yPrim(b.primaryValue);
    const yc2 = yPrim(b.comparisonValue);

    const d1 = a.primaryValue - a.comparisonValue;
    const d2 = b.primaryValue - b.comparisonValue;
    const colorFor = (diff: number): string =>
      (polarity === 'higher_is_good' ? diff >= 0 : diff <= 0)
        ? palette.favorable
        : palette.unfavorable;

    if ((d1 >= 0 && d2 >= 0) || (d1 <= 0 && d2 <= 0)) {
      shadeGroup.appendChild(
        svgEl('polygon', {
          points: `${x1},${yp1} ${x2},${yp2} ${x2},${yc2} ${x1},${yc1}`,
          fill: colorFor(d1 + d2),
        }),
      );
    } else {
      // Lines cross between i and i+1: split polygon cleanly at crossing point.
      const t = Math.abs(d1) / (Math.abs(d1) + Math.abs(d2));
      const xm = x1 + (x2 - x1) * t;
      const ym = yp1 + (yp2 - yp1) * t;
      shadeGroup.appendChild(
        svgEl('polygon', {
          points: `${x1},${yp1} ${xm},${ym} ${x1},${yc1}`,
          fill: colorFor(d1),
        }),
      );
      shadeGroup.appendChild(
        svgEl('polygon', {
          points: `${xm},${ym} ${x2},${yp2} ${x2},${yc2}`,
          fill: colorFor(d2),
        }),
      );
    }
  }
  svg.appendChild(shadeGroup);
}

/**
 * Returns guide-line values that are round numbers in the displayed unit,
 * strictly inside the axis domain and excluding the baseline itself.
 */
function computeNiceGuideValues(
  domMin: number,
  domMax: number,
  unitDivisor: number,
  targetCount: number,
  baselineValue: number | null,
): readonly number[] {
  const divisor = unitDivisor > 0 ? unitDivisor : 1;
  const lo = domMin / divisor;
  const hi = domMax / divisor;
  const span = hi - lo;
  if (!Number.isFinite(span) || span <= 0) {
    return [];
  }
  const rawStep = span / (targetCount + 1);
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const fraction = rawStep / magnitude;
  const step =
    (fraction > 5 ? 10 : fraction > 2 ? 5 : fraction > 1 ? 2 : 1) * magnitude;

  const values: number[] = [];
  const firstIdx = Math.ceil((lo + span * 0.04) / step);
  const lastIdx = Math.floor((hi - span * 0.03) / step);
  for (let k = firstIdx; k <= lastIdx; k++) {
    const scaled = k * step;
    if (
      baselineValue != null &&
      Math.abs(scaled - baselineValue / divisor) < step * 1e-6
    ) {
      continue;
    }
    values.push(scaled * divisor);
  }
  return values;
}

function selectLabelIndices(
  points: readonly IbcsDataPoint[],
  mode: string,
  bw: number,
  fcStart: number | null,
): Set<number> {
  const chosen = new Set<number>();
  if (mode === 'hidden' || points.length === 0) {
    return chosen;
  }
  if (mode === 'all' || bw >= 48) {
    for (let i = 0; i < points.length; i++) {
      chosen.add(i);
    }
    return chosen;
  }

  // Smart mode for dense continuous series (10+ periods):
  // Always label first, last, AC|FC cutoff, global min & max, plus strided points.
  chosen.add(0);
  chosen.add(points.length - 1);
  if (fcStart != null && fcStart > 0) {
    chosen.add(fcStart - 1);
  }
  let minIdx = -1;
  let maxIdx = -1;
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const v = points[i].primaryValue;
    if (v != null) {
      if (v < minVal) {
        minVal = v;
        minIdx = i;
      }
      if (v > maxVal) {
        maxVal = v;
        maxIdx = i;
      }
    }
  }
  if (minIdx >= 0) chosen.add(minIdx);
  if (maxIdx >= 0) chosen.add(maxIdx);

  const stride = Math.max(2, Math.ceil(52 / Math.max(8, bw)));
  for (let i = stride; i < points.length - 1; i += stride) {
    const tooClose = Array.from(chosen).some((idx) => Math.abs(idx - i) < 2);
    if (!tooClose) {
      chosen.add(i);
    }
  }
  return chosen;
}

function createLineCardHeader(
  groupName: string,
  points: readonly IbcsDataPoint[],
  unit: UnitScaleContext,
  cmpLabel: string,
  palette: IbcsPalette,
): HTMLDivElement {
  let latestPrim: number | null = null;
  let latestCmp: number | null = null;
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].primaryValue != null) {
      latestPrim = points[i].primaryValue;
      latestCmp = points[i].comparisonValue;
      break;
    }
  }
  const delta =
    latestPrim != null && latestCmp != null ? latestPrim - latestCmp : null;
  const deltaPct =
    delta != null && latestCmp != null && Math.abs(latestCmp) > 1e-9
      ? (delta / Math.abs(latestCmp)) * 100
      : null;
  const cmpPart =
    delta != null
      ? unit.isPercentMetric
        ? `${formatSignedDelta(delta, unit)} vs ${cmpLabel}`
        : deltaPct != null
          ? `${formatSignedPercent(deltaPct)} vs ${cmpLabel}`
          : null
      : null;

  const bar = htmlEl('div', {
    style: `display:flex;justify-content:space-between;align-items:baseline;gap:6px;border-bottom:1px solid ${palette.borderLight};padding-bottom:3px;margin-bottom:4px;font-family:${IBCS_TYPOGRAPHY.fontFamily};`,
  });
  bar.appendChild(
    htmlEl('span', {
      style: `font-size:12px;font-weight:700;color:${palette.textPrimary};`,
      text: groupName,
    }),
  );
  bar.appendChild(
    htmlEl('span', {
      style: `font-size:11px;color:${palette.textMuted};font-variant-numeric:tabular-nums;`,
      text:
        latestPrim != null
          ? cmpPart != null
            ? `${formatScaledValue(latestPrim, unit)} (${cmpPart})`
            : formatScaledValue(latestPrim, unit)
          : '',
    }),
  );
  return bar;
}

function buildLineSummary(
  dataset: IbcsDataset,
  unit: UnitScaleContext,
  polarity: MetricPolarity,
  panelCount: number,
): string {
  const validPts = dataset.points.filter((p) => p.primaryValue != null);
  if (validPts.length === 0) {
    return 'No numeric periods';
  }
  const first = validPts[0];
  const last = validPts[validPts.length - 1];
  const startVal = first.primaryValue!;
  const endVal = last.primaryValue!;
  const trendDelta = endVal - startVal;
  const trendPct =
    Math.abs(startVal) > 1e-9 ? (trendDelta / Math.abs(startVal)) * 100 : null;

  let favCount = 0;
  let cmpCount = 0;
  for (const pt of validPts) {
    if (pt.variance.isFavorable != null) {
      cmpCount += 1;
      if (pt.variance.isFavorable) {
        favCount += 1;
      }
    }
  }

  // Small multiples: the first and the last point belong to different panels,
  // so a "first → last" trend would compare two unrelated series.
  if (panelCount > 1) {
    const scope = `${panelCount} panels on a shared scale`;
    if (cmpCount === 0) {
      return scope;
    }
    const cmpName = getScenarioLabel(
      dataset.mapping,
      dataset.mapping.comparisonRole,
    );
    const direction = polarity === 'higher_is_good' ? 'above' : 'under';
    return `${scope} · Favorable (${direction} ${cmpName}) in ${favCount}/${cmpCount} periods`;
  }

  let trendPart: string;
  if (validPts.length === 1) {
    trendPart = `${first.category}: ${formatValueWithUnit(startVal, unit)}`;
  } else if (unit.isPercentMetric) {
    trendPart = `${first.category}: ${formatScaledValue(startVal, unit)} → ${last.category}: ${formatScaledValue(endVal, unit)} (${formatSignedDelta(trendDelta, unit)})`;
  } else {
    // A relative change is only meaningful from a positive base to a
    // non-negative end value; otherwise report the absolute change.
    const changeText =
      trendPct != null && startVal > 0 && endVal >= 0
        ? formatSignedPercent(trendPct)
        : formatSignedDelta(trendDelta, unit);
    trendPart = `${first.category}: ${formatScaledValue(startVal, unit)} → ${last.category}: ${formatValueWithUnit(endVal, unit)} (${changeText})`;
  }

  if (cmpCount === 0) {
    return `${trendPart} across ${validPts.length} periods`;
  }
  const cmpLabel = getScenarioLabel(dataset.mapping, dataset.mapping.comparisonRole);
  const word = polarity === 'higher_is_good' ? 'above' : 'under';
  return `${trendPart} · Favorable (${word} ${cmpLabel}) in ${favCount}/${cmpCount} periods`;
}
