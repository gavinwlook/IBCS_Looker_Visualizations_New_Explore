/**
 * @fileoverview Renderer for the IBCS Pin / Lollipop Variance visualization.
 *
 * Implements dedicated IBCS relative (`Δ%`) and absolute (`Δ`) pin/lollipop
 * charts in both orientations:
 * - Vertical pins along a horizontal time axis (for months, quarters, years)
 * - Horizontal pins along a vertical structural category axis (for products,
 *   regions, business units), with automatic shared-scale Small Multiples when
 *   a 2nd dimension is present.
 *
 * Extreme relative variances beyond `outlier_cap_pct` are clamped with crisp
 * directional IBCS outlier arrowheads so normal variances stay legible.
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
  type LookerVisConfig,
  type MetricPolarity,
  type TooltipRow,
  type UnitScaleContext,
} from '../ibcs-core/index';

const MONTH_OR_TIME_TOKEN =
  /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|q[1-4]|fy\s?\d{2,4}|20\d{2}|19\d{2}|\d{4}-\d{2}|w\d{1,2})\b/i;

/** Infers vertical (time-series) vs horizontal (structural) orientation. */
export function resolvePinOrientation(
  config: LookerVisConfig,
  dataset: IbcsDataset,
): 'horizontal' | 'vertical' {
  const pref = getConfigString(config, 'orientation', 'auto');
  if (pref === 'horizontal' || pref === 'vertical') {
    return pref;
  }
  const primaryDim = dataset.dimensions[0];
  const dimMeta = `${primaryDim?.type ?? ''} ${primaryDim?.name ?? ''} ${primaryDim?.label ?? ''}`.toLowerCase();
  if (
    /\b(date|time|month|quarter|year|week|fiscal|period)\b/.test(dimMeta)
  ) {
    return 'vertical';
  }
  if (dataset.points.length >= 3) {
    let timeMatches = 0;
    for (const pt of dataset.points) {
      if (MONTH_OR_TIME_TOKEN.test(pt.category.trim())) {
        timeMatches += 1;
      }
    }
    if (timeMatches / dataset.points.length >= 0.6) {
      return 'vertical';
    }
  }
  return 'horizontal';
}

interface PinDomainBounds {
  readonly maxAbs: number;
  readonly isPercentMode: boolean;
  readonly hasComparison: boolean;
  /** Plain-value mode (no comparison) with at least one negative value. */
  readonly hasNegativeValues: boolean;
}

/** Renders the IBCS Pin / Lollipop Variance visualization. */
export function renderPinChart(ctx: IbcsRenderContext): void {
  const {container, dataset, config, width, height, isPrint, isCrossfilterEnabled} =
    ctx;
  const palette = resolveIbcsPaletteFromConfig(config);
  const polarity = getMetricPolarity(config);
  const showHeader = getConfigBoolean(config, 'show_ibcs_header', true);
  const pinMetric = getConfigString(config, 'pin_metric', 'pct') === 'abs'
    ? 'abs'
    : 'pct';
  const orientation = resolvePinOrientation(config, dataset);
  const sortMode = getConfigString(config, 'sort_order', 'variance_pct_desc');
  const showContextValues = getConfigBoolean(config, 'show_context_values', true);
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
  const isPercentMode = pinMetric === 'pct' && hasComparison;
  const useSmallMultiples =
    enableSmallMultiples && dataset.groups.length > 1;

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
    const rawShort = dataset.mapping.primaryMeasureField?.label_short ?? '';
    const rawFull = dataset.mapping.primaryMeasureField?.label ?? '';
    const isShortScenario = /^(ac|act|fc|rfc|fct|pl|py|ly)$/i.test(rawShort.trim());
    const measureLabel =
      (isShortScenario
        ? rawFull.replace(/\b(AC|ACT|FC|rFC|FCT|PL|PY|LY)\b/gi, '').trim()
        : rawShort) ||
      rawFull ||
      'Metric';
    const titleUnit = formatTitleUnit(measureLabel, unit);
    const metricDescriptor = hasComparison
      ? isPercentMode
        ? `Δ${cmpLabel}%`
        : `Δ${cmpLabel} ${titleUnit}`.trim()
      : `${measureLabel} ${titleUnit}`.trim();
    const defaultTitle = [
      hasComparison ? `${measureLabel} · ${metricDescriptor}` : metricDescriptor,
      useSmallMultiples ? '(Shared Scale Small Multiples)' : '',
    ]
      .filter((s) => s.length > 0)
      .join(' ');

    const headerEl = createIbcsHeaderElement({
      orgLine: getConfigString(config, 'header_org', ''),
      titleLine: getConfigString(config, 'header_title', '') || defaultTitle,
      messageLine:
        getConfigString(config, 'header_message', '') ||
        buildPinSummary(dataset, unit, polarity, hasComparison),
      legendItems,
      palette,
    });
    container.appendChild(headerEl);
    headerHeight = headerEl.getBoundingClientRect().height || 58;
  }

  const tooltip = isPrint ? null : new IbcsTooltip(container, palette);
  const bounds = computeGlobalPinBounds(
    dataset.points,
    isPercentMode,
    hasComparison,
    outlierCap,
    manualMax,
  );

  const body = htmlEl('div', {
    style: [
      'flex:1 1 auto;min-height:0;width:100%',
      isPrint ? 'overflow:visible' : 'overflow-y:auto',
      'position:relative',
    ].join(';'),
  });
  container.appendChild(body);

  const availW = Math.max(260, width - 14);
  const availH = Math.max(170, height - headerHeight - 16);

  if (useSmallMultiples) {
    const orderedGroups = sortGroupsForPins(
      dataset.groups,
      dataset.points,
      orientation === 'vertical' ? 'query_order' : sortMode,
      unit.isPercentMetric,
    );
    const cols =
      orderedGroups.length >= 3 && availW >= 620
        ? 3
        : orderedGroups.length >= 2 && availW >= 420
          ? 2
          : 1;
    const grid = htmlEl('div', {
      style: `display:grid;grid-template-columns:repeat(${cols},minmax(0,1fr));gap:10px;width:100%;box-sizing:border-box;`,
    });
    body.appendChild(grid);

    const cardW = Math.max(200, Math.floor((availW - (cols - 1) * 10) / cols));
    for (const groupName of orderedGroups) {
      const rawPts = dataset.points.filter((p) => p.group === groupName);
      const pts =
        orientation === 'vertical'
          ? rawPts
          : sortPointsForPins(rawPts, sortMode, polarity);

      const card = htmlEl('div', {
        style: `border:1px solid ${palette.borderLight};border-radius:3px;padding:6px;background:${palette.surfaceBg};min-width:0;`,
      });
      card.appendChild(
        createGroupCardHeader(groupName, pts, unit, cmpLabel, palette),
      );

      if (orientation === 'vertical') {
        drawVerticalPins({
          host: card,
          points: pts,
          width: cardW - 14,
          height: 185,
          bounds,
          unit,
          palette,
          dataset,
          outlierCap,
          isCrossfilterEnabled,
          tooltip,
          compact: true,
        });
      } else {
        const panelH = Math.max(130, pts.length * 28 + 30);
        drawHorizontalPins({
          host: card,
          points: pts,
          width: cardW - 14,
          height: panelH,
          bounds,
          unit,
          palette,
          dataset,
          outlierCap,
          showContextValues: showContextValues && cardW >= 320,
          isCrossfilterEnabled,
          tooltip,
        });
      }
      grid.appendChild(card);
    }
    ctx.reportPrintHeight(body.scrollHeight + headerHeight + 20);
    return;
  }

  if (orientation === 'vertical') {
    drawVerticalPins({
      host: body,
      points: dataset.points,
      width: availW,
      height: availH,
      bounds,
      unit,
      palette,
      dataset,
      outlierCap,
      isCrossfilterEnabled,
      tooltip,
      compact: false,
    });
    ctx.reportPrintHeight(availH + headerHeight + 18);
  } else {
    const sorted = sortPointsForPins(dataset.points, sortMode, polarity);
    const singleH = Math.max(availH, sorted.length * 30 + 34);
    drawHorizontalPins({
      host: body,
      points: sorted,
      width: availW,
      height: singleH,
      bounds,
      unit,
      palette,
      dataset,
      outlierCap,
      showContextValues,
      isCrossfilterEnabled,
      tooltip,
    });
    ctx.reportPrintHeight(singleH + headerHeight + 18);
  }
}

function computeGlobalPinBounds(
  points: readonly IbcsDataPoint[],
  isPercentMode: boolean,
  hasComparison: boolean,
  outlierCap: number,
  manualMax: number,
): PinDomainBounds {
  let maxAbs = 0;
  let hasNegativeValues = false;
  for (const pt of points) {
    if (isPercentMode) {
      if (pt.variance.deltaPct != null) {
        maxAbs = Math.max(
          maxAbs,
          Math.abs(clampPercentOutlier(pt.variance.deltaPct, outlierCap).displayValue),
        );
      }
    } else if (hasComparison) {
      if (pt.variance.deltaAbs != null) {
        maxAbs = Math.max(maxAbs, Math.abs(pt.variance.deltaAbs));
      }
    } else if (pt.primaryValue != null) {
      maxAbs = Math.max(maxAbs, Math.abs(pt.primaryValue));
      if (pt.primaryValue < 0) {
        hasNegativeValues = true;
      }
    }
  }
  if (!isPercentMode && manualMax > 0) {
    maxAbs = manualMax;
  }
  if (isPercentMode) {
    maxAbs = Math.max(10, maxAbs);
  } else if (maxAbs === 0) {
    maxAbs = 1;
  }
  return {maxAbs, isPercentMode, hasComparison, hasNegativeValues};
}

interface VerticalPinDrawParams {
  readonly host: HTMLElement;
  readonly points: readonly IbcsDataPoint[];
  readonly width: number;
  readonly height: number;
  readonly bounds: PinDomainBounds;
  readonly unit: UnitScaleContext;
  readonly palette: IbcsPalette;
  readonly dataset: IbcsDataset;
  readonly outlierCap: number;
  readonly isCrossfilterEnabled: boolean;
  readonly tooltip: IbcsTooltip | null;
  readonly compact: boolean;
}

function drawVerticalPins(params: VerticalPinDrawParams): void {
  const {
    host,
    points,
    width,
    height,
    bounds,
    unit,
    palette,
    dataset,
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
    'aria-label': 'IBCS Vertical Pin Variance Chart',
  });
  host.appendChild(svg);

  const cmpCode = dataset.mapping.comparisonRole;
  const cmpLabel = getScenarioLabel(dataset.mapping, cmpCode);
  const acLabel = getScenarioLabel(dataset.mapping, 'AC');
  const fcLabel = getScenarioLabel(dataset.mapping, 'FC');

  const marginLeft = compact ? 38 : 54;
  const marginRight = 14;
  const marginTop = 24;
  const marginBottom = dataset.hasForecast ? 40 : 26;
  const plotW = Math.max(120, width - marginLeft - marginRight);
  const plotH = Math.max(90, height - marginTop - marginBottom);

  const xBand = scaleBand<string>()
    .domain(points.map((p) => `${p.index}:${p.category}`))
    .range([marginLeft, marginLeft + plotW])
    .paddingInner(0.18)
    .paddingOuter(0.1);
  const bw = xBand.bandwidth();
  const labelStride = bw < 36 ? Math.ceil(36 / Math.max(10, bw)) : 1;
  // Long period labels (e.g. `2026-04`) are thinned rather than truncated.
  const categoryLabels = selectCategoryLabelIndices({
    labels: points.map((p) => p.category),
    bandStep: xBand.step(),
    fontSize: compact ? 10 : IBCS_TYPOGRAPHY.axisSize,
    minStride: labelStride,
  });
  // Variances are centered on zero; plain values only need the negative half
  // of the axis when a negative value is actually present.
  const isSymmetric = bounds.hasComparison || bounds.hasNegativeValues;

  const domainMax = bounds.maxAbs * 1.18;
  const yScale = scaleLinear()
    .domain(isSymmetric ? [-domainMax, domainMax] : [0, domainMax])
    .range([marginTop + plotH, marginTop]);
  const yZero = yScale(0);

  // Axis title on left
  const axisTitle = bounds.hasComparison
    ? bounds.isPercentMode
      ? `Δ${cmpCode}%`
      : `Δ${cmpCode}`
    : acLabel;
  svg.appendChild(
    svgEl(
      'text',
      {
        x: 2,
        y: yZero + 4,
        fill: palette.textMuted,
        'font-size': IBCS_TYPOGRAPHY.axisSize,
        'font-weight': 600,
      },
      axisTitle,
    ),
  );

  // Subtle horizontal reference guides at +/- 50% of maxAbs
  const guideStep = niceGuideValue(bounds.maxAbs);
  if (guideStep > 0 && guideStep < bounds.maxAbs * 0.95) {
    const guideVals = isSymmetric ? [-guideStep, guideStep] : [guideStep];
    for (const gv of guideVals) {
      const gy = yScale(gv);
      svg.appendChild(
        svgEl('line', {
          x1: marginLeft,
          y1: gy,
          x2: marginLeft + plotW,
          y2: gy,
          stroke: palette.borderLight,
          'stroke-width': 1,
          'stroke-dasharray': '2,3',
        }),
      );
      const guideTxt = bounds.isPercentMode
        ? formatCompactPercent(gv)
        : bounds.hasComparison
          ? formatSignedDelta(gv, unit)
          : formatScaledValue(gv, unit);
      svg.appendChild(
        svgEl(
          'text',
          {
            x: marginLeft - 4,
            y: gy + 3,
            'text-anchor': 'end',
            fill: palette.textMuted,
            'font-size': 9.5,
          },
          guideTxt,
        ),
      );
    }
  }

  // Zero baseline
  svg.appendChild(
    svgEl('line', {
      x1: marginLeft,
      y1: yZero,
      x2: marginLeft + plotW,
      y2: yZero,
      stroke: palette.axisLine,
      'stroke-width': IBCS_GEOMETRY.axisStrokeWidth,
    }),
  );

  // AC | FC vertical cutoff divider
  if (
    !compact &&
    dataset.forecastStartIndex != null &&
    dataset.forecastStartIndex > 0 &&
    dataset.forecastStartIndex < points.length
  ) {
    const prevPt = points[dataset.forecastStartIndex - 1];
    const nextPt = points[dataset.forecastStartIndex];
    const xPrevEnd = (xBand(`${prevPt.index}:${prevPt.category}`) ?? marginLeft) + bw;
    const xNextStart = xBand(`${nextPt.index}:${nextPt.category}`) ?? xPrevEnd;
    const xSplit = (xPrevEnd + xNextStart) / 2;
    svg.appendChild(
      svgEl('line', {
        x1: xSplit,
        y1: marginTop - 6,
        x2: xSplit,
        y2: height - 4,
        stroke: palette.dividerLine,
        'stroke-width': 1,
        'stroke-dasharray': '3,3',
      }),
    );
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
          x: (xSplit + marginLeft + plotW) / 2,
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

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    const x0 = xBand(`${pt.index}:${pt.category}`) ?? marginLeft;
    const cx = x0 + bw / 2;
    const dimmed = isPointCrossfilterDimmed(pt, isCrossfilterEnabled);
    const showLabel = i % labelStride === 0;

    const group = svgEl('g', {style: 'cursor:pointer;'});
    const hitRect = svgEl('rect', {
      x: x0,
      y: marginTop - 4,
      width: bw,
      height: plotH + 22,
      rx: 2,
      fill: 'transparent',
    });
    group.appendChild(hitRect);

    const varColor = !bounds.hasComparison
      ? palette.actualFill
      : pt.variance.isFavorable == null
        ? palette.neutralConnector
        : pt.variance.isFavorable
          ? palette.favorable
          : palette.unfavorable;

    const pinInfo = resolvePointPinValue(pt, bounds, outlierCap, unit);
    if (pinInfo != null) {
      const yTip = yScale(pinInfo.plotValue);
      group.appendChild(
        createVariancePin({
          orientation: 'vertical',
          baseCoord: yZero,
          tipCoord: yTip,
          crossCoord: cx,
          color: dimmed ? palette.crossfilterDim : varColor,
          isOutlier: pinInfo.isOutlier,
          isPositive: pinInfo.plotValue >= 0,
        }),
      );
      if (showLabel) {
        const yText =
          pinInfo.plotValue >= 0
            ? yTip - (pinInfo.isOutlier ? 10 : 7)
            : yTip + (pinInfo.isOutlier ? 17 : 14);
        group.appendChild(
          svgEl(
            'text',
            {
              x: cx,
              y: yText,
              'text-anchor': 'middle',
              fill: dimmed ? palette.textMuted : varColor,
              'font-size': compact ? 10 : IBCS_TYPOGRAPHY.labelSize,
              'font-weight': 600,
            },
            pinInfo.labelText,
          ),
        );
      }
    }

    if (categoryLabels.visible.has(i)) {
      group.appendChild(
        svgEl(
          'text',
          {
            x: cx,
            y: marginTop + plotH + 14,
            'text-anchor': 'middle',
            fill: pt.primaryScenario === 'FC' ? palette.textMuted : palette.textPrimary,
            'font-size': compact ? 10 : IBCS_TYPOGRAPHY.axisSize,
            'font-style': pt.primaryScenario === 'FC' ? 'italic' : 'normal',
          },
          truncateLabel(pt.category, categoryLabels.maxChars),
        ),
      );
    }

    attachPinInteractivity({
      group,
      hitRect,
      pt,
      varColor,
      palette,
      dataset,
      unit,
      cmpLabel,
      hasComparison: bounds.hasComparison,
      isCrossfilterEnabled,
      tooltip,
    });

    svg.appendChild(group);
  }
}

interface HorizontalPinDrawParams {
  readonly host: HTMLElement;
  readonly points: readonly IbcsDataPoint[];
  readonly width: number;
  readonly height: number;
  readonly bounds: PinDomainBounds;
  readonly unit: UnitScaleContext;
  readonly palette: IbcsPalette;
  readonly dataset: IbcsDataset;
  readonly outlierCap: number;
  readonly showContextValues: boolean;
  readonly isCrossfilterEnabled: boolean;
  readonly tooltip: IbcsTooltip | null;
}

function drawHorizontalPins(params: HorizontalPinDrawParams): void {
  const {
    host,
    points,
    width,
    height,
    bounds,
    unit,
    palette,
    dataset,
    outlierCap,
    showContextValues,
    isCrossfilterEnabled,
    tooltip,
  } = params;

  const svg = svgEl('svg', {
    width,
    height,
    viewBox: `0 0 ${width} ${height}`,
    style: `display:block;font-family:${IBCS_TYPOGRAPHY.fontFamily};user-select:none;`,
    role: 'img',
    'aria-label': 'IBCS Horizontal Pin Variance Chart',
  });
  host.appendChild(svg);

  const cmpCode = dataset.mapping.comparisonRole;
  const cmpLabel = getScenarioLabel(dataset.mapping, cmpCode);
  const acLabel = getScenarioLabel(dataset.mapping, 'AC');

  const topPad = 24;
  const bottomPad = 10;
  const plotH = Math.max(60, height - topPad - bottomPad);
  const labelColW = Math.min(170, Math.max(84, Math.round(width * 0.28)));
  // Without a comparison the pin label already states the value, so the
  // context column would only repeat it.
  const contextColW =
    showContextValues && bounds.hasComparison && width >= 360
      ? Math.min(115, Math.round(width * 0.18))
      : 0;
  const pinLeft = labelColW + contextColW + 10;
  const pinW = Math.max(120, width - pinLeft - 14);

  const yBand = scaleBand<string>()
    .domain(points.map((p) => `${p.index}:${p.category}`))
    .range([topPad, topPad + plotH])
    .paddingInner(0.22)
    .paddingOuter(0.12);
  const bw = yBand.bandwidth();

  const isSymmetric = bounds.hasComparison || bounds.hasNegativeValues;
  const domainMax = bounds.maxAbs * 1.22;
  const xScale = scaleLinear()
    .domain(isSymmetric ? [-domainMax, domainMax] : [0, domainMax])
    .range(
      isSymmetric
        ? [pinLeft + 44, pinLeft + pinW - 44]
        : [pinLeft + 4, pinLeft + pinW - 48],
    );
  const xZero = xScale(0);

  // Column headers
  svg.appendChild(
    svgEl(
      'text',
      {
        x: labelColW - 6,
        y: 14,
        'text-anchor': 'end',
        fill: palette.textMuted,
        'font-size': IBCS_TYPOGRAPHY.axisSize,
        'font-weight': 600,
      },
      dataset.dimensions[0]?.label_short ||
        dataset.dimensions[0]?.label ||
        'Category',
    ),
  );
  if (contextColW > 0) {
    svg.appendChild(
      svgEl(
        'text',
        {
          x: labelColW + contextColW - 4,
          y: 14,
          'text-anchor': 'end',
          fill: palette.textMuted,
          'font-size': IBCS_TYPOGRAPHY.axisSize,
          'font-weight': 600,
        },
        bounds.hasComparison ? `${acLabel} / ${cmpLabel}` : acLabel,
      ),
    );
  }
  const pinHeader = bounds.hasComparison
    ? bounds.isPercentMode
      ? `Δ${cmpCode}%`
      : `Δ${cmpCode}${unit.unitSuffix ? ` (${unit.unitSuffix})` : ''}`
    : `${acLabel}${unit.unitSuffix ? ` (${unit.unitSuffix})` : ''}`;
  svg.appendChild(
    svgEl(
      'text',
      {
        x: xZero,
        y: 14,
        'text-anchor': isSymmetric ? 'middle' : 'start',
        fill: palette.textMuted,
        'font-size': IBCS_TYPOGRAPHY.axisSize,
        'font-weight': 600,
      },
      pinHeader,
    ),
  );

  // Subtle vertical reference guides
  const guideStep = niceGuideValue(bounds.maxAbs);
  if (guideStep > 0 && guideStep < bounds.maxAbs * 0.95) {
    const guideVals = isSymmetric ? [-guideStep, guideStep] : [guideStep];
    for (const gv of guideVals) {
      const gx = xScale(gv);
      svg.appendChild(
        svgEl('line', {
          x1: gx,
          y1: topPad,
          x2: gx,
          y2: topPad + plotH,
          stroke: palette.borderLight,
          'stroke-width': 1,
          'stroke-dasharray': '2,3',
        }),
      );
    }
  }

  // Zero axis line
  svg.appendChild(
    svgEl('line', {
      x1: xZero,
      y1: topPad,
      x2: xZero,
      y2: topPad + plotH,
      stroke: palette.axisLine,
      'stroke-width': IBCS_GEOMETRY.axisStrokeWidth,
    }),
  );

  const maxChars = Math.max(8, Math.floor(labelColW / 6.8));

  for (const pt of points) {
    const y0 = yBand(`${pt.index}:${pt.category}`) ?? topPad;
    const cy = y0 + bw / 2;
    const dimmed = isPointCrossfilterDimmed(pt, isCrossfilterEnabled);

    const group = svgEl('g', {style: 'cursor:pointer;'});
    const hitRect = svgEl('rect', {
      x: 0,
      y: y0 - 2,
      width,
      height: bw + 4,
      rx: 2,
      fill: 'transparent',
    });
    group.appendChild(hitRect);

    // Subtle row hairline
    group.appendChild(
      svgEl('line', {
        x1: 0,
        y1: y0 + bw + 2,
        x2: width,
        y2: y0 + bw + 2,
        stroke: palette.rowStripe,
        'stroke-width': 1,
      }),
    );

    // Category label
    group.appendChild(
      svgEl(
        'text',
        {
          x: labelColW - 6,
          y: cy + 4,
          'text-anchor': 'end',
          fill: dimmed ? palette.textMuted : palette.textPrimary,
          'font-size': IBCS_TYPOGRAPHY.axisSize,
          'font-weight': 500,
        },
        truncateLabel(pt.category, maxChars),
      ),
    );

    // Optional compact AC / Ref context values
    if (contextColW > 0) {
      const primStr = formatScaledValue(pt.primaryValue, unit);
      const cmpStr = formatScaledValue(pt.comparisonValue, unit);
      const ctxStr =
        bounds.hasComparison && cmpStr.length > 0
          ? `${primStr} / ${cmpStr}`
          : primStr;
      group.appendChild(
        svgEl(
          'text',
          {
            x: labelColW + contextColW - 4,
            y: cy + 4,
            'text-anchor': 'end',
            fill: palette.textMuted,
            'font-size': 10.5,
            style: 'font-variant-numeric:tabular-nums;',
          },
          ctxStr,
        ),
      );
    }

    const varColor = !bounds.hasComparison
      ? palette.actualFill
      : pt.variance.isFavorable == null
        ? palette.neutralConnector
        : pt.variance.isFavorable
          ? palette.favorable
          : palette.unfavorable;

    const pinInfo = resolvePointPinValue(pt, bounds, outlierCap, unit);
    if (pinInfo != null) {
      const xTip = xScale(pinInfo.plotValue);
      const isRight = pinInfo.plotValue >= 0;
      group.appendChild(
        createVariancePin({
          orientation: 'horizontal',
          baseCoord: xZero,
          tipCoord: xTip,
          crossCoord: cy,
          color: dimmed ? palette.crossfilterDim : varColor,
          isOutlier: pinInfo.isOutlier,
          isPositive: isRight,
        }),
      );
      group.appendChild(
        svgEl(
          'text',
          {
            x: xTip + (isRight ? (pinInfo.isOutlier ? 9 : 7) : pinInfo.isOutlier ? -9 : -7),
            y: cy + 4,
            'text-anchor': isRight ? 'start' : 'end',
            fill: dimmed ? palette.textMuted : varColor,
            'font-size': IBCS_TYPOGRAPHY.labelSize,
            'font-weight': 600,
          },
          pinInfo.labelText,
        ),
      );
    }

    attachPinInteractivity({
      group,
      hitRect,
      pt,
      varColor,
      palette,
      dataset,
      unit,
      cmpLabel,
      hasComparison: bounds.hasComparison,
      isCrossfilterEnabled,
      tooltip,
    });

    svg.appendChild(group);
  }
}

function resolvePointPinValue(
  pt: IbcsDataPoint,
  bounds: PinDomainBounds,
  outlierCap: number,
  unit: UnitScaleContext,
): {
  readonly plotValue: number;
  readonly isOutlier: boolean;
  readonly labelText: string;
} | null {
  if (bounds.isPercentMode) {
    if (pt.variance.deltaPct == null) {
      return null;
    }
    const clamped = clampPercentOutlier(pt.variance.deltaPct, outlierCap);
    return {
      plotValue: clamped.displayValue,
      isOutlier: clamped.isOutlierHigh || clamped.isOutlierLow,
      labelText: formatCompactPercent(pt.variance.deltaPct),
    };
  }
  if (bounds.hasComparison) {
    if (pt.variance.deltaAbs == null) {
      return null;
    }
    return {
      plotValue: pt.variance.deltaAbs,
      isOutlier: false,
      labelText: formatSignedDelta(pt.variance.deltaAbs, unit),
    };
  }
  if (pt.primaryValue == null) {
    return null;
  }
  return {
    plotValue: pt.primaryValue,
    isOutlier: false,
    labelText: formatScaledValue(pt.primaryValue, unit),
  };
}

function attachPinInteractivity(params: {
  readonly group: SVGGElement;
  readonly hitRect: SVGRectElement;
  readonly pt: IbcsDataPoint;
  readonly varColor: string;
  readonly palette: IbcsPalette;
  readonly dataset: IbcsDataset;
  readonly unit: UnitScaleContext;
  readonly cmpLabel: string;
  readonly hasComparison: boolean;
  readonly isCrossfilterEnabled: boolean;
  readonly tooltip: IbcsTooltip | null;
}): void {
  const {
    group,
    hitRect,
    pt,
    varColor,
    palette,
    dataset,
    unit,
    cmpLabel,
    hasComparison,
    isCrossfilterEnabled,
    tooltip,
  } = params;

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
        pt.group != null ? `${pt.group} · ${pt.category}` : pt.category;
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
}

function niceGuideValue(maxAbs: number): number {
  const raw = maxAbs * 0.5;
  if (raw <= 0) {
    return 0;
  }
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  const frac = raw / exp;
  const nice = frac >= 5 ? 5 : frac >= 2 ? 2 : 1;
  return nice * exp;
}

function sortPointsForPins(
  points: readonly IbcsDataPoint[],
  mode: string,
  polarity: MetricPolarity,
): readonly IbcsDataPoint[] {
  if (mode === 'query_order') {
    return points;
  }
  const copy = [...points];
  copy.sort((a, b) => {
    switch (mode) {
      case 'primary_desc':
        return (b.primaryValue ?? -Infinity) - (a.primaryValue ?? -Infinity);
      case 'variance_abs_desc':
        return (
          Math.abs(b.variance.deltaAbs ?? 0) - Math.abs(a.variance.deltaAbs ?? 0)
        );
      default: {
        // "Best % variance first": the most favorable variance leads, which
        // for lower-is-better metrics (costs, rebates) is the most negative.
        const av = a.variance.deltaPct;
        const bv = b.variance.deltaPct;
        if (av == null || bv == null) {
          return av == null ? (bv == null ? 0 : 1) : -1;
        }
        return polarity === 'lower_is_good' ? av - bv : bv - av;
      }
    }
  });
  return copy;
}

function sortGroupsForPins(
  groups: readonly string[],
  points: readonly IbcsDataPoint[],
  mode: string,
  isPercentMetric: boolean,
): readonly string[] {
  if (mode === 'query_order') {
    return groups;
  }
  const sums = new Map<string, number>();
  const counts = new Map<string, number>();
  for (const pt of points) {
    if (pt.group != null && pt.primaryValue != null) {
      sums.set(pt.group, (sums.get(pt.group) ?? 0) + pt.primaryValue);
      counts.set(pt.group, (counts.get(pt.group) ?? 0) + 1);
    }
  }
  const score = (g: string): number => {
    const s = sums.get(g);
    if (s == null) {
      return -Infinity;
    }
    return isPercentMetric ? s / (counts.get(g) ?? 1) : s;
  };
  return [...groups].sort((a, b) => score(b) - score(a));
}

function createGroupCardHeader(
  groupName: string,
  points: readonly IbcsDataPoint[],
  unit: UnitScaleContext,
  cmpLabel: string,
  palette: IbcsPalette,
): HTMLDivElement {
  let sumPrim = 0;
  let countPrim = 0;
  let sumCmp = 0;
  let countCmp = 0;
  for (const p of points) {
    if (p.primaryValue != null) {
      sumPrim += p.primaryValue;
      countPrim += 1;
    }
    if (p.comparisonValue != null) {
      sumCmp += p.comparisonValue;
      countCmp += 1;
    }
  }
  const aggPrim =
    unit.isPercentMetric && countPrim > 0 ? sumPrim / countPrim : sumPrim;
  const aggCmp =
    unit.isPercentMetric && countCmp > 0 ? sumCmp / countCmp : sumCmp;
  const hasCmp = countCmp > 0;
  const delta = aggPrim - aggCmp;
  const deltaPct =
    hasCmp && Math.abs(aggCmp) > 1e-9 ? (delta / Math.abs(aggCmp)) * 100 : null;
  const cmpText = unit.isPercentMetric
    ? `${formatSignedDelta(delta, unit)} vs ${cmpLabel}`
    : `${formatSignedPercent(deltaPct)} vs ${cmpLabel}`;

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
      text: hasCmp ? cmpText : formatScaledValue(aggPrim, unit),
    }),
  );
  return bar;
}

function buildPinSummary(
  dataset: IbcsDataset,
  unit: UnitScaleContext,
  polarity: MetricPolarity,
  hasComparison: boolean,
): string {
  let sumPrim = 0;
  let primCount = 0;
  let matchedPrim = 0;
  let matchedCmp = 0;
  let matchedCount = 0;
  let favCount = 0;
  let validCount = 0;
  for (const pt of dataset.points) {
    if (pt.primaryValue != null) {
      sumPrim += pt.primaryValue;
      primCount += 1;
    }
    if (pt.primaryValue != null && pt.comparisonValue != null) {
      matchedPrim += pt.primaryValue;
      matchedCmp += pt.comparisonValue;
      matchedCount += 1;
    }
    if (pt.variance.isFavorable != null) {
      validCount += 1;
      if (pt.variance.isFavorable) {
        favCount += 1;
      }
    }
  }
  const aggPrim =
    unit.isPercentMetric && primCount > 0 ? sumPrim / primCount : sumPrim;
  const prefix = unit.isPercentMetric ? 'Avg' : 'Total';
  if (primCount === 0) {
    return 'No numeric values';
  }
  if (!hasComparison || validCount === 0 || matchedCount === 0) {
    return `${prefix} ${formatValueWithUnit(aggPrim, unit)} across ${dataset.points.length} items`;
  }
  const aggMatchedPrim = unit.isPercentMetric
    ? matchedPrim / matchedCount
    : matchedPrim;
  const aggMatchedCmp = unit.isPercentMetric
    ? matchedCmp / matchedCount
    : matchedCmp;
  const deltaAbs = aggMatchedPrim - aggMatchedCmp;
  const deltaPct =
    Math.abs(aggMatchedCmp) > 1e-9 ? (deltaAbs / Math.abs(aggMatchedCmp)) * 100 : null;
  const cmpLabel = getScenarioLabel(dataset.mapping, dataset.mapping.comparisonRole);
  const direction =
    polarity === 'higher_is_good'
      ? deltaAbs >= 0
        ? 'above'
        : 'below'
      : deltaAbs <= 0
        ? 'under'
        : 'over';
  if (unit.isPercentMetric) {
    return `${prefix} ${formatValueWithUnit(aggPrim, unit)} (${formatSignedDelta(deltaAbs, unit)} ${direction} ${cmpLabel}) · Favorable in ${favCount}/${validCount} items`;
  }
  return `${prefix} ${formatValueWithUnit(aggPrim, unit)} (${formatSignedDelta(deltaAbs, unit)} / ${formatSignedPercent(deltaPct)} ${direction} ${cmpLabel}) · Favorable in ${favCount}/${validCount} items`;
}
