/**
 * @fileoverview Renderer for the IBCS Financial / P&L Variance Table.
 *
 * Implements IBCS-compliant tabular reporting (CONDENSE & SIMPLIFY):
 * - Clean horizontal hairlines without heavy vertical borders
 * - Multi-dimension indented hierarchies with bold parent subtotals
 * - Configurable Grand Total row (top / bottom / hidden)
 * - Inline SVG primary/comparison bars, diverging Δ bars, and Δ% variance pins
 *   sharing consistent column-wide scales (IBCS CHECK)
 * - Looker `printSize` height reporting for full-table PDF exports
 */

import {
  appendForecastHatchDef,
  clampPercentOutlier,
  computeVariance,
  createIbcsHeaderElement,
  createScenarioRect,
  createVariancePin,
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
  IBCS_TYPOGRAPHY,
  isPointCrossfilterDimmed,
  resolveIbcsPaletteFromConfig,
  resolveUnitScale,
  scaleLinear,
  svgEl,
  type IbcsDataPoint,
  type IbcsLegendItem,
  type IbcsPalette,
  type IbcsRenderContext,
  type MetricPolarity,
  type UnitScaleContext,
  type VarianceResult,
} from '../ibcs-core/index';

let tableHatchCounter = 0;

interface TableRowModel {
  readonly label: string;
  readonly depth: number;
  readonly isTotal: boolean;
  readonly isSubtotal: boolean;
  readonly primaryValue: number | null;
  readonly primaryScenario: 'AC' | 'FC';
  readonly comparisonValue: number | null;
  readonly variance: VarianceResult;
  readonly point?: IbcsDataPoint;
}

/** Renders the IBCS Financial / P&L Variance Table. */
export function renderIbcsTable(ctx: IbcsRenderContext): void {
  const {container, dataset, config, isPrint, isCrossfilterEnabled} = ctx;
  const palette = resolveIbcsPaletteFromConfig(config);
  const polarity = getMetricPolarity(config);
  const showHeader = getConfigBoolean(config, 'show_ibcs_header', true);
  const showInlinePrimBar = getConfigBoolean(config, 'show_inline_primary_bar', true);
  const showInlineVarBar = getConfigBoolean(config, 'show_inline_delta_bar', true);
  const showInlinePctPin = getConfigBoolean(config, 'show_inline_pct_pin', true);
  const totalPos = getConfigString(config, 'total_row_position', 'top');
  const enableHierarchy = getConfigBoolean(config, 'enable_hierarchy', true);
  const sortBy = getConfigString(config, 'sort_by', 'primary_desc');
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
      'Financial Statement';
    const defaultTitle = [
      measureLabel,
      formatTitleUnit(measureLabel, unit),
      hasComparison ? `· ${acLabel} vs ${cmpLabel}` : '',
    ]
      .filter((s) => s.length > 0)
      .join(' ');

    const headerEl = createIbcsHeaderElement({
      orgLine: getConfigString(config, 'header_org', ''),
      titleLine: getConfigString(config, 'header_title', '') || defaultTitle,
      messageLine:
        getConfigString(config, 'header_message', '') ||
        buildTableSummary(dataset.points, unit, cmpLabel, hasComparison),
      legendItems,
      palette,
    });
    container.appendChild(headerEl);
    headerHeight = headerEl.getBoundingClientRect().height || 58;
  }

  // Build hierarchical or flat table row models.
  const rows = buildTableRows({
    points: dataset.points,
    hasMultiDim: enableHierarchy && dataset.dimensions.length >= 2,
    totalPos,
    sortBy,
    polarity,
    isPercentMetric: unit.isPercentMetric,
  });

  // Compute shared column scales (exclude grand total so detail bars aren't dwarfed).
  const scaleRows = rows.filter((r) => !r.isTotal);
  const scaleSource = scaleRows.length > 0 ? scaleRows : rows;

  let minPrim = 0;
  let maxPrim = 0;
  let maxAbsDelta = 0;
  let maxPct = 10;
  for (const r of scaleSource) {
    if (r.primaryValue != null) {
      minPrim = Math.min(minPrim, r.primaryValue);
      maxPrim = Math.max(maxPrim, r.primaryValue);
    }
    if (r.comparisonValue != null) {
      minPrim = Math.min(minPrim, r.comparisonValue);
      maxPrim = Math.max(maxPrim, r.comparisonValue);
    }
    if (r.variance.deltaAbs != null) {
      maxAbsDelta = Math.max(maxAbsDelta, Math.abs(r.variance.deltaAbs));
    }
    if (r.variance.deltaPct != null) {
      const clamped = clampPercentOutlier(r.variance.deltaPct, outlierCap);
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

  // Scrollable table wrapper (expanded automatically when `isPrint`).
  const scroller = htmlEl('div', {
    style: [
      'flex:1 1 auto',
      'min-height:0',
      'width:100%',
      isPrint ? 'overflow:visible' : 'overflow:auto',
    ].join(';'),
  });
  container.appendChild(scroller);

  const table = htmlEl('table', {
    style: [
      'width:100%',
      'border-collapse:collapse',
      `font-family:${IBCS_TYPOGRAPHY.fontFamily}`,
      `font-size:${IBCS_TYPOGRAPHY.tableCellSize}px`,
      `color:${palette.textPrimary}`,
      'font-variant-numeric:tabular-nums',
    ].join(';'),
  });
  scroller.appendChild(table);

  // --- Table Header ---
  const thead = htmlEl('thead');
  const headTr = htmlEl('tr', {
    style: `border-bottom:2px solid ${palette.axisLine};background:${palette.surfaceBg};position:sticky;top:0;z-index:2;`,
  });

  const dimHeaderLabel = dataset.dimensions
    .map((d) => d.label_short || d.label || d.name)
    .join(' / ');
  headTr.appendChild(createTh(dimHeaderLabel || 'Category', 'left', palette));
  headTr.appendChild(createTh(acLabel, 'right', palette));
  if (hasComparison) {
    headTr.appendChild(createTh(cmpLabel, 'right', palette));
  }
  if (showInlinePrimBar) {
    headTr.appendChild(
      createTh(
        hasComparison ? `${acLabel} vs ${cmpLabel}` : acLabel,
        'center',
        palette,
        'width:104px;',
      ),
    );
  }
  if (hasComparison) {
    headTr.appendChild(createTh(`Δ${cmpCode}`, 'right', palette));
    if (showInlineVarBar) {
      headTr.appendChild(createTh(`Δ${cmpCode} Bar`, 'center', palette, 'width:94px;'));
    }
    headTr.appendChild(createTh(`Δ${cmpCode}%`, 'right', palette));
    if (showInlinePctPin) {
      headTr.appendChild(createTh(`Δ${cmpCode}% Pin`, 'center', palette, 'width:88px;'));
    }
  }
  thead.appendChild(headTr);
  table.appendChild(thead);

  // --- Table Body ---
  const tbody = htmlEl('tbody');
  const xPrimInline = scaleLinear()
    .domain([minPrim < 0 ? minPrim * 1.05 : 0, maxPrim * 1.05])
    .range([2, 96]);
  const xAbsInline = scaleLinear()
    .domain([-maxAbsDelta * 1.05, maxAbsDelta * 1.05])
    .range([4, 86]);
  const xPctInline = scaleLinear()
    .domain([-maxPct * 1.05, maxPct * 1.05])
    .range([8, 76]);

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const dimmed =
      row.point != null
        ? isPointCrossfilterDimmed(row.point, isCrossfilterEnabled)
        : false;
    const isBold = row.isTotal || row.isSubtotal;
    const borderBottom = row.isTotal
      ? `2px solid ${palette.axisLine}`
      : row.isSubtotal
        ? `1.2px solid ${palette.dividerLine}`
        : `1px solid ${palette.borderLight}`;
    const bg = row.isTotal
      ? palette.hoverHighlight
      : row.isSubtotal
        ? palette.rowStripe
        : palette.surfaceBg;

    const tr = htmlEl('tr', {
      style: [
        `border-bottom:${borderBottom}`,
        `background:${bg}`,
        `font-weight:${isBold ? 700 : 400}`,
        `opacity:${dimmed ? 0.45 : 1}`,
        row.point != null ? 'cursor:pointer;' : '',
      ].join(';'),
    });

    if (row.point != null) {
      const targetPoint = row.point;
      tr.addEventListener('mouseenter', () => {
        if (!row.isTotal) {
          tr.style.background = palette.hoverHighlight;
        }
      });
      tr.addEventListener('mouseleave', () => {
        tr.style.background = bg;
      });
      tr.addEventListener('click', (ev: MouseEvent) => {
        handleIbcsPointClick(ev, targetPoint, isCrossfilterEnabled);
      });
    }

    // 1. Structure label (indented by depth).
    const indentPx = 6 + row.depth * 14;
    tr.appendChild(
      htmlEl('td', {
        style: `padding:5px 8px 5px ${indentPx}px;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:220px;`,
        text: row.label,
      }),
    );

    // 2. Primary numeric cell.
    tr.appendChild(
      createNumericTd(formatScaledValue(row.primaryValue, unit), palette.textPrimary),
    );

    // 3. Comparison numeric cell.
    if (hasComparison) {
      tr.appendChild(
        createNumericTd(
          formatScaledValue(row.comparisonValue, unit),
          palette.textSecondary,
        ),
      );
    }

    // 4. Inline Primary vs Comparison SVG Bar (omitted on Grand Total row to preserve detail scale).
    if (showInlinePrimBar) {
      const td = htmlEl('td', {style: 'padding:3px 4px;text-align:center;'});
      if (!row.isTotal && (row.primaryValue != null || row.comparisonValue != null)) {
        td.appendChild(
          createInlineComparisonSvg({
            primary: row.primaryValue,
            comparison: hasComparison ? row.comparisonValue : null,
            primaryScenario: row.primaryScenario,
            cmpCode,
            xScale: xPrimInline,
            palette,
          }),
        );
      }
      tr.appendChild(td);
    }

    const varColor =
      row.variance.isFavorable == null
        ? palette.textMuted
        : row.variance.isFavorable
          ? palette.favorable
          : palette.unfavorable;

    if (hasComparison) {
      // 5. Absolute Variance numeric cell.
      tr.appendChild(
        createNumericTd(formatSignedDelta(row.variance.deltaAbs, unit), varColor),
      );

      // 6. Inline Diverging Variance Bar.
      if (showInlineVarBar) {
        const td = htmlEl('td', {style: 'padding:3px 4px;text-align:center;'});
        if (!row.isTotal && row.variance.deltaAbs != null) {
          td.appendChild(
            createInlineDeltaBarSvg(
              row.variance.deltaAbs,
              xAbsInline,
              varColor,
              palette,
            ),
          );
        }
        tr.appendChild(td);
      }

      // 7. Relative Variance % numeric cell.
      tr.appendChild(
        createNumericTd(
          row.variance.deltaPct != null
            ? formatSignedPercent(row.variance.deltaPct, 1)
            : 'n/a',
          varColor,
        ),
      );

      // 8. Inline Relative Variance Pin.
      if (showInlinePctPin) {
        const td = htmlEl('td', {style: 'padding:3px 4px;text-align:center;'});
        if (row.variance.deltaPct != null) {
          td.appendChild(
            createInlinePinSvg(
              row.variance.deltaPct,
              outlierCap,
              xPctInline,
              varColor,
              palette,
            ),
          );
        }
        tr.appendChild(td);
      }
    }

    tbody.appendChild(tr);
  }

  table.appendChild(tbody);

  // Notify Looker 26.0+ PDF exporter of full expanded table height.
  const expandedHeight = (table.scrollHeight || rows.length * 29 + 36) + headerHeight + 24;
  ctx.reportPrintHeight(expandedHeight);
}

function createTh(
  text: string,
  align: 'left' | 'right' | 'center',
  palette: IbcsPalette,
  extraStyle = '',
): HTMLTableCellElement {
  return htmlEl('th', {
    style: [
      'padding:6px 8px',
      `text-align:${align}`,
      `font-size:${IBCS_TYPOGRAPHY.tableHeaderSize}px`,
      'font-weight:700',
      `color:${palette.textSecondary}`,
      'white-space:nowrap',
      extraStyle,
    ].join(';'),
    text,
  });
}

function createNumericTd(text: string, color: string): HTMLTableCellElement {
  return htmlEl('td', {
    style: `padding:5px 8px;text-align:right;white-space:nowrap;color:${color};`,
    text,
  });
}

function createInlineComparisonSvg(options: {
  readonly primary: number | null;
  readonly comparison: number | null;
  readonly primaryScenario: 'AC' | 'FC';
  readonly cmpCode: 'PL' | 'PY';
  readonly xScale: ReturnType<typeof scaleLinear<number, number>>;
  readonly palette: IbcsPalette;
}): SVGSVGElement {
  const {primary, comparison, primaryScenario, cmpCode, xScale, palette} = options;
  const svg = svgEl('svg', {
    'width': 100,
    'height': 18,
    'viewBox': '0 0 100 18',
    'style': 'display:inline-block;vertical-align:middle;',
  });

  tableHatchCounter += 1;
  const hatchId = `ibcs-tbl-hatch-${tableHatchCounter}`;
  if (primaryScenario === 'FC') {
    appendForecastHatchDef(svg, hatchId, palette);
  }

  const zeroX = xScale(0);
  svg.appendChild(
    svgEl('line', {
      'x1': zeroX,
      'y1': 1,
      'x2': zeroX,
      'y2': 17,
      'stroke': palette.axisLine,
      'stroke-width': 1,
    }),
  );

  if (comparison != null) {
    const endX = xScale(comparison);
    const x = Math.min(zeroX, endX);
    const w = Math.max(1, Math.abs(endX - zeroX));
    svg.appendChild(
      createScenarioRect({
        x,
        y: 2,
        width: w,
        height: 8,
        scenario: cmpCode,
        palette,
        hatchPatternId: hatchId,
      }),
    );
  }
  if (primary != null) {
    const endX = xScale(primary);
    const x = Math.min(zeroX, endX);
    const w = Math.max(1, Math.abs(endX - zeroX));
    svg.appendChild(
      createScenarioRect({
        x,
        y: comparison != null ? 6 : 4,
        width: w,
        height: 9,
        scenario: primaryScenario,
        palette,
        hatchPatternId: hatchId,
      }),
    );
  }
  return svg;
}

function createInlineDeltaBarSvg(
  delta: number,
  xScale: ReturnType<typeof scaleLinear<number, number>>,
  color: string,
  palette: IbcsPalette,
): SVGSVGElement {
  const svg = svgEl('svg', {
    'width': 90,
    'height': 18,
    'viewBox': '0 0 90 18',
    'style': 'display:inline-block;vertical-align:middle;',
  });
  const zeroX = xScale(0);
  svg.appendChild(
    svgEl('line', {
      'x1': zeroX,
      'y1': 1,
      'x2': zeroX,
      'y2': 17,
      'stroke': palette.zeroLine,
      'stroke-width': 1,
    }),
  );
  const valX = xScale(delta);
  const x = Math.min(zeroX, valX);
  const w = Math.max(1.5, Math.abs(valX - zeroX));
  svg.appendChild(
    svgEl('rect', {
      'x': x,
      'y': 4,
      'width': w,
      'height': 10,
      'fill': color,
    }),
  );
  return svg;
}

function createInlinePinSvg(
  pct: number,
  outlierCap: number,
  xScale: ReturnType<typeof scaleLinear<number, number>>,
  color: string,
  palette: IbcsPalette,
): SVGSVGElement {
  const svg = svgEl('svg', {
    'width': 84,
    'height': 18,
    'viewBox': '0 0 84 18',
    'style': 'display:inline-block;vertical-align:middle;',
  });
  const zeroX = xScale(0);
  svg.appendChild(
    svgEl('line', {
      'x1': zeroX,
      'y1': 1,
      'x2': zeroX,
      'y2': 17,
      'stroke': palette.zeroLine,
      'stroke-width': 1,
    }),
  );
  const clamped = clampPercentOutlier(pct, outlierCap);
  const tipX = xScale(clamped.displayValue);
  svg.appendChild(
    createVariancePin({
      orientation: 'horizontal',
      baseCoord: zeroX,
      tipCoord: tipX,
      crossCoord: 9,
      color,
      isOutlier: clamped.isOutlierHigh || clamped.isOutlierLow,
      isPositive: clamped.displayValue >= 0,
    }),
  );
  return svg;
}

function buildTableRows(options: {
  readonly points: readonly IbcsDataPoint[];
  readonly hasMultiDim: boolean;
  readonly totalPos: string;
  readonly sortBy: string;
  readonly polarity: MetricPolarity;
  readonly isPercentMetric: boolean;
}): readonly TableRowModel[] {
  const {points, hasMultiDim, totalPos, sortBy, polarity, isPercentMetric} =
    options;

  let grandPrim = 0;
  let grandPrimCount = 0;
  let grandCmp = 0;
  let grandCmpCount = 0;

  for (const pt of points) {
    if (pt.primaryValue != null) {
      grandPrim += pt.primaryValue;
      grandPrimCount += 1;
    }
    if (pt.comparisonValue != null) {
      grandCmp += pt.comparisonValue;
      grandCmpCount += 1;
    }
  }

  const aggGrandPrim =
    grandPrimCount > 0
      ? isPercentMetric
        ? grandPrim / grandPrimCount
        : grandPrim
      : null;
  const aggGrandCmp =
    grandCmpCount > 0
      ? isPercentMetric
        ? grandCmp / grandCmpCount
        : grandCmp
      : null;

  const grandRow: TableRowModel = {
    label: isPercentMetric ? 'Average' : 'Total',
    depth: 0,
    isTotal: true,
    isSubtotal: false,
    primaryValue: aggGrandPrim,
    primaryScenario: 'AC',
    comparisonValue: aggGrandCmp,
    variance: computeVariance(aggGrandPrim, aggGrandCmp, polarity),
  };

  const bodyRows: TableRowModel[] = [];

  if (hasMultiDim) {
    // Group rows by parent dimension (`hierarchyPath[0]`) with bold parent subtotals.
    const groups = new Map<string, IbcsDataPoint[]>();
    for (const pt of points) {
      const parentKey = pt.hierarchyPath[0] ?? '(Unassigned)';
      const bucket = groups.get(parentKey);
      if (bucket != null) {
        bucket.push(pt);
      } else {
        groups.set(parentKey, [pt]);
      }
    }

    interface GroupAggregate {
      readonly label: string;
      readonly primary: number | null;
      readonly comparison: number | null;
      readonly variance: VarianceResult;
      readonly children: readonly IbcsDataPoint[];
    }

    const aggregates: GroupAggregate[] = [];
    for (const [label, children] of groups.entries()) {
      let sumP = 0;
      let countP = 0;
      let sumC = 0;
      let countC = 0;
      for (const c of children) {
        if (c.primaryValue != null) {
          sumP += c.primaryValue;
          countP += 1;
        }
        if (c.comparisonValue != null) {
          sumC += c.comparisonValue;
          countC += 1;
        }
      }
      const aggP = countP > 0 ? (isPercentMetric ? sumP / countP : sumP) : null;
      const aggC = countC > 0 ? (isPercentMetric ? sumC / countC : sumC) : null;
      aggregates.push({
        label,
        primary: aggP,
        comparison: aggC,
        variance: computeVariance(aggP, aggC, polarity),
        children: sortPointsForTable(children, sortBy, polarity),
      });
    }

    if (sortBy !== 'query_order') {
      aggregates.sort((a, b) =>
        compareForSort(
          a.primary,
          a.variance,
          b.primary,
          b.variance,
          sortBy,
          polarity,
        ),
      );
    }

    for (const grp of aggregates) {
      bodyRows.push({
        label: grp.label,
        depth: 0,
        isTotal: false,
        isSubtotal: true,
        primaryValue: grp.primary,
        primaryScenario: 'AC',
        comparisonValue: grp.comparison,
        variance: grp.variance,
      });
      for (const child of grp.children) {
        const childLabel = child.hierarchyPath.slice(1).join(' · ') || child.category;
        bodyRows.push({
          label: childLabel,
          depth: 1,
          isTotal: false,
          isSubtotal: false,
          primaryValue: child.primaryValue,
          primaryScenario: child.primaryScenario,
          comparisonValue: child.comparisonValue,
          variance: child.variance,
          point: child,
        });
      }
    }
  } else {
    const sorted = sortPointsForTable(points, sortBy, polarity);
    for (const pt of sorted) {
      bodyRows.push({
        label: pt.category,
        depth: 0,
        isTotal: false,
        isSubtotal: false,
        primaryValue: pt.primaryValue,
        primaryScenario: pt.primaryScenario,
        comparisonValue: pt.comparisonValue,
        variance: pt.variance,
        point: pt,
      });
    }
  }

  if (totalPos === 'hidden') {
    return bodyRows;
  }
  if (totalPos === 'bottom') {
    return [...bodyRows, grandRow];
  }
  return [grandRow, ...bodyRows];
}

function sortPointsForTable(
  points: readonly IbcsDataPoint[],
  sortBy: string,
  polarity: MetricPolarity,
): readonly IbcsDataPoint[] {
  if (sortBy === 'query_order') {
    return points;
  }
  return [...points].sort((a, b) =>
    compareForSort(
      a.primaryValue,
      a.variance,
      b.primaryValue,
      b.variance,
      sortBy,
      polarity,
    ),
  );
}

function compareForSort(
  aPrim: number | null,
  aVar: VarianceResult,
  bPrim: number | null,
  bVar: VarianceResult,
  sortBy: string,
  polarity: MetricPolarity,
): number {
  switch (sortBy) {
    case 'variance_desc': {
      const av = aVar.deltaAbs;
      const bv = bVar.deltaAbs;
      if (av == null || bv == null) {
        return av == null ? (bv == null ? 0 : 1) : -1;
      }
      return polarity === 'lower_is_good' ? av - bv : bv - av;
    }
    case 'variance_pct_desc': {
      const av = aVar.deltaPct;
      const bv = bVar.deltaPct;
      if (av == null || bv == null) {
        return av == null ? (bv == null ? 0 : 1) : -1;
      }
      return polarity === 'lower_is_good' ? av - bv : bv - av;
    }
    default:
      return (bPrim ?? -Infinity) - (aPrim ?? -Infinity);
  }
}

function buildTableSummary(
  points: readonly IbcsDataPoint[],
  unit: UnitScaleContext,
  cmpLabel: string,
  hasComparison: boolean,
): string {
  let sumP = 0;
  let countP = 0;
  let sumC = 0;
  let countC = 0;
  for (const pt of points) {
    if (pt.primaryValue != null) {
      sumP += pt.primaryValue;
      countP += 1;
    }
    if (pt.comparisonValue != null) {
      sumC += pt.comparisonValue;
      countC += 1;
    }
  }
  const aggP = unit.isPercentMetric && countP > 0 ? sumP / countP : sumP;
  const aggC = unit.isPercentMetric && countC > 0 ? sumC / countC : sumC;
  const aggLabel = unit.isPercentMetric ? 'Avg' : 'Total';
  const totalTxt = formatValueWithUnit(aggP, unit);
  if (!hasComparison) {
    return `${aggLabel} ${totalTxt} (${points.length} rows)`;
  }
  const delta = aggP - aggC;
  const pct = Math.abs(aggC) > 1e-9 ? (delta / Math.abs(aggC)) * 100 : null;
  if (unit.isPercentMetric) {
    return `${aggLabel} ${totalTxt} (${formatSignedDelta(delta, unit)} vs ${cmpLabel})`;
  }
  return `${aggLabel} ${totalTxt} (${formatSignedDelta(delta, unit)} / ${formatSignedPercent(pct, 1)} vs ${cmpLabel})`;
}
