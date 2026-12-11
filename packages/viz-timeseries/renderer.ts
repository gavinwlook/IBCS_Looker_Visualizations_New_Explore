/**
 * @fileoverview Renderer for the IBCS Time-Series Variance visualization.
 *
 * Displays horizontal time periods (left-to-right per IBCS EXPRESS) across up
 * to three vertically synchronized SVG tiers:
 *   1. Relative variance (`Δ%`) pin/lollipop chart with outlier arrowheads
 *   2. Absolute variance (`Δ`) bars
 *   3. Primary AC (solid) / FC (hatched) vs. PL (hollow) / PY (grey) columns or lines
 */

import {
  appendForecastHatchDef,
  clampPercentOutlier,
  createIbcsHeaderElement,
  createScenarioRect,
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
  svgEl,
  selectCategoryLabelIndices,
  truncateLabel,
  type IbcsLegendItem,
  type IbcsPalette,
  type IbcsRenderContext,
  type TooltipRow,
} from '../ibcs-core/index';

let hatchInstanceCounter = 0;

/** Renders the IBCS Time-Series Variance chart into the provided context. */
export function renderTimeSeries(ctx: IbcsRenderContext): void {
  const {container, dataset, config, width, height, isPrint, isCrossfilterEnabled} =
    ctx;
  const palette = resolveIbcsPaletteFromConfig(config);
  const polarity = getMetricPolarity(config);
  const showHeader = getConfigBoolean(config, 'show_ibcs_header', true);
  const showAbsTier = getConfigBoolean(config, 'show_abs_variance', true);
  const showPctTier = getConfigBoolean(config, 'show_pct_variance', true);
  const chartStyle = getConfigString(config, 'chart_style', 'column');
  const outlierCap = getConfigNumber(config, 'outlier_cap_pct', 100);
  const manualMax = getConfigNumber(config, 'manual_max_scale', 0);

  const unit = resolveUnitScale({
    values: dataset.allNumericValues,
    mode: getUnitScaleMode(config),
    measureField: dataset.mapping.primaryMeasureField,
    customUnitLabel: getConfigString(config, 'custom_unit_label', ''),
  });

  const points = dataset.points;
  const cmpCode = dataset.mapping.comparisonRole;
  const cmpLabel = getScenarioLabel(dataset.mapping, cmpCode);
  const acLabel = getScenarioLabel(dataset.mapping, 'AC');
  const fcLabel = getScenarioLabel(dataset.mapping, 'FC');
  const hasComparison = dataset.mapping.comparisonKey != null;

  // --- Optional 3-Line IBCS Header ---
  let headerHeight = 0;
  if (showHeader) {
    const legendItems: IbcsLegendItem[] = [
      {scenario: 'AC', label: acLabel},
    ];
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
      hasComparison ? `· ${acLabel}${dataset.hasForecast ? `+${fcLabel}` : ''} vs ${cmpLabel}` : '',
    ]
      .filter((s) => s.length > 0)
      .join(' ');

    const headerEl = createIbcsHeaderElement({
      orgLine: getConfigString(config, 'header_org', ''),
      titleLine: getConfigString(config, 'header_title', '') || defaultTitle,
      messageLine:
        getConfigString(config, 'header_message', '') ||
        buildAutoSummaryMessage(dataset, unit, polarity),
      legendItems,
      palette,
    });
    container.appendChild(headerEl);
    headerHeight = headerEl.getBoundingClientRect().height || 58;
  }

  // --- SVG Plot Container ---
  const svgWrap = htmlEl('div', {
    style: 'flex:1 1 auto;min-height:0;width:100%;position:relative;',
  });
  container.appendChild(svgWrap);

  const plotW = Math.max(240, width - 12);
  const plotH = Math.max(180, height - headerHeight - 16);

  const svg = svgEl('svg', {
    'width': plotW,
    'height': plotH,
    'viewBox': `0 0 ${plotW} ${plotH}`,
    'style': `display:block;font-family:${IBCS_TYPOGRAPHY.fontFamily};user-select:none;`,
    'role': 'img',
    'aria-label': 'IBCS Time-Series Variance Chart',
  });
  svgWrap.appendChild(svg);

  hatchInstanceCounter += 1;
  const hatchId = `ibcs-ts-hatch-${hatchInstanceCounter}`;
  appendForecastHatchDef(svg, hatchId, palette);

  const tooltip = isPrint ? null : new IbcsTooltip(container, palette);

  // Horizontal layout geometry.
  const leftMargin = 54;
  const rightMargin = 14;
  const innerW = Math.max(120, plotW - leftMargin - rightMargin);

  const xBand = scaleBand<string>()
    .domain(points.map((p) => `${p.index}:${p.category}`))
    .range([leftMargin, leftMargin + innerW])
    .paddingInner(0.14)
    .paddingOuter(0.08);

  const bandwidth = xBand.bandwidth();
  const labelStride = bandwidth < 34 ? Math.ceil(34 / Math.max(10, bandwidth)) : 1;
  // Long period labels (e.g. `2026-04`) are thinned rather than truncated.
  const categoryLabels = selectCategoryLabelIndices({
    labels: points.map((p) => p.category),
    bandStep: xBand.step(),
    minStride: labelStride,
  });
  const denseLabelFontSize =
    bandwidth < 44 ? 9.5 : IBCS_TYPOGRAPHY.labelSize;

  // Vertical tier allocation.
  const showPct = showPctTier && hasComparison;
  const showAbs = showAbsTier && hasComparison;
  const bottomAxisH = dataset.hasForecast ? 38 : 24;
  const topPad = 8;
  const usableH = Math.max(110, plotH - topPad - bottomAxisH);

  let pctWeight = showPct ? 0.24 : 0;
  let absWeight = showAbs ? 0.24 : 0;
  const primWeight = 1 - pctWeight - absWeight;

  const pctH = usableH * pctWeight;
  const absH = usableH * absWeight;
  const primH = usableH * primWeight;

  const pctTop = topPad;
  const absTop = pctTop + pctH;
  const primTop = absTop + absH;

  // --- Scales ---
  // Primary scale (always includes 0 per IBCS CHECK).
  let minVal = 0;
  let maxVal = 0;
  for (const p of points) {
    if (p.primaryValue != null) {
      minVal = Math.min(minVal, p.primaryValue);
      maxVal = Math.max(maxVal, p.primaryValue);
    }
    if (p.comparisonValue != null) {
      minVal = Math.min(minVal, p.comparisonValue);
      maxVal = Math.max(maxVal, p.comparisonValue);
    }
  }
  if (manualMax > 0) {
    maxVal = manualMax;
  }
  if (maxVal === minVal) {
    maxVal = 1;
  }

  const primPadTop = 18;
  const primPadBottom = minVal < 0 ? 18 : 2;
  const yPrim = scaleLinear()
    .domain([minVal * (minVal < 0 ? 1.12 : 1), maxVal * 1.12])
    .range([primTop + primH - primPadBottom, primTop + primPadTop]);
  const primZeroY = yPrim(0);

  // Absolute variance scale (symmetric around zero for balanced visual perception).
  let maxAbsDelta = 0;
  for (const p of points) {
    if (p.variance.deltaAbs != null) {
      maxAbsDelta = Math.max(maxAbsDelta, Math.abs(p.variance.deltaAbs));
    }
  }
  if (maxAbsDelta === 0) {
    maxAbsDelta = 1;
  }
  const absInnerPad = 16;
  const yAbs = scaleLinear()
    .domain([-maxAbsDelta * 1.05, maxAbsDelta * 1.05])
    .range([absTop + absH - absInnerPad, absTop + absInnerPad]);
  const absZeroY = yAbs(0);

  // Relative variance % scale (symmetric, clamped by outlier cap).
  let maxPct = 0;
  for (const p of points) {
    if (p.variance.deltaPct != null) {
      const clamped = clampPercentOutlier(p.variance.deltaPct, outlierCap);
      maxPct = Math.max(maxPct, Math.abs(clamped.displayValue));
    }
  }
  if (maxPct < 10) {
    maxPct = 10;
  }
  const pctInnerPad = 16;
  const yPct = scaleLinear()
    .domain([-maxPct * 1.05, maxPct * 1.05])
    .range([pctTop + pctH - pctInnerPad, pctTop + pctInnerPad]);
  const pctZeroY = yPct(0);

  // --- Tier Labels & Baselines ---
  if (showPct) {
    svg.appendChild(
      svgEl(
        'text',
        {
          'x': 2,
          'y': pctZeroY + 4,
          'fill': palette.textMuted,
          'font-size': IBCS_TYPOGRAPHY.axisSize,
          'font-weight': 600,
        },
        `Δ${cmpCode}%`,
      ),
    );
    svg.appendChild(
      svgEl('line', {
        'x1': leftMargin,
        'y1': pctZeroY,
        'x2': leftMargin + innerW,
        'y2': pctZeroY,
        'stroke': palette.zeroLine,
        'stroke-width': IBCS_GEOMETRY.zeroLineStrokeWidth,
      }),
    );
  }

  if (showAbs) {
    svg.appendChild(
      svgEl(
        'text',
        {
          'x': 2,
          'y': absZeroY + 4,
          'fill': palette.textMuted,
          'font-size': IBCS_TYPOGRAPHY.axisSize,
          'font-weight': 600,
        },
        `Δ${cmpCode}`,
      ),
    );
    svg.appendChild(
      svgEl('line', {
        'x1': leftMargin,
        'y1': absZeroY,
        'x2': leftMargin + innerW,
        'y2': absZeroY,
        'stroke': palette.zeroLine,
        'stroke-width': IBCS_GEOMETRY.zeroLineStrokeWidth,
      }),
    );
  }

  svg.appendChild(
    svgEl(
      'text',
      {
        'x': 2,
        'y': primTop + primH * 0.5,
        'fill': palette.textMuted,
        'font-size': IBCS_TYPOGRAPHY.axisSize,
        'font-weight': 600,
      },
      dataset.hasForecast ? 'AC/FC' : acLabel,
    ),
  );
  svg.appendChild(
    svgEl('line', {
      'x1': leftMargin,
      'y1': primZeroY,
      'x2': leftMargin + innerW,
      'y2': primZeroY,
      'stroke': palette.axisLine,
      'stroke-width': IBCS_GEOMETRY.axisStrokeWidth,
    }),
  );

  // --- AC | FC Vertical Scenario Divider ---
  if (
    dataset.forecastStartIndex != null &&
    dataset.forecastStartIndex > 0 &&
    dataset.forecastStartIndex < points.length
  ) {
    const prevPt = points[dataset.forecastStartIndex - 1];
    const nextPt = points[dataset.forecastStartIndex];
    const prevX = (xBand(`${prevPt.index}:${prevPt.category}`) ?? leftMargin) + bandwidth;
    const nextX = xBand(`${nextPt.index}:${nextPt.category}`) ?? prevX;
    const divX = (prevX + nextX) / 2;

    svg.appendChild(
      svgEl('line', {
        'x1': divX,
        'y1': topPad,
        'x2': divX,
        'y2': plotH - 4,
        'stroke': palette.dividerLine,
        'stroke-width': 1,
        'stroke-dasharray': '3,3',
      }),
    );

    const acMid = (leftMargin + divX) / 2;
    const fcMid = (divX + leftMargin + innerW) / 2;
    svg.appendChild(
      svgEl(
        'text',
        {
          'x': acMid,
          'y': plotH - 5,
          'text-anchor': 'middle',
          'fill': palette.textPrimary,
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
          'x': fcMid,
          'y': plotH - 5,
          'text-anchor': 'middle',
          'fill': palette.textMuted,
          'font-size': IBCS_TYPOGRAPHY.axisSize,
          'font-style': 'italic',
        },
        fcLabel,
      ),
    );
  }

  // --- Line-Mode Path Layer (drawn beneath points if chartStyle === 'line') ---
  if (chartStyle === 'line') {
    drawTimeSeriesLines(
      svg,
      points,
      xBand,
      bandwidth,
      yPrim,
      palette,
      cmpCode,
      dataset.forecastStartIndex,
    );
  }

  // --- Render Synchronized Columns / Points across all 3 Tiers ---
  const primBarW = Math.min(32, Math.max(8, bandwidth * IBCS_GEOMETRY.primaryWidthRatio));
  const refBarW = Math.min(28, Math.max(7, bandwidth * IBCS_GEOMETRY.referenceWidthRatio));
  const varBarW = Math.min(20, Math.max(6, bandwidth * IBCS_GEOMETRY.varianceBarWidthRatio));
  const refShift = Math.max(3, primBarW * 0.22);

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    const bandX = xBand(`${pt.index}:${pt.category}`) ?? leftMargin;
    const cx = bandX + bandwidth / 2;
    const dimmed = isPointCrossfilterDimmed(pt, isCrossfilterEnabled);
    const showLabel = i % labelStride === 0;

    const colGroup = svgEl('g', {'style': 'cursor:pointer;'});
    const hitRect = svgEl('rect', {
      'x': bandX,
      'y': topPad,
      'width': bandwidth,
      'height': usableH + 18,
      'rx': 2,
      'fill': 'transparent',
    });
    colGroup.appendChild(hitRect);

    const varColor =
      pt.variance.isFavorable == null
        ? palette.neutralConnector
        : pt.variance.isFavorable
          ? palette.favorable
          : palette.unfavorable;

    // Tier 1: Relative Variance % Pin
    if (showPct && pt.variance.deltaPct != null) {
      const clamped = clampPercentOutlier(pt.variance.deltaPct, outlierCap);
      const tipY = yPct(clamped.displayValue);
      const isOutlier = clamped.isOutlierHigh || clamped.isOutlierLow;
      colGroup.appendChild(
        createVariancePin({
          orientation: 'vertical',
          baseCoord: pctZeroY,
          tipCoord: tipY,
          crossCoord: cx,
          color: dimmed ? palette.crossfilterDim : varColor,
          isOutlier,
          isPositive: clamped.displayValue >= 0,
        }),
      );
      if (showLabel) {
        const labelOffset = clamped.displayValue >= 0 ? (isOutlier ? -9 : -6) : (isOutlier ? 16 : 13);
        colGroup.appendChild(
          svgEl(
            'text',
            {
              'x': cx,
              'y': tipY + labelOffset,
              'text-anchor': 'middle',
              'fill': dimmed ? palette.textMuted : varColor,
              'font-size': IBCS_TYPOGRAPHY.labelSize,
              'font-weight': 500,
            },
            formatCompactPercent(pt.variance.deltaPct),
          ),
        );
      }
    }

    // Tier 2: Absolute Variance Bar
    if (showAbs && pt.variance.deltaAbs != null) {
      const topY = Math.min(absZeroY, yAbs(pt.variance.deltaAbs));
      const barH = Math.max(1.5, Math.abs(yAbs(pt.variance.deltaAbs) - absZeroY));
      colGroup.appendChild(
        svgEl('rect', {
          'x': cx - varBarW / 2,
          'y': topY,
          'width': varBarW,
          'height': barH,
          'fill': dimmed ? palette.crossfilterDim : varColor,
        }),
      );
      if (showLabel) {
        const labelY =
          pt.variance.deltaAbs >= 0 ? topY - 4 : topY + barH + 11;
        colGroup.appendChild(
          svgEl(
            'text',
            {
              'x': cx,
              'y': labelY,
              'text-anchor': 'middle',
              'fill': dimmed ? palette.textMuted : palette.textPrimary,
              'font-size': denseLabelFontSize,
            },
            formatSignedDelta(pt.variance.deltaAbs, unit),
          ),
        );
      }
    }

    // Tier 3: Primary Series (Columns or Line Dots)
    if (chartStyle === 'line') {
      if (pt.comparisonValue != null) {
        colGroup.appendChild(
          svgEl('circle', {
            'cx': cx,
            'cy': yPrim(pt.comparisonValue),
            'r': 3,
            'fill': cmpCode === 'PL' ? palette.planFill : palette.priorYearFill,
            'stroke': cmpCode === 'PL' ? palette.planStroke : palette.priorYearFill,
            'stroke-width': 1.2,
          }),
        );
      }
      if (pt.primaryValue != null) {
        const py = yPrim(pt.primaryValue);
        colGroup.appendChild(
          svgEl('circle', {
            'cx': cx,
            'cy': py,
            'r': 3.5,
            'fill': pt.primaryScenario === 'FC' ? palette.forecastBg : palette.actualFill,
            'stroke': palette.actualFill,
            'stroke-width': 1.6,
          }),
        );
        if (showLabel) {
          const placeAbove =
            pt.comparisonValue == null
              ? i % 2 === 0
              : pt.primaryValue >= pt.comparisonValue;
          const labelY = placeAbove ? py - 8 : py + 15;
          colGroup.appendChild(
            svgEl(
              'text',
              {
                'x': cx,
                'y': labelY,
                'text-anchor': 'middle',
                'fill': palette.textPrimary,
                'font-size': denseLabelFontSize,
                'font-weight': 500,
                'paint-order': 'stroke',
                'stroke': '#FFFFFF',
                'stroke-width': 3,
                'stroke-linejoin': 'round',
              },
              formatScaledValue(pt.primaryValue, unit),
            ),
          );
        }
      }
    } else {
      // IBCS offset-overlap columns: reference bar behind-left, primary front-right.
      let highestTopY = primZeroY;
      if (hasComparison && pt.comparisonValue != null) {
        const refTop = Math.min(primZeroY, yPrim(pt.comparisonValue));
        const refH = Math.abs(yPrim(pt.comparisonValue) - primZeroY);
        highestTopY = Math.min(highestTopY, refTop);
        colGroup.appendChild(
          createScenarioRect({
            x: cx - refBarW / 2 - refShift,
            y: refTop,
            width: refBarW,
            height: refH,
            scenario: cmpCode,
            palette,
            hatchPatternId: hatchId,
            dimmed,
          }),
        );
      }
      if (pt.primaryValue != null) {
        const pTop = Math.min(primZeroY, yPrim(pt.primaryValue));
        const pH = Math.abs(yPrim(pt.primaryValue) - primZeroY);
        highestTopY = Math.min(highestTopY, pTop);
        colGroup.appendChild(
          createScenarioRect({
            x: hasComparison ? cx - primBarW / 2 + refShift * 0.6 : cx - primBarW / 2,
            y: pTop,
            width: primBarW,
            height: pH,
            scenario: pt.primaryScenario,
            palette,
            hatchPatternId: hatchId,
            dimmed,
          }),
        );
        if (showLabel) {
          const valY =
            pt.primaryValue >= 0 ? highestTopY - 4 : Math.max(primZeroY, yPrim(pt.primaryValue)) + 12;
          colGroup.appendChild(
            svgEl(
              'text',
              {
                'x': cx + (hasComparison ? refShift * 0.4 : 0),
                'y': valY,
                'text-anchor': 'middle',
                'fill': dimmed ? palette.textMuted : palette.textPrimary,
                'font-size': IBCS_TYPOGRAPHY.labelSize,
                'font-weight': 500,
              },
              formatScaledValue(pt.primaryValue, unit),
            ),
          );
        }
      }
    }

    // X-Axis Category Label
    if (categoryLabels.visible.has(i)) {
      colGroup.appendChild(
        svgEl(
          'text',
          {
            'x': cx,
            'y': primTop + primH + 14,
            'text-anchor': 'middle',
            'fill': pt.primaryScenario === 'FC' ? palette.textMuted : palette.textPrimary,
            'font-size': IBCS_TYPOGRAPHY.axisSize,
            'font-style': pt.primaryScenario === 'FC' ? 'italic' : 'normal',
          },
          truncateLabel(pt.category, categoryLabels.maxChars),
        ),
      );
    }

    // Hover & Click Interaction
    if (tooltip != null) {
      colGroup.addEventListener('mouseenter', (ev: MouseEvent) => {
        hitRect.setAttribute('fill', palette.hoverHighlight);
        const rows: TooltipRow[] = [];
        const scenLabel = getScenarioLabel(dataset.mapping, pt.primaryScenario);
        if (pt.primaryValue != null) {
          rows.push({
            label: scenLabel,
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
        const hint = isCrossfilterEnabled
          ? 'Click to cross-filter'
          : pt.links.length > 0
            ? 'Click to drill'
            : undefined;
        tooltip.show(ev, `${pt.category} (${scenLabel})`, rows, hint);
      });
      colGroup.addEventListener('mousemove', (ev: MouseEvent) => {
        tooltip.move(ev);
      });
      colGroup.addEventListener('mouseleave', () => {
        hitRect.setAttribute('fill', 'transparent');
        tooltip.hide();
      });
    }

    colGroup.addEventListener('click', (ev: MouseEvent) => {
      handleIbcsPointClick(ev, pt, isCrossfilterEnabled);
    });

    svg.appendChild(colGroup);
  }
}

function drawTimeSeriesLines(
  svg: SVGSVGElement,
  points: IbcsRenderContext['dataset']['points'],
  xBand: ReturnType<typeof scaleBand<string>>,
  bandwidth: number,
  yPrim: ReturnType<typeof scaleLinear<number, number>>,
  palette: IbcsPalette,
  cmpCode: 'PL' | 'PY',
  forecastStartIndex: number | null,
): void {
  type Coord = {readonly x: number; readonly y: number};
  const buildRunsPath = (runs: readonly (readonly Coord[])[]): string => {
    const parts: string[] = [];
    for (const run of runs) {
      if (run.length < 2) {
        continue;
      }
      parts.push(
        run
          .map(
            (c, idx) =>
              `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`,
          )
          .join(' '),
      );
    }
    return parts.join(' ');
  };

  const refRuns: Coord[][] = [];
  const acRuns: Coord[][] = [];
  const fcRuns: Coord[][] = [];
  let curRef: Coord[] = [];
  let curAc: Coord[] = [];
  let curFc: Coord[] = [];
  let lastAcCoord: Coord | null = null;
  let lastAcIdx = -1;

  const flush = (target: Coord[][], buf: Coord[]): Coord[] => {
    if (buf.length > 0) {
      target.push(buf);
    }
    return [];
  };

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    const cx = (xBand(`${pt.index}:${pt.category}`) ?? 0) + bandwidth / 2;
    if (pt.comparisonValue != null) {
      curRef.push({x: cx, y: yPrim(pt.comparisonValue)});
    } else {
      curRef = flush(refRuns, curRef);
    }
    if (pt.primaryValue != null) {
      const coord = {x: cx, y: yPrim(pt.primaryValue)};
      if (pt.primaryScenario === 'AC') {
        curFc = flush(fcRuns, curFc);
        curAc.push(coord);
        lastAcCoord = coord;
        lastAcIdx = i;
      } else {
        curAc = flush(acRuns, curAc);
        // Connect last AC point into first FC point smoothly when adjacent.
        if (
          fcRuns.length === 0 &&
          curFc.length === 0 &&
          forecastStartIndex === i &&
          lastAcCoord != null &&
          lastAcIdx === i - 1
        ) {
          curFc.push(lastAcCoord);
        }
        curFc.push(coord);
      }
    } else {
      curAc = flush(acRuns, curAc);
      curFc = flush(fcRuns, curFc);
    }
  }
  flush(refRuns, curRef);
  flush(acRuns, curAc);
  flush(fcRuns, curFc);

  const refPath = buildRunsPath(refRuns);
  if (refPath.length > 0) {
    svg.appendChild(
      svgEl('path', {
        'd': refPath,
        'fill': 'none',
        'stroke': cmpCode === 'PL' ? palette.planStroke : palette.priorYearFill,
        'stroke-width': 1.5,
        'stroke-dasharray': cmpCode === 'PL' ? '4,3' : 'none',
      }),
    );
  }
  const acPath = buildRunsPath(acRuns);
  if (acPath.length > 0) {
    svg.appendChild(
      svgEl('path', {
        'd': acPath,
        'fill': 'none',
        'stroke': palette.actualFill,
        'stroke-width': 2.5,
      }),
    );
  }
  const fcPath = buildRunsPath(fcRuns);
  if (fcPath.length > 0) {
    svg.appendChild(
      svgEl('path', {
        'd': fcPath,
        'fill': 'none',
        'stroke': palette.forecastStroke,
        'stroke-width': 2.2,
        'stroke-dasharray': '5,3',
      }),
    );
  }
}

function buildAutoSummaryMessage(
  dataset: IbcsRenderContext['dataset'],
  unit: ReturnType<typeof resolveUnitScale>,
  polarity: ReturnType<typeof getMetricPolarity>,
): string {
  let sumPrimary = 0;
  let primaryCount = 0;
  let matchedPrimary = 0;
  let matchedComp = 0;
  let matchedCount = 0;
  let favorableCount = 0;
  let comparedCount = 0;

  for (const pt of dataset.points) {
    if (pt.primaryValue != null) {
      sumPrimary += pt.primaryValue;
      primaryCount += 1;
    }
    if (pt.primaryValue != null && pt.comparisonValue != null) {
      matchedPrimary += pt.primaryValue;
      matchedComp += pt.comparisonValue;
      matchedCount += 1;
    }
    if (pt.variance.isFavorable != null) {
      comparedCount += 1;
      if (pt.variance.isFavorable) {
        favorableCount += 1;
      }
    }
  }

  const aggPrimary =
    unit.isPercentMetric && primaryCount > 0 ? sumPrimary / primaryCount : sumPrimary;
  const aggLabel = unit.isPercentMetric ? 'Avg' : 'Total';
  const totalText = formatValueWithUnit(aggPrimary, unit);

  if (matchedCount === 0 || comparedCount === 0) {
    return `${aggLabel}: ${totalText} across ${dataset.points.length} periods`;
  }

  const aggMatchedPrim = unit.isPercentMetric
    ? matchedPrimary / matchedCount
    : matchedPrimary;
  const aggMatchedComp = unit.isPercentMetric
    ? matchedComp / matchedCount
    : matchedComp;
  const delta = aggMatchedPrim - aggMatchedComp;
  const pct =
    Math.abs(aggMatchedComp) > 1e-9 ? (delta / Math.abs(aggMatchedComp)) * 100 : null;
  const cmpLabel = getScenarioLabel(dataset.mapping, dataset.mapping.comparisonRole);
  const dirWord =
    polarity === 'higher_is_good'
      ? delta >= 0
        ? 'above'
        : 'below'
      : delta <= 0
        ? 'under'
        : 'over';

  if (unit.isPercentMetric) {
    return `${aggLabel} ${totalText} (${formatSignedDelta(delta, unit)} ${dirWord} ${cmpLabel}) · Favorable in ${favorableCount}/${comparedCount} periods`;
  }
  return `${aggLabel} ${totalText} (${formatSignedDelta(delta, unit)} / ${formatSignedPercent(pct)} ${dirWord} ${cmpLabel}) · Favorable in ${favorableCount}/${comparedCount} periods`;
}
