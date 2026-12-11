/**
 * @fileoverview Renderer for the IBCS Structural Variance Bar & Small Multiples
 * visualization.
 *
 * Follows IBCS EXPRESS & CHECK:
 * - Categories/structure are arranged vertically (horizontal bars).
 * - Single-dimension queries render 3 horizontally synchronized panels:
 *   Primary (AC/FC vs PL/PY) | Absolute Variance (Δ) | Relative Variance Pins (Δ%).
 * - Two-dimension queries (e.g. Product Group × Region) automatically render an
 *   IBCS Small Multiples grid sharing ONE unified global scale across all panels.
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
  truncateLabel,
  type IbcsDataPoint,
  type IbcsLegendItem,
  type IbcsPalette,
  type IbcsRenderContext,
  type MetricPolarity,
  type TooltipRow,
  type UnitScaleContext,
} from '../ibcs-core/index';

let barHatchCounter = 0;

/** Renders the IBCS Structural Variance Bar (or Small Multiples grid). */
export function renderVarianceBar(ctx: IbcsRenderContext): void {
  const {container, dataset, config, width, height, isPrint, isCrossfilterEnabled} =
    ctx;
  const palette = resolveIbcsPaletteFromConfig(config);
  const polarity = getMetricPolarity(config);
  const showHeader = getConfigBoolean(config, 'show_ibcs_header', true);
  const showAbsCol = getConfigBoolean(config, 'show_abs_variance', true);
  const showPctCol = getConfigBoolean(config, 'show_pct_variance', true);
  const sortMode = getConfigString(config, 'sort_order', 'primary_desc');
  const enableSmallMultiples = getConfigBoolean(
    config,
    'enable_small_multiples',
    true,
  );
  const outlierCap = getConfigNumber(config, 'outlier_cap_pct', 100);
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
  const useSmallMultiples =
    enableSmallMultiples && dataset.groups.length > 1;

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
    const dimLabel =
      dataset.dimensions[0]?.label_short || dataset.dimensions[0]?.label || '';
    const defaultTitle = [
      measureLabel,
      formatTitleUnit(measureLabel, unit),
      dimLabel.length > 0 ? `by ${dimLabel}` : '',
      useSmallMultiples ? `(Shared Scale Small Multiples)` : '',
    ]
      .filter((s) => s.length > 0)
      .join(' ');

    const headerEl = createIbcsHeaderElement({
      orgLine: getConfigString(config, 'header_org', ''),
      titleLine: getConfigString(config, 'header_title', '') || defaultTitle,
      messageLine:
        getConfigString(config, 'header_message', '') ||
        buildStructuralSummary(dataset, unit),
      legendItems,
      palette,
    });
    container.appendChild(headerEl);
    headerHeight = headerEl.getBoundingClientRect().height || 58;
  }

  const tooltip = isPrint ? null : new IbcsTooltip(container, palette);

  // Compute global shared domains (mandatory for IBCS CHECK across small multiples).
  const globalDomains = computeGlobalDomains(
    dataset.points,
    outlierCap,
    manualMax,
  );

  const body = htmlEl('div', {
    style: [
      'flex:1 1 auto',
      'min-height:0',
      'width:100%',
      isPrint ? 'overflow:visible' : 'overflow-y:auto',
      'position:relative',
    ].join(';'),
  });
  container.appendChild(body);

  const availableW = Math.max(260, width - 14);
  const availableH = Math.max(160, height - headerHeight - 16);

  if (useSmallMultiples) {
    const groups = sortGroups(
      dataset.groups,
      dataset.points,
      sortMode,
      unit.isPercentMetric,
    );
    const cols =
      groups.length >= 3 && availableW >= 620
        ? 3
        : groups.length >= 2 && availableW >= 420
          ? 2
          : 1;
    const grid = htmlEl('div', {
      style: `display:grid;grid-template-columns:repeat(${cols},minmax(0,1fr));gap:10px;width:100%;box-sizing:border-box;`,
    });
    body.appendChild(grid);

    const panelW = Math.max(200, Math.floor((availableW - (cols - 1) * 10) / cols));
    for (const grp of groups) {
      const grpPoints = sortPoints(
        dataset.points.filter((p) => p.group === grp),
        sortMode,
        polarity,
      );
      const panelCard = htmlEl('div', {
        style: `border:1px solid ${palette.borderLight};border-radius:3px;padding:6px;background:${palette.surfaceBg};min-width:0;`,
      });
      const panelTitle = buildGroupPanelHeader(grp, grpPoints, unit, cmpLabel, palette);
      panelCard.appendChild(panelTitle);

      const panelH = Math.max(130, grpPoints.length * 28 + 26);
      renderBarPanelSvg({
        host: panelCard,
        points: grpPoints,
        width: panelW - 14,
        height: panelH,
        globalDomains,
        unit,
        palette,
        dataset,
        hasComparison,
        showAbs: showAbsCol && hasComparison && panelW >= 260,
        showPct: showPctCol && hasComparison && panelW >= 340,
        outlierCap,
        isCrossfilterEnabled,
        tooltip,
      });
      grid.appendChild(panelCard);
    }

    const totalGridH = body.scrollHeight + headerHeight + 20;
    ctx.reportPrintHeight(totalGridH);
  } else {
    const sorted = sortPoints(dataset.points, sortMode, polarity);
    const minRowH = 26;
    const targetH = Math.max(availableH, sorted.length * minRowH + 28);
    renderBarPanelSvg({
      host: body,
      points: sorted,
      width: availableW,
      height: targetH,
      globalDomains,
      unit,
      palette,
      dataset,
      hasComparison,
      showAbs: showAbsCol && hasComparison,
      showPct: showPctCol && hasComparison,
      outlierCap,
      isCrossfilterEnabled,
      tooltip,
    });
    ctx.reportPrintHeight(targetH + headerHeight + 18);
  }
}

interface GlobalDomains {
  readonly minPrim: number;
  readonly maxPrim: number;
  readonly maxAbsDelta: number;
  readonly maxPct: number;
}

function computeGlobalDomains(
  points: readonly IbcsDataPoint[],
  outlierCap: number,
  manualMax: number,
): GlobalDomains {
  let minPrim = 0;
  let maxPrim = 0;
  let maxAbsDelta = 0;
  let maxPct = 10;

  for (const p of points) {
    if (p.primaryValue != null) {
      minPrim = Math.min(minPrim, p.primaryValue);
      maxPrim = Math.max(maxPrim, p.primaryValue);
    }
    if (p.comparisonValue != null) {
      minPrim = Math.min(minPrim, p.comparisonValue);
      maxPrim = Math.max(maxPrim, p.comparisonValue);
    }
    if (p.variance.deltaAbs != null) {
      maxAbsDelta = Math.max(maxAbsDelta, Math.abs(p.variance.deltaAbs));
    }
    if (p.variance.deltaPct != null) {
      const clamped = clampPercentOutlier(p.variance.deltaPct, outlierCap);
      maxPct = Math.max(maxPct, Math.abs(clamped.displayValue));
    }
  }
  if (manualMax > 0) {
    maxPrim = manualMax;
  }
  if (maxPrim === minPrim) {
    maxPrim = 1;
  }
  if (maxAbsDelta === 0) {
    maxAbsDelta = 1;
  }
  return {minPrim, maxPrim, maxAbsDelta, maxPct};
}

interface BarPanelRenderParams {
  readonly host: HTMLElement;
  readonly points: readonly IbcsDataPoint[];
  readonly width: number;
  readonly height: number;
  readonly globalDomains: GlobalDomains;
  readonly unit: UnitScaleContext;
  readonly palette: IbcsPalette;
  readonly dataset: IbcsRenderContext['dataset'];
  readonly hasComparison: boolean;
  readonly showAbs: boolean;
  readonly showPct: boolean;
  readonly outlierCap: number;
  readonly isCrossfilterEnabled: boolean;
  readonly tooltip: IbcsTooltip | null;
}

function renderBarPanelSvg(params: BarPanelRenderParams): void {
  const {
    host,
    points,
    width,
    height,
    globalDomains,
    unit,
    palette,
    dataset,
    hasComparison,
    showAbs,
    showPct,
    outlierCap,
    isCrossfilterEnabled,
    tooltip,
  } = params;

  const svg = svgEl('svg', {
    'width': width,
    'height': height,
    'viewBox': `0 0 ${width} ${height}`,
    'style': `display:block;font-family:${IBCS_TYPOGRAPHY.fontFamily};user-select:none;`,
    'role': 'img',
    'aria-label': 'IBCS Structural Variance Bar Chart',
  });
  host.appendChild(svg);

  barHatchCounter += 1;
  const hatchId = `ibcs-bar-hatch-${barHatchCounter}`;
  appendForecastHatchDef(svg, hatchId, palette);

  const cmpCode = dataset.mapping.comparisonRole;
  const cmpLabel = getScenarioLabel(dataset.mapping, cmpCode);
  const acLabel = getScenarioLabel(dataset.mapping, 'AC');
  const topHeaderH = 20;
  const bottomPad = 6;
  const plotH = Math.max(60, height - topHeaderH - bottomPad);

  // Horizontal column partitioning: Category | Primary | Δ | Δ%
  const labelW = Math.min(150, Math.max(76, Math.round(width * 0.24)));
  const gap = 14;
  const rightPad = 10;
  const remainingW = Math.max(120, width - labelW - rightPad);

  const absRatio = showAbs ? (showPct ? 0.26 : 0.34) : 0;
  const pctRatio = showPct ? 0.24 : 0;
  const primRatio = 1 - absRatio - pctRatio;

  const primStart = labelW + 4;
  const primW = Math.max(60, remainingW * primRatio - (showAbs || showPct ? gap : 0));
  const absStart = primStart + primW + gap;
  const absW = showAbs ? Math.max(54, remainingW * absRatio - (showPct ? gap : 0)) : 0;
  const pctStart = absStart + absW + (showAbs ? gap : 0);
  const pctW = showPct ? Math.max(52, remainingW * pctRatio) : 0;

  const yBand = scaleBand<string>()
    .domain(points.map((p) => `${p.index}:${p.category}`))
    .range([topHeaderH, topHeaderH + plotH])
    .paddingInner(0.2)
    .paddingOuter(0.1);

  const bandH = yBand.bandwidth();
  const primBarH = Math.min(20, Math.max(7, bandH * 0.54));
  const refBarH = Math.min(17, Math.max(6, bandH * 0.46));
  const refShiftY = Math.max(2, primBarH * 0.22);

  // Shared scales (IBCS CHECK: always zero-anchored for primary).
  const xPrim = scaleLinear()
    .domain([
      globalDomains.minPrim < 0 ? globalDomains.minPrim * 1.15 : 0,
      globalDomains.maxPrim * 1.22,
    ])
    .range([primStart + (globalDomains.minPrim < 0 ? 34 : 2), primStart + primW - 36]);
  const primZeroX = xPrim(0);

  const xAbs = scaleLinear()
    .domain([-globalDomains.maxAbsDelta * 1.1, globalDomains.maxAbsDelta * 1.1])
    .range([absStart + 32, absStart + absW - 32]);
  const absZeroX = xAbs(0);

  const xPct = scaleLinear()
    .domain([-globalDomains.maxPct * 1.12, globalDomains.maxPct * 1.12])
    .range([pctStart + 34, pctStart + pctW - 42]);
  const pctZeroX = xPct(0);

  // Column headers & vertical zero spines.
  svg.appendChild(
    svgEl(
      'text',
      {
        'x': primZeroX,
        'y': 13,
        'fill': palette.textMuted,
        'font-size': IBCS_TYPOGRAPHY.axisSize,
        'font-weight': 600,
      },
      `${acLabel}${unit.unitSuffix ? ` (${unit.unitSuffix})` : ''}`,
    ),
  );
  svg.appendChild(
    svgEl('line', {
      'x1': primZeroX,
      'y1': topHeaderH,
      'x2': primZeroX,
      'y2': topHeaderH + plotH,
      'stroke': palette.axisLine,
      'stroke-width': IBCS_GEOMETRY.axisStrokeWidth,
    }),
  );

  if (showAbs) {
    svg.appendChild(
      svgEl(
        'text',
        {
          'x': absZeroX,
          'y': 13,
          'text-anchor': 'middle',
          'fill': palette.textMuted,
          'font-size': IBCS_TYPOGRAPHY.axisSize,
          'font-weight': 600,
        },
        `Δ${cmpCode}`,
      ),
    );
    svg.appendChild(
      svgEl('line', {
        'x1': absZeroX,
        'y1': topHeaderH,
        'x2': absZeroX,
        'y2': topHeaderH + plotH,
        'stroke': palette.zeroLine,
        'stroke-width': IBCS_GEOMETRY.zeroLineStrokeWidth,
      }),
    );
  }

  if (showPct) {
    svg.appendChild(
      svgEl(
        'text',
        {
          'x': pctZeroX,
          'y': 13,
          'text-anchor': 'middle',
          'fill': palette.textMuted,
          'font-size': IBCS_TYPOGRAPHY.axisSize,
          'font-weight': 600,
        },
        `Δ${cmpCode}%`,
      ),
    );
    svg.appendChild(
      svgEl('line', {
        'x1': pctZeroX,
        'y1': topHeaderH,
        'x2': pctZeroX,
        'y2': topHeaderH + plotH,
        'stroke': palette.zeroLine,
        'stroke-width': IBCS_GEOMETRY.zeroLineStrokeWidth,
      }),
    );
  }

  // Render rows.
  const maxLabelChars = Math.max(8, Math.floor(labelW / 6.8));
  for (const pt of points) {
    const rowY = yBand(`${pt.index}:${pt.category}`) ?? topHeaderH;
    const cy = rowY + bandH / 2;
    const dimmed = isPointCrossfilterDimmed(pt, isCrossfilterEnabled);

    const rowG = svgEl('g', {'style': 'cursor:pointer;'});
    const hitRect = svgEl('rect', {
      'x': 0,
      'y': rowY - 2,
      'width': width,
      'height': bandH + 4,
      'rx': 2,
      'fill': 'transparent',
    });
    rowG.appendChild(hitRect);

    // Category label (right-aligned against primary axis).
    rowG.appendChild(
      svgEl(
        'text',
        {
          'x': labelW - 4,
          'y': cy + 4,
          'text-anchor': 'end',
          'fill': dimmed ? palette.textMuted : palette.textPrimary,
          'font-size': IBCS_TYPOGRAPHY.labelSize,
          'font-weight': 500,
        },
        truncateLabel(pt.category, maxLabelChars),
      ),
    );

    const varColor =
      pt.variance.isFavorable == null
        ? palette.neutralConnector
        : pt.variance.isFavorable
          ? palette.favorable
          : palette.unfavorable;

    // Comparison reference bar (offset behind-above).
    let maxBarRight = primZeroX;
    if (hasComparison && pt.comparisonValue != null) {
      const rx = Math.min(primZeroX, xPrim(pt.comparisonValue));
      const rw = Math.abs(xPrim(pt.comparisonValue) - primZeroX);
      maxBarRight = Math.max(maxBarRight, rx + rw);
      rowG.appendChild(
        createScenarioRect({
          x: rx,
          y: cy - refBarH / 2 - refShiftY,
          width: rw,
          height: refBarH,
          scenario: cmpCode,
          palette,
          hatchPatternId: hatchId,
          dimmed,
        }),
      );
    }

    // Primary AC/FC bar (offset slightly below-front).
    if (pt.primaryValue != null) {
      const px = Math.min(primZeroX, xPrim(pt.primaryValue));
      const pw = Math.abs(xPrim(pt.primaryValue) - primZeroX);
      maxBarRight = Math.max(maxBarRight, px + pw);
      rowG.appendChild(
        createScenarioRect({
          x: px,
          y: hasComparison ? cy - primBarH / 2 + refShiftY * 0.5 : cy - primBarH / 2,
          width: pw,
          height: primBarH,
          scenario: pt.primaryScenario,
          palette,
          hatchPatternId: hatchId,
          dimmed,
        }),
      );
      const valLabelX = pt.primaryValue >= 0 ? maxBarRight + 4 : px - 4;
      rowG.appendChild(
        svgEl(
          'text',
          {
            'x': valLabelX,
            'y': cy + 4,
            'text-anchor': pt.primaryValue >= 0 ? 'start' : 'end',
            'fill': dimmed ? palette.textMuted : palette.textPrimary,
            'font-size': IBCS_TYPOGRAPHY.labelSize,
            'font-weight': 500,
          },
          formatScaledValue(pt.primaryValue, unit),
        ),
      );
    }

    // Absolute variance bar (horizontal).
    if (showAbs && pt.variance.deltaAbs != null) {
      const ax = Math.min(absZeroX, xAbs(pt.variance.deltaAbs));
      const aw = Math.max(1.5, Math.abs(xAbs(pt.variance.deltaAbs) - absZeroX));
      const ah = Math.min(14, Math.max(6, bandH * 0.45));
      rowG.appendChild(
        svgEl('rect', {
          'x': ax,
          'y': cy - ah / 2,
          'width': aw,
          'height': ah,
          'fill': dimmed ? palette.crossfilterDim : varColor,
        }),
      );
      const isPos = pt.variance.deltaAbs >= 0;
      rowG.appendChild(
        svgEl(
          'text',
          {
            'x': isPos ? ax + aw + 4 : ax - 4,
            'y': cy + 4,
            'text-anchor': isPos ? 'start' : 'end',
            'fill': dimmed ? palette.textMuted : palette.textPrimary,
            'font-size': IBCS_TYPOGRAPHY.labelSize,
          },
          formatSignedDelta(pt.variance.deltaAbs, unit),
        ),
      );
    }

    // Relative variance % pin (horizontal).
    if (showPct && pt.variance.deltaPct != null) {
      const clamped = clampPercentOutlier(pt.variance.deltaPct, outlierCap);
      const tipX = xPct(clamped.displayValue);
      const isOutlier = clamped.isOutlierHigh || clamped.isOutlierLow;
      const isPos = clamped.displayValue >= 0;
      rowG.appendChild(
        createVariancePin({
          orientation: 'horizontal',
          baseCoord: pctZeroX,
          tipCoord: tipX,
          crossCoord: cy,
          color: dimmed ? palette.crossfilterDim : varColor,
          isOutlier,
          isPositive: isPos,
        }),
      );
      const labelOffset = isPos ? (isOutlier ? 8 : 6) : (isOutlier ? -8 : -6);
      rowG.appendChild(
        svgEl(
          'text',
          {
            'x': tipX + labelOffset,
            'y': cy + 4,
            'text-anchor': isPos ? 'start' : 'end',
            'fill': dimmed ? palette.textMuted : varColor,
            'font-size': IBCS_TYPOGRAPHY.labelSize,
            'font-weight': 500,
          },
          formatCompactPercent(pt.variance.deltaPct),
        ),
      );
    }

    if (tooltip != null) {
      rowG.addEventListener('mouseenter', (ev: MouseEvent) => {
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
        const title = pt.group != null ? `${pt.group} · ${pt.category}` : pt.category;
        tooltip.show(
          ev,
          title,
          rows,
          isCrossfilterEnabled
            ? 'Click to cross-filter'
            : pt.links.length > 0
              ? 'Click to drill'
              : undefined,
        );
      });
      rowG.addEventListener('mousemove', (ev: MouseEvent) => {
        tooltip.move(ev);
      });
      rowG.addEventListener('mouseleave', () => {
        hitRect.setAttribute('fill', 'transparent');
        tooltip.hide();
      });
    }

    rowG.addEventListener('click', (ev: MouseEvent) => {
      handleIbcsPointClick(ev, pt, isCrossfilterEnabled);
    });

    svg.appendChild(rowG);
  }
}

function sortPoints(
  points: readonly IbcsDataPoint[],
  sortMode: string,
  polarity: MetricPolarity,
): readonly IbcsDataPoint[] {
  if (sortMode === 'query_order') {
    return points;
  }
  const copy = [...points];
  copy.sort((a, b) => {
    switch (sortMode) {
      case 'variance_desc': {
        const av = a.variance.deltaAbs;
        const bv = b.variance.deltaAbs;
        if (av == null || bv == null) {
          return av == null ? (bv == null ? 0 : 1) : -1;
        }
        return polarity === 'lower_is_good' ? av - bv : bv - av;
      }
      case 'variance_abs_desc':
        return (
          Math.abs(b.variance.deltaAbs ?? 0) - Math.abs(a.variance.deltaAbs ?? 0)
        );
      default:
        return (b.primaryValue ?? -Infinity) - (a.primaryValue ?? -Infinity);
    }
  });
  return copy;
}

function buildGroupPanelHeader(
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
  const pct =
    hasCmp && Math.abs(aggCmp) > 1e-9 ? (delta / Math.abs(aggCmp)) * 100 : null;
  const cmpPart = unit.isPercentMetric
    ? `${formatSignedDelta(delta, unit)} vs ${cmpLabel}`
    : `${formatSignedPercent(pct)} vs ${cmpLabel}`;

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
      text: hasCmp
        ? `${formatScaledValue(aggPrim, unit)} (${cmpPart})`
        : formatScaledValue(aggPrim, unit),
    }),
  );
  return bar;
}

function sortGroups(
  groups: readonly string[],
  points: readonly IbcsDataPoint[],
  sortMode: string,
  isPercentMetric: boolean,
): readonly string[] {
  if (sortMode === 'query_order') {
    return groups;
  }
  const sums = new Map<string, number>();
  const counts = new Map<string, number>();
  for (const p of points) {
    if (p.group != null && p.primaryValue != null) {
      sums.set(p.group, (sums.get(p.group) ?? 0) + p.primaryValue);
      counts.set(p.group, (counts.get(p.group) ?? 0) + 1);
    }
  }
  const score = (g: string): number => {
    const s = sums.get(g);
    if (s == null) {
      return -Infinity;
    }
    const c = counts.get(g) ?? 1;
    return isPercentMetric ? s / c : s;
  };
  return [...groups].sort((a, b) => score(b) - score(a));
}

function buildStructuralSummary(
  dataset: IbcsRenderContext['dataset'],
  unit: UnitScaleContext,
): string {
  let sumPrim = 0;
  let primCount = 0;
  let matchedPrim = 0;
  let matchedCmp = 0;
  let matchedCount = 0;
  for (const p of dataset.points) {
    if (p.primaryValue != null) {
      sumPrim += p.primaryValue;
      primCount += 1;
    }
    if (p.primaryValue != null && p.comparisonValue != null) {
      matchedPrim += p.primaryValue;
      matchedCmp += p.comparisonValue;
      matchedCount += 1;
    }
  }
  const aggPrim =
    unit.isPercentMetric && primCount > 0 ? sumPrim / primCount : sumPrim;
  const aggLabel = unit.isPercentMetric ? 'Avg' : 'Total';
  const totalTxt = formatValueWithUnit(aggPrim, unit);
  if (matchedCount === 0) {
    return `${aggLabel} ${totalTxt} across ${dataset.points.length} categories`;
  }
  const aggMatchedPrim = unit.isPercentMetric
    ? matchedPrim / matchedCount
    : matchedPrim;
  const aggMatchedCmp = unit.isPercentMetric
    ? matchedCmp / matchedCount
    : matchedCmp;
  const delta = aggMatchedPrim - aggMatchedCmp;
  const pct =
    Math.abs(aggMatchedCmp) > 1e-9 ? (delta / Math.abs(aggMatchedCmp)) * 100 : null;
  const cmpLabel = getScenarioLabel(dataset.mapping, dataset.mapping.comparisonRole);
  if (unit.isPercentMetric) {
    return `${aggLabel} ${totalTxt} (${formatSignedDelta(delta, unit)} vs ${cmpLabel})`;
  }
  return `${aggLabel} ${totalTxt} (${formatSignedDelta(delta, unit)} / ${formatSignedPercent(pct)} vs ${cmpLabel})`;
}
