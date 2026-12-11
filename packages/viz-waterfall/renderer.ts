/**
 * @fileoverview Renderer for the IBCS Waterfall / Bridge visualization.
 *
 * Supports two IBCS modes and both orientations:
 *   1. Variance Bridge (`variance_bridge`): bridges Comparison total (PL or PY)
 *      to Primary total (AC or FC) via per-category signed variance contributions
 *      (with Top-N + Other folding).
 *   2. Account / P&L Waterfall (`account_waterfall`): bridges multi-measure or
 *      P&L line items (e.g. Gross Revenue − Rebates − Cash Discounts = Net Revenue)
 *      with automatic deduction inversion and intermediate subtotals.
 */

import {
  appendForecastHatchDef,
  buildAccountWaterfall,
  buildVarianceBridge,
  createIbcsHeaderElement,
  createScenarioRect,
  formatDeltaWithUnit,
  formatScaledValue,
  formatSignedDelta,
  formatSignedPercent,
  formatTitleUnit,
  formatValueWithUnit,
  getConfigBoolean,
  getConfigNumber,
  getConfigString,
  getMetricPolarity,
  getNumericValue,
  getScenarioLabel,
  getUnitScaleMode,
  handleIbcsPointClick,
  htmlEl,
  IBCS_GEOMETRY,
  IBCS_TYPOGRAPHY,
  IbcsTooltip,
  resolveIbcsPaletteFromConfig,
  resolveUnitScale,
  scaleBand,
  scaleLinear,
  svgEl,
  truncateLabel,
  type AccountWaterfallInput,
  type BridgeContribution,
  type IbcsDataPoint,
  type IbcsDataset,
  type IbcsLegendItem,
  type IbcsPalette,
  type IbcsRenderContext,
  type LookerVisConfig,
  type TooltipRow,
  type UnitScaleContext,
  type WaterfallStep,
} from '../ibcs-core/index';

let waterfallHatchCounter = 0;

/** Resolves whether the waterfall runs as a Variance Bridge or P&L Waterfall. */
export function resolveWaterfallEffectiveMode(
  config: LookerVisConfig,
  dataset: IbcsDataset,
): 'variance_bridge' | 'account_waterfall' {
  const requestedMode = getConfigString(config, 'bridge_mode', 'auto');
  if (requestedMode === 'account_waterfall') {
    return 'account_waterfall';
  }
  if (requestedMode === 'variance_bridge') {
    return 'variance_bridge';
  }
  const hasComparison = dataset.mapping.comparisonKey != null;
  const multiNonScenarioMeasures =
    dataset.mapping.shape === 'pivoted_scenario' && dataset.measures.length >= 3;
  return multiNonScenarioMeasures || !hasComparison
    ? 'account_waterfall'
    : 'variance_bridge';
}

/** Renders the IBCS Waterfall / Bridge visualization. */
export function renderWaterfall(ctx: IbcsRenderContext): void {
  const {container, dataset, config, width, height, isPrint, isCrossfilterEnabled} =
    ctx;
  const palette = resolveIbcsPaletteFromConfig(config);
  const polarity = getMetricPolarity(config);
  const showHeader = getConfigBoolean(config, 'show_ibcs_header', true);
  const orientation = getConfigString(config, 'orientation', 'horizontal');
  const maxSteps = Math.max(3, getConfigNumber(config, 'max_bridge_steps', 8));
  const manualMax = getConfigNumber(config, 'manual_max_scale', 0);
  const effectiveMode = resolveWaterfallEffectiveMode(config, dataset);

  const {steps, pointByStepLabel, numericValues, summaryLine, legendItems} =
    buildStepsForMode(
      ctx,
      effectiveMode,
      polarity,
      maxSteps,
    );

  const unit = resolveUnitScale({
    values: numericValues,
    mode: getUnitScaleMode(config),
    measureField: dataset.mapping.primaryMeasureField,
    customUnitLabel: getConfigString(config, 'custom_unit_label', ''),
  });

  // --- Optional 3-Line IBCS Header ---
  let headerHeight = 0;
  if (showHeader) {
    const rawShort = dataset.mapping.primaryMeasureField?.label_short ?? '';
    const rawFull = dataset.mapping.primaryMeasureField?.label ?? '';
    const isShortJustScenario = /^(ac|act|fc|rfc|fct|pl|py|ly)$/i.test(rawShort.trim());
    const measureLabel =
      (isShortJustScenario
        ? rawFull.replace(/\b(AC|ACT|FC|rFC|FCT|PL|PY|LY)\b/gi, '').trim()
        : rawShort) ||
      rawFull ||
      'Financial Bridge';
    const unitPart = formatTitleUnit(measureLabel, unit);
    const titleHead = [measureLabel, unitPart].filter((s) => s.length > 0).join(' ');
    const defaultTitle =
      effectiveMode === 'variance_bridge'
        ? `${titleHead} · ${getScenarioLabel(dataset.mapping, dataset.mapping.comparisonRole)} → ${getScenarioLabel(dataset.mapping, 'AC')} Bridge`.trim()
        : `${titleHead} · P&L Contribution Bridge`.trim();

    const headerEl = createIbcsHeaderElement({
      orgLine: getConfigString(config, 'header_org', ''),
      titleLine: getConfigString(config, 'header_title', '') || defaultTitle,
      messageLine:
        getConfigString(config, 'header_message', '') ||
        formatBridgeSummary(summaryLine, steps, unit),
      legendItems,
      palette,
    });
    container.appendChild(headerEl);
    headerHeight = headerEl.getBoundingClientRect().height || 58;
  }

  const svgWrap = htmlEl('div', {
    style: 'flex:1 1 auto;min-height:0;width:100%;position:relative;',
  });
  container.appendChild(svgWrap);

  const plotW = Math.max(260, width - 12);
  const plotH = Math.max(190, height - headerHeight - 16);

  const svg = svgEl('svg', {
    'width': plotW,
    'height': plotH,
    'viewBox': `0 0 ${plotW} ${plotH}`,
    'style': `display:block;font-family:${IBCS_TYPOGRAPHY.fontFamily};user-select:none;`,
    'role': 'img',
    'aria-label': 'IBCS Waterfall Bridge Chart',
  });
  svgWrap.appendChild(svg);

  waterfallHatchCounter += 1;
  const hatchId = `ibcs-wf-hatch-${waterfallHatchCounter}`;
  appendForecastHatchDef(svg, hatchId, palette);

  const tooltip = isPrint ? null : new IbcsTooltip(container, palette);

  if (orientation === 'vertical') {
    renderVerticalWaterfall({
      svg,
      steps,
      width: plotW,
      height: plotH,
      unit,
      palette,
      hatchId,
      manualMax,
      pointByStepLabel,
      isCrossfilterEnabled,
      tooltip,
    });
  } else {
    renderHorizontalWaterfall({
      svg,
      steps,
      width: plotW,
      height: plotH,
      unit,
      palette,
      hatchId,
      manualMax,
      pointByStepLabel,
      isCrossfilterEnabled,
      tooltip,
    });
  }
}

interface BridgeBuildResult {
  readonly steps: readonly WaterfallStep[];
  readonly pointByStepLabel: ReadonlyMap<string, IbcsDataPoint>;
  readonly numericValues: readonly number[];
  readonly summaryLine: string;
  readonly legendItems: readonly IbcsLegendItem[];
}

function buildStepsForMode(
  ctx: IbcsRenderContext,
  mode: 'variance_bridge' | 'account_waterfall',
  polarity: ReturnType<typeof getMetricPolarity>,
  maxSteps: number,
): BridgeBuildResult {
  const {dataset, data, config} = ctx;
  const pointByStepLabel = new Map<string, IbcsDataPoint>();
  const cmpCode = dataset.mapping.comparisonRole;
  const cmpLabel = getScenarioLabel(dataset.mapping, cmpCode);
  const acLabel = getScenarioLabel(dataset.mapping, 'AC');
  const fcLabel = getScenarioLabel(dataset.mapping, 'FC');

  if (mode === 'variance_bridge' && dataset.mapping.comparisonKey != null) {
    let startTotal = 0;
    const byCategory = new Map<string, number>();
    for (const pt of dataset.points) {
      if (pt.comparisonValue != null) {
        startTotal += pt.comparisonValue;
      }
      if (pt.primaryValue != null || pt.comparisonValue != null) {
        const contribution = (pt.primaryValue ?? 0) - (pt.comparisonValue ?? 0);
        byCategory.set(
          pt.category,
          (byCategory.get(pt.category) ?? 0) + contribution,
        );
        if (!pointByStepLabel.has(pt.category)) {
          pointByStepLabel.set(pt.category, pt);
        }
      }
    }

    const contributions: BridgeContribution[] = [];
    for (const [label, delta] of byCategory.entries()) {
      contributions.push({label, delta});
    }

    const endLabel = dataset.hasForecast ? `${acLabel}/${fcLabel}` : acLabel;
    const steps = buildVarianceBridge({
      startLabel: cmpLabel,
      startValue: startTotal,
      startScenario: cmpCode,
      endLabel,
      endScenario: dataset.hasForecast ? 'FC' : 'AC',
      contributions,
      polarity,
      maxCategories: maxSteps,
    });

    const numericValues = steps.flatMap((s) => [s.startY, s.endY, s.value]);
    const legendItems: IbcsLegendItem[] = [
      {scenario: cmpCode, label: cmpLabel},
      {scenario: dataset.hasForecast ? 'FC' : 'AC', label: endLabel},
    ];
    return {
      steps,
      pointByStepLabel,
      numericValues,
      summaryLine: `${cmpLabel} → ${endLabel}`,
      legendItems,
    };
  }

  // Account / P&L Contribution Waterfall Mode.
  const deductionTerms = parseTerms(
    getConfigString(
      config,
      'deduction_labels',
      'rebate,discount,cost,cogs,tax,expense,opex,deduction,fee',
    ),
  );
  const subtotalTerms = parseTerms(
    getConfigString(
      config,
      'subtotal_labels',
      'net,margin,ebit,ebitda,profit,total,subtotal',
    ),
  );

  const items: AccountWaterfallInput[] = [];
  if (dataset.mapping.shape === 'pivoted_scenario' && dataset.measures.length >= 2) {
    // Sum each Looker measure across rows for the active AC pivot (e.g. Gross -> Rebates -> Cash Discounts -> Net -> Margin).
    const pivotKey = dataset.mapping.acKey ?? dataset.mapping.comparisonKey ?? undefined;
    for (let i = 0; i < dataset.measures.length; i++) {
      const m = dataset.measures[i];
      let sum = 0;
      for (const row of data) {
        const val = getNumericValue(row, m.name, pivotKey);
        if (val != null) {
          sum += val;
        }
      }
      const label = m.label_short || m.label || m.name;
      const lower = label.toLowerCase();
      items.push({
        label,
        value: sum,
        isDeduction: i > 0 && matchesAnyTerm(lower, deductionTerms),
        isSubtotal: i > 0 && matchesAnyTerm(lower, subtotalTerms),
      });
    }
  } else {
    // Use dimension rows directly as waterfall steps.
    for (let i = 0; i < dataset.points.length; i++) {
      const pt = dataset.points[i];
      if (pt.primaryValue == null) {
        continue;
      }
      const lower = pt.category.toLowerCase();
      pointByStepLabel.set(pt.category, pt);
      items.push({
        label: pt.category,
        value: pt.primaryValue,
        isDeduction: i > 0 && matchesAnyTerm(lower, deductionTerms),
        isSubtotal: i > 0 && matchesAnyTerm(lower, subtotalTerms),
      });
    }
  }

  const steps = buildAccountWaterfall({items, polarity, scenario: 'AC'});
  const numericValues = steps.flatMap((s) => [s.startY, s.endY, s.value]);
  return {
    steps,
    pointByStepLabel,
    numericValues,
    summaryLine: 'P&L Waterfall',
    legendItems: [{scenario: 'AC', label: acLabel}],
  };
}

interface RenderWaterfallSvgParams {
  readonly svg: SVGSVGElement;
  readonly steps: readonly WaterfallStep[];
  readonly width: number;
  readonly height: number;
  readonly unit: UnitScaleContext;
  readonly palette: IbcsPalette;
  readonly hatchId: string;
  readonly manualMax: number;
  readonly pointByStepLabel: ReadonlyMap<string, IbcsDataPoint>;
  readonly isCrossfilterEnabled: boolean;
  readonly tooltip: IbcsTooltip | null;
}

function renderHorizontalWaterfall(params: RenderWaterfallSvgParams): void {
  const {
    svg,
    steps,
    width,
    height,
    unit,
    palette,
    hatchId,
    manualMax,
    pointByStepLabel,
    isCrossfilterEnabled,
    tooltip,
  } = params;

  const leftPad = 18;
  const rightPad = 18;
  const topPad = 24;
  const bottomPad = 42;
  const plotW = Math.max(160, width - leftPad - rightPad);
  const plotH = Math.max(110, height - topPad - bottomPad);

  const xBand = scaleBand<string>()
    .domain(steps.map((s, idx) => `${idx}:${s.label}`))
    .range([leftPad, leftPad + plotW])
    .paddingInner(0.28)
    .paddingOuter(0.12);

  let minV = 0;
  let maxV = 0;
  for (const s of steps) {
    minV = Math.min(minV, s.startY, s.endY);
    maxV = Math.max(maxV, s.startY, s.endY);
  }
  if (manualMax > 0) {
    maxV = manualMax;
  }
  if (maxV === minV) {
    maxV = 1;
  }

  const yScale = scaleLinear()
    .domain([minV < 0 ? minV * 1.15 : 0, maxV * 1.14])
    .range([topPad + plotH, topPad]);
  const zeroY = yScale(0);

  // Zero baseline.
  svg.appendChild(
    svgEl('line', {
      'x1': leftPad,
      'y1': zeroY,
      'x2': leftPad + plotW,
      'y2': zeroY,
      'stroke': palette.axisLine,
      'stroke-width': IBCS_GEOMETRY.axisStrokeWidth,
    }),
  );

  const bw = xBand.bandwidth();
  const maxChars = Math.max(6, Math.floor(bw / 6.2));

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const x = xBand(`${i}:${step.label}`) ?? leftPad;
    const cx = x + bw / 2;

    // Connector line from previous step's endY to current step's startY (or endY for subtotal/end).
    if (i > 0) {
      const prev = steps[i - 1];
      const prevX = (xBand(`${i - 1}:${prev.label}`) ?? leftPad) + bw;
      const connVal =
        step.kind === 'delta' ? step.startY : prev.endY;
      const connY = yScale(connVal);
      svg.appendChild(
        svgEl('line', {
          'x1': prevX,
          'y1': connY,
          'x2': x,
          'y2': connY,
          'stroke': palette.neutralConnector,
          'stroke-width': IBCS_GEOMETRY.connectorStrokeWidth,
          'stroke-dasharray': '2,2',
        }),
      );
    }

    const g = svgEl('g', {'style': 'cursor:pointer;'});
    const topY = Math.min(yScale(step.startY), yScale(step.endY));
    const barH = Math.max(2, Math.abs(yScale(step.endY) - yScale(step.startY)));

    const stepColor =
      step.isFavorable == null
        ? palette.subtotalFill
        : step.isFavorable
          ? palette.favorable
          : palette.unfavorable;

    if (step.kind === 'start' || step.kind === 'end' || step.kind === 'subtotal') {
      g.appendChild(
        createScenarioRect({
          x,
          y: topY,
          width: bw,
          height: barH,
          scenario: step.scenario ?? 'AC',
          palette,
          hatchPatternId: hatchId,
        }),
      );
    } else {
      g.appendChild(
        svgEl('rect', {
          'x': x,
          'y': topY,
          'width': bw,
          'height': barH,
          'fill': stepColor,
        }),
      );
    }

    // Value label.
    const isNegativeBar =
      step.kind === 'delta' ? step.value < 0 : step.endY < 0;
    const labelText =
      step.kind === 'delta'
        ? formatSignedDelta(step.value, unit)
        : formatScaledValue(step.value, unit);
    const valY = isNegativeBar ? topY + barH + 12 : topY - 5;
    g.appendChild(
      svgEl(
        'text',
        {
          'x': cx,
          'y': valY,
          'text-anchor': 'middle',
          'fill': step.kind === 'delta' ? stepColor : palette.textPrimary,
          'font-size': IBCS_TYPOGRAPHY.labelSize,
          'font-weight': step.kind === 'delta' ? 600 : 700,
        },
        labelText,
      ),
    );

    // Category label under axis.
    g.appendChild(
      svgEl(
        'text',
        {
          'x': cx,
          'y': topPad + plotH + 16,
          'text-anchor': 'middle',
          'fill': palette.textPrimary,
          'font-size': IBCS_TYPOGRAPHY.axisSize,
          'font-weight': step.kind === 'delta' ? 400 : 700,
        },
        truncateLabel(step.label, maxChars),
      ),
    );

    attachStepEvents(
      g,
      step,
      unit,
      stepColor,
      pointByStepLabel.get(step.label),
      isCrossfilterEnabled,
      tooltip,
    );
    svg.appendChild(g);
  }
}

function renderVerticalWaterfall(params: RenderWaterfallSvgParams): void {
  const {
    svg,
    steps,
    width,
    height,
    unit,
    palette,
    hatchId,
    manualMax,
    pointByStepLabel,
    isCrossfilterEnabled,
    tooltip,
  } = params;

  const labelW = Math.min(165, Math.max(90, Math.round(width * 0.28)));
  const rightPad = 56;
  const topPad = 12;
  const bottomPad = 14;
  const plotW = Math.max(120, width - labelW - rightPad);
  const plotH = Math.max(140, height - topPad - bottomPad);

  const yBand = scaleBand<string>()
    .domain(steps.map((s, idx) => `${idx}:${s.label}`))
    .range([topPad, topPad + plotH])
    .paddingInner(0.24)
    .paddingOuter(0.1);

  let minV = 0;
  let maxV = 0;
  for (const s of steps) {
    minV = Math.min(minV, s.startY, s.endY);
    maxV = Math.max(maxV, s.startY, s.endY);
  }
  if (manualMax > 0) {
    maxV = manualMax;
  }
  if (maxV === minV) {
    maxV = 1;
  }

  const xScale = scaleLinear()
    .domain([minV < 0 ? minV * 1.15 : 0, maxV * 1.16])
    .range([labelW + (minV < 0 ? 46 : 4), labelW + plotW]);
  const zeroX = xScale(0);

  svg.appendChild(
    svgEl('line', {
      'x1': zeroX,
      'y1': topPad,
      'x2': zeroX,
      'y2': topPad + plotH,
      'stroke': palette.axisLine,
      'stroke-width': IBCS_GEOMETRY.axisStrokeWidth,
    }),
  );

  const bh = yBand.bandwidth();
  const maxChars = Math.max(10, Math.floor(labelW / 6.8));

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const y = yBand(`${i}:${step.label}`) ?? topPad;
    const cy = y + bh / 2;

    if (i > 0) {
      const prev = steps[i - 1];
      const prevBottom = (yBand(`${i - 1}:${prev.label}`) ?? topPad) + bh;
      const connX = xScale(step.kind === 'delta' ? step.startY : prev.endY);
      svg.appendChild(
        svgEl('line', {
          'x1': connX,
          'y1': prevBottom,
          'x2': connX,
          'y2': y,
          'stroke': palette.neutralConnector,
          'stroke-width': IBCS_GEOMETRY.connectorStrokeWidth,
          'stroke-dasharray': '2,2',
        }),
      );
    }

    const g = svgEl('g', {'style': 'cursor:pointer;'});
    const leftX = Math.min(xScale(step.startY), xScale(step.endY));
    const barW = Math.max(2, Math.abs(xScale(step.endY) - xScale(step.startY)));
    const stepColor =
      step.isFavorable == null
        ? palette.subtotalFill
        : step.isFavorable
          ? palette.favorable
          : palette.unfavorable;

    g.appendChild(
      svgEl(
        'text',
        {
          'x': labelW - 6,
          'y': cy + 4,
          'text-anchor': 'end',
          'fill': palette.textPrimary,
          'font-size': IBCS_TYPOGRAPHY.labelSize,
          'font-weight': step.kind === 'delta' ? 400 : 700,
        },
        truncateLabel(step.label, maxChars),
      ),
    );

    if (step.kind === 'start' || step.kind === 'end' || step.kind === 'subtotal') {
      g.appendChild(
        createScenarioRect({
          x: leftX,
          y,
          width: barW,
          height: bh,
          scenario: step.scenario ?? 'AC',
          palette,
          hatchPatternId: hatchId,
        }),
      );
    } else {
      g.appendChild(
        svgEl('rect', {
          'x': leftX,
          'y': y,
          'width': barW,
          'height': bh,
          'fill': stepColor,
        }),
      );
    }

    const labelText =
      step.kind === 'delta'
        ? formatSignedDelta(step.value, unit)
        : formatScaledValue(step.value, unit);
    const placeLeft = step.kind !== 'delta' && step.endY < 0;
    g.appendChild(
      svgEl(
        'text',
        {
          'x': placeLeft ? leftX - 5 : leftX + barW + 5,
          'y': cy + 4,
          'text-anchor': placeLeft ? 'end' : 'start',
          'fill': step.kind === 'delta' ? stepColor : palette.textPrimary,
          'font-size': IBCS_TYPOGRAPHY.labelSize,
          'font-weight': step.kind === 'delta' ? 600 : 700,
        },
        labelText,
      ),
    );

    attachStepEvents(
      g,
      step,
      unit,
      stepColor,
      pointByStepLabel.get(step.label),
      isCrossfilterEnabled,
      tooltip,
    );
    svg.appendChild(g);
  }
}

function attachStepEvents(
  g: SVGGElement,
  step: WaterfallStep,
  unit: UnitScaleContext,
  stepColor: string,
  point: IbcsDataPoint | undefined,
  isCrossfilterEnabled: boolean,
  tooltip: IbcsTooltip | null,
): void {
  if (tooltip != null) {
    g.addEventListener('mouseenter', (ev: MouseEvent) => {
      const rows: TooltipRow[] = [
        {
          label: step.kind === 'delta' ? 'Contribution' : 'Total',
          value:
            step.kind === 'delta'
              ? formatDeltaWithUnit(step.value, unit)
              : formatValueWithUnit(step.value, unit),
          color: step.kind === 'delta' ? stepColor : undefined,
        },
      ];
      if (step.kind === 'delta') {
        rows.push({
          label: 'Running Total',
          value: formatValueWithUnit(step.endY, unit),
        });
      }
      const hint =
        point != null
          ? isCrossfilterEnabled
            ? 'Click to cross-filter'
            : point.links.length > 0
              ? 'Click to drill'
              : undefined
          : undefined;
      tooltip.show(ev, step.label, rows, hint);
    });
    g.addEventListener('mousemove', (ev: MouseEvent) => {
      tooltip.move(ev);
    });
    g.addEventListener('mouseleave', () => {
      tooltip.hide();
    });
  }

  if (point != null) {
    g.addEventListener('click', (ev: MouseEvent) => {
      handleIbcsPointClick(ev, point, isCrossfilterEnabled);
    });
  }
}

function parseTerms(raw: string): readonly string[] {
  return raw
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length > 0);
}

function matchesAnyTerm(labelLower: string, terms: readonly string[]): boolean {
  return terms.some((t) => {
    const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:e?s)?(?:$|[^a-z0-9])`).test(
      labelLower,
    );
  });
}

function formatBridgeSummary(
  prefix: string,
  steps: readonly WaterfallStep[],
  unit: UnitScaleContext,
): string {
  if (steps.length < 2) {
    return prefix;
  }
  const first = steps[0];
  const last = steps[steps.length - 1];
  const netDelta = last.value - first.value;
  const pct =
    Math.abs(first.value) > 1e-9 ? (netDelta / Math.abs(first.value)) * 100 : null;
  const endTxt = formatValueWithUnit(last.value, unit);
  if (unit.isPercentMetric) {
    return `${first.label}: ${formatScaledValue(first.value, unit)} → ${last.label}: ${endTxt} (${formatSignedDelta(netDelta, unit)})`.trim();
  }
  return `${first.label}: ${formatScaledValue(first.value, unit)} → ${last.label}: ${endTxt} (${formatSignedDelta(netDelta, unit)} / ${formatSignedPercent(pct)})`.trim();
}
