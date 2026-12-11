/**
 * @fileoverview Renderer for the IBCS Decomposition Tree visualization.
 *
 * Renders executive IBCS tree diagrams in horizontal (left-to-right) or
 * vertical (top-to-bottom) layout with:
 * - Orthogonal IBCS connector branches & mathematical operator badges (`+`, `−`, `×`, `÷`)
 * - Crisp IBCS KPI node cards featuring primary value, color-coded variance badge,
 *   % of parent share pill, and inline scenario micro-bars (AC/FC vs PY/PL)
 * - Interactive expand/collapse toggles on parent branches
 * - Native Looker tooltips, drill menus, cross-filtering, and PDF `printSize`
 */

import {
  appendForecastHatchDef,
  createIbcsHeaderElement,
  createScenarioRect,
  formatScaledValue,
  formatSignedDelta,
  formatSignedPercent,
  formatTitleUnit,
  formatValueWithUnit,
  getConfigBoolean,
  getConfigNumber,
  getConfigString,
  getScenarioLabel,
  getUnitScaleMode,
  handleIbcsPointClick,
  htmlEl,
  IBCS_TYPOGRAPHY,
  IbcsTooltip,
  isPointCrossfilterDimmed,
  resolveIbcsPaletteFromConfig,
  resolveUnitScale,
  svgEl,
  truncateLabel,
  type IbcsLegendItem,
  type IbcsPalette,
  type IbcsRenderContext,
  type TooltipRow,
} from '../ibcs-core/index';
import {
  buildDimensionTree,
  buildKpiFormulaTree,
  resolveTreeMode,
  type IbcsTreeNode,
} from './tree_model';

let treeHatchCounter = 0;

/**
 * Smallest scale at which the tree is auto-fitted into its tile. Below this the
 * 11.5px card text drops under ~8px, so the tree scrolls instead of shrinking.
 */
const MIN_LEGIBLE_SCALE = 0.7;

/** Persists interactive collapsed branch IDs per chart host across re-renders. */
const collapsedStateByContainer = new WeakMap<
  HTMLElement,
  {signature: string; collapsed: Set<string>}
>();

interface PositionedNode {
  readonly node: IbcsTreeNode;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly isCollapsed: boolean;
  readonly children: readonly PositionedNode[];
}

/** Renders the IBCS Decomposition Tree visualization. */
export function renderIbcsTree(ctx: IbcsRenderContext): void {
  const {container, data, dataset, config, width, height, isPrint, isCrossfilterEnabled} =
    ctx;
  const palette = resolveIbcsPaletteFromConfig(config);
  const showHeader = getConfigBoolean(config, 'show_ibcs_header', true);
  const orientation = getConfigString(config, 'orientation', 'horizontal');
  const showNodeBars = getConfigBoolean(config, 'show_node_bars', true);
  const showSharePct = getConfigBoolean(config, 'show_share_pct', true);
  const manualMax = getConfigNumber(config, 'manual_max_scale', 0);
  const unitScaleMode = getUnitScaleMode(config);
  const customUnitLabel = getConfigString(config, 'custom_unit_label', '');

  const mode = resolveTreeMode(config, dataset);
  const unit = resolveUnitScale({
    values: dataset.allNumericValues,
    mode: unitScaleMode,
    measureField: dataset.mapping.primaryMeasureField,
    customUnitLabel,
  });

  const root =
    mode === 'kpi_formula'
      ? buildKpiFormulaTree({
          data,
          dataset,
          config,
          unitScaleMode,
          customUnitLabel,
        })
      : buildDimensionTree({dataset, config, unit});

  const rootSig = `${mode}:${root.id}:${root.children.map((c) => c.id).join(',')}`;
  let state = collapsedStateByContainer.get(container);
  if (state == null || state.signature !== rootSig) {
    const initialCollapsed = new Set<string>();
    // For multi-level dimension hierarchies (> 5 total leaves), expand level-1 + top
    // driver branch by default so the entire tree fits crisply in a dashboard tile.
    if (mode === 'dimension_hierarchy' && countTreeLeaves(root) > 5) {
      for (let i = 1; i < root.children.length; i++) {
        if (root.children[i].children.length > 0) {
          initialCollapsed.add(root.children[i].id);
        }
      }
      const collapseDeep = (node: IbcsTreeNode): void => {
        if (node.depth >= 2 && node.children.length > 0) {
          initialCollapsed.add(node.id);
        }
        for (const ch of node.children) {
          collapseDeep(ch);
        }
      };
      collapseDeep(root);
    }
    state = {signature: rootSig, collapsed: initialCollapsed};
    collapsedStateByContainer.set(container, state);
  }
  const activeCollapsed = isPrint ? new Set<string>() : state.collapsed;

  const cmpCode = dataset.mapping.comparisonRole;
  const cmpLabel = getScenarioLabel(dataset.mapping, cmpCode);
  const acLabel = getScenarioLabel(dataset.mapping, 'AC');
  const fcLabel = getScenarioLabel(dataset.mapping, 'FC');
  // A KPI formula tree over un-pivoted measures has no scenario comparison:
  // its measures are the KPIs themselves, not AC / PL / PY series.
  const isScenarioAware =
    mode !== 'kpi_formula' || dataset.mapping.shape === 'pivoted_scenario';
  const hasComparison =
    isScenarioAware && dataset.mapping.comparisonKey != null;

  // --- Optional 3-Line IBCS Header ---
  let headerHeight = 0;
  if (showHeader) {
    const legendItems: IbcsLegendItem[] = [];
    if (isScenarioAware) {
      legendItems.push({scenario: 'AC', label: acLabel});
      if (dataset.hasForecast) {
        legendItems.push({scenario: 'FC', label: fcLabel});
      }
      if (hasComparison) {
        legendItems.push({scenario: cmpCode, label: cmpLabel});
      }
    }
    const rootUnit = mode === 'kpi_formula' ? root.unit : unit;
    const unitPart = formatTitleUnit(root.label, rootUnit);
    const defaultTitle = [
      root.label,
      unitPart,
      '·',
      mode === 'kpi_formula' ? 'KPI Decomposition Tree' : 'Decomposition Tree',
    ]
      .filter((s) => s.length > 0)
      .join(' ');
    const defaultMsg = buildTreeSummary(root, cmpLabel, hasComparison);

    const headerEl = createIbcsHeaderElement({
      orgLine: getConfigString(config, 'header_org', ''),
      titleLine: getConfigString(config, 'header_title', '') || defaultTitle,
      messageLine: getConfigString(config, 'header_message', '') || defaultMsg,
      legendItems,
      palette,
    });
    container.appendChild(headerEl);
    headerHeight = headerEl.getBoundingClientRect().height || 58;
  }

  const tooltip = isPrint ? null : new IbcsTooltip(container, palette);
  const scrollWrap = htmlEl('div', {
    style: [
      'flex:1 1 auto;min-height:0;width:100%',
      isPrint ? 'overflow:visible' : 'overflow:auto',
      'position:relative',
    ].join(';'),
  });
  container.appendChild(scrollWrap);

  const rerender = (): void => {
    scrollWrap.replaceChildren();
    const isVertical = orientation === 'vertical';
    const cardW = isVertical ? 174 : 204;
    const cardH = showNodeBars ? 72 : 56;
    const layout = isVertical
      ? layoutVerticalTree(root, activeCollapsed, cardW, cardH)
      : layoutHorizontalTree(root, activeCollapsed, cardW, cardH);

    const availW = Math.max(240, width - 12);
    const availH = Math.max(180, height - headerHeight - 12);
    const fitScale = Math.min(
      1,
      availW / Math.max(1, layout.totalWidth),
      availH / Math.max(1, layout.totalHeight),
    );

    let svgAttrW: number;
    let svgAttrH: number;
    let viewW: number;
    let viewH: number;
    let offsetX: number;
    let offsetY: number;

    if (isPrint) {
      const printScale = Math.min(1, availW / Math.max(1, layout.totalWidth));
      svgAttrW = Math.round(layout.totalWidth * printScale);
      svgAttrH = Math.round(layout.totalHeight * printScale);
      viewW = layout.totalWidth;
      viewH = layout.totalHeight;
      offsetX = 0;
      offsetY = 0;
    } else if (fitScale >= MIN_LEGIBLE_SCALE) {
      // Responsive vector auto-fit: entire tree fits cleanly in tile without clipping
      svgAttrW = availW;
      svgAttrH = availH;
      viewW = Math.max(availW, layout.totalWidth);
      viewH = Math.max(availH, layout.totalHeight);
      offsetX = Math.round((viewW - layout.totalWidth) / 2);
      offsetY = Math.round((viewH - layout.totalHeight) / 2);
    } else {
      // Never shrink text below a legible size. Fit the tree along its depth
      // axis where possible and scroll along its breadth instead.
      const scrollbarPx = 16;
      const depthAvail = (isVertical ? availH : availW) - scrollbarPx;
      const depthTotal = isVertical ? layout.totalHeight : layout.totalWidth;
      const renderScale = Math.min(
        1,
        Math.max(MIN_LEGIBLE_SCALE, depthAvail / Math.max(1, depthTotal)),
      );
      svgAttrW = Math.round(
        Math.max(
          layout.totalWidth * renderScale,
          isVertical ? availW : availW - scrollbarPx,
        ),
      );
      svgAttrH = Math.round(
        Math.max(
          layout.totalHeight * renderScale,
          isVertical ? availH - scrollbarPx : availH,
        ),
      );
      viewW = svgAttrW / renderScale;
      viewH = svgAttrH / renderScale;
      offsetX = Math.round((viewW - layout.totalWidth) / 2);
      offsetY = Math.round((viewH - layout.totalHeight) / 2);
    }

    const svg = svgEl('svg', {
      width: svgAttrW,
      height: svgAttrH,
      viewBox: `0 0 ${viewW} ${viewH}`,
      preserveAspectRatio: 'xMidYMid meet',
      style: `display:block;font-family:${IBCS_TYPOGRAPHY.fontFamily};user-select:none;`,
      role: 'img',
      'aria-label': 'IBCS Decomposition Tree Chart',
    });
    scrollWrap.appendChild(svg);

    treeHatchCounter += 1;
    const hatchId = `ibcs-tree-hatch-${treeHatchCounter}`;
    appendForecastHatchDef(svg, hatchId, palette);

    const maxBarRef =
      manualMax > 0
        ? manualMax
        : Math.max(1e-9, computeMaxNodeMagnitude(layout.root));

    const rootGroup = svgEl('g', {
      transform: `translate(${offsetX},${offsetY})`,
    });
    svg.appendChild(rootGroup);

    // Draw connectors behind cards
    const edgeLayer = svgEl('g');
    const nodeLayer = svgEl('g');
    rootGroup.appendChild(edgeLayer);
    rootGroup.appendChild(nodeLayer);

    drawEdges(edgeLayer, layout.root, isVertical, palette);
    drawNodes({
      layer: nodeLayer,
      positioned: layout.root,
      maxBarRef,
      palette,
      cmpCode,
      cmpLabel,
      hasComparison,
      hatchId,
      showNodeBars,
      showSharePct,
      isPrint,
      isCrossfilterEnabled,
      tooltip,
      onToggleCollapse: (nodeId) => {
        if (activeCollapsed.has(nodeId)) {
          activeCollapsed.delete(nodeId);
        } else {
          activeCollapsed.add(nodeId);
        }
        rerender();
      },
    });

    ctx.reportPrintHeight(Math.round(svgAttrH + headerHeight + 20));
    if (!isPrint) {
      // When the tree scrolls, open as close to its start as possible (branches
      // are ranked largest-first) while keeping the root KPI fully in view.
      const screenScale = svgAttrW / viewW;
      if (svgAttrH > availH) {
        const rootBottom =
          (layout.root.y + offsetY + cardH) * screenScale + 8;
        scrollWrap.scrollTop = Math.max(0, Math.round(rootBottom - availH));
      }
      if (svgAttrW > availW) {
        const rootRight = (layout.root.x + offsetX + cardW) * screenScale + 8;
        scrollWrap.scrollLeft = Math.max(0, Math.round(rootRight - availW));
      }
    }
  };

  rerender();
}

function layoutHorizontalTree(
  root: IbcsTreeNode,
  collapsed: ReadonlySet<string>,
  cardW: number,
  cardH: number,
): {readonly root: PositionedNode; readonly totalWidth: number; readonly totalHeight: number} {
  const padX = 16;
  const padY = 16;
  const colGap = 54;
  const rowGap = 14;
  let nextLeafY = padY;
  let maxRight = padX + cardW;

  const place = (node: IbcsTreeNode): PositionedNode => {
    const isCollapsed = collapsed.has(node.id);
    const visibleChildren = isCollapsed ? [] : node.children;
    const x = padX + node.depth * (cardW + colGap);
    maxRight = Math.max(maxRight, x + cardW);

    if (visibleChildren.length === 0) {
      const y = nextLeafY;
      nextLeafY += cardH + rowGap;
      return {
        node,
        x,
        y,
        width: cardW,
        height: cardH,
        isCollapsed,
        children: [],
      };
    }

    const placedChildren = visibleChildren.map(place);
    const firstY = placedChildren[0].y;
    const lastY = placedChildren[placedChildren.length - 1].y;
    const y = (firstY + lastY) / 2;

    return {
      node,
      x,
      y,
      width: cardW,
      height: cardH,
      isCollapsed,
      children: placedChildren,
    };
  };

  const placedRoot = place(root);
  return {
    root: placedRoot,
    totalWidth: maxRight + padX,
    totalHeight: Math.max(cardH + padY * 2, nextLeafY - rowGap + padY),
  };
}

function layoutVerticalTree(
  root: IbcsTreeNode,
  collapsed: ReadonlySet<string>,
  cardW: number,
  cardH: number,
): {readonly root: PositionedNode; readonly totalWidth: number; readonly totalHeight: number} {
  const padX = 16;
  const padY = 16;
  const colGap = 18;
  const rowGap = 50;
  let nextLeafX = padX;
  let maxBottom = padY + cardH;

  const place = (node: IbcsTreeNode): PositionedNode => {
    const isCollapsed = collapsed.has(node.id);
    const visibleChildren = isCollapsed ? [] : node.children;
    const y = padY + node.depth * (cardH + rowGap);
    maxBottom = Math.max(maxBottom, y + cardH);

    if (visibleChildren.length === 0) {
      const x = nextLeafX;
      nextLeafX += cardW + colGap;
      return {
        node,
        x,
        y,
        width: cardW,
        height: cardH,
        isCollapsed,
        children: [],
      };
    }

    const placedChildren = visibleChildren.map(place);
    const firstX = placedChildren[0].x;
    const lastX = placedChildren[placedChildren.length - 1].x;
    const x = (firstX + lastX) / 2;

    return {
      node,
      x,
      y,
      width: cardW,
      height: cardH,
      isCollapsed,
      children: placedChildren,
    };
  };

  const placedRoot = place(root);
  return {
    root: placedRoot,
    totalWidth: Math.max(cardW + padX * 2, nextLeafX - colGap + padX),
    totalHeight: maxBottom + padY,
  };
}

function drawEdges(
  layer: SVGGElement,
  parent: PositionedNode,
  isVertical: boolean,
  palette: IbcsPalette,
): void {
  if (parent.children.length === 0) {
    return;
  }

  if (isVertical) {
    const startX = parent.x + parent.width / 2;
    const startY = parent.y + parent.height;
    const midY = startY + (parent.children[0].y - startY) / 2;

    // Trunk down from parent
    layer.appendChild(
      svgEl('line', {
        x1: startX,
        y1: startY,
        x2: startX,
        y2: midY,
        stroke: palette.neutralConnector,
        'stroke-width': 1.5,
      }),
    );

    const leftX = parent.children[0].x + parent.children[0].width / 2;
    const rightX =
      parent.children[parent.children.length - 1].x +
      parent.children[parent.children.length - 1].width / 2;
    if (parent.children.length > 1) {
      layer.appendChild(
        svgEl('line', {
          x1: leftX,
          y1: midY,
          x2: rightX,
          y2: midY,
          stroke: palette.neutralConnector,
          'stroke-width': 1.5,
        }),
      );
    }

    const joinOp = parent.node.childJoinOperator;
    const hasMixedSigns =
      parent.children.some((c) => c.node.operator === '+') &&
      parent.children.some((c) => c.node.operator === '−');

    for (const child of parent.children) {
      const cx = child.x + child.width / 2;
      layer.appendChild(
        svgEl('line', {
          x1: cx,
          y1: midY,
          x2: cx,
          y2: child.y,
          stroke: palette.neutralConnector,
          'stroke-width': 1.5,
        }),
      );
      if (hasMixedSigns && child.node.operator.length > 0) {
        // Sits just above the child card, clear of the parent's join badge.
        drawOperatorBadge(layer, cx, child.y - 9, child.node.operator, palette);
      }
      drawEdges(layer, child, isVertical, palette);
    }

    if (joinOp.length > 0) {
      drawOperatorBadge(
        layer,
        startX,
        midY,
        hasMixedSigns ? '=' : joinOp,
        palette,
        true,
      );
    }
    return;
  }

  // Horizontal (Left -> Right)
  const startX = parent.x + parent.width;
  const startY = parent.y + parent.height / 2;
  const midX = startX + (parent.children[0].x - startX) / 2;

  layer.appendChild(
    svgEl('line', {
      x1: startX,
      y1: startY,
      x2: midX,
      y2: startY,
      stroke: palette.neutralConnector,
      'stroke-width': 1.5,
    }),
  );

  const topY = parent.children[0].y + parent.children[0].height / 2;
  const botY =
    parent.children[parent.children.length - 1].y +
    parent.children[parent.children.length - 1].height / 2;
  if (parent.children.length > 1) {
    layer.appendChild(
      svgEl('line', {
        x1: midX,
        y1: topY,
        x2: midX,
        y2: botY,
        stroke: palette.neutralConnector,
        'stroke-width': 1.5,
      }),
    );
  }

  const hJoinOp = parent.node.childJoinOperator;
  const hHasMixedSigns =
    parent.children.some((c) => c.node.operator === '+') &&
    parent.children.some((c) => c.node.operator === '−');

  for (const child of parent.children) {
    const cy = child.y + child.height / 2;
    layer.appendChild(
      svgEl('line', {
        x1: midX,
        y1: cy,
        x2: child.x,
        y2: cy,
        stroke: palette.neutralConnector,
        'stroke-width': 1.5,
      }),
    );
    if (hHasMixedSigns && child.node.operator.length > 0) {
      // Sits just left of the child card, clear of the parent's join badge.
      drawOperatorBadge(layer, child.x - 11, cy, child.node.operator, palette);
    }
    drawEdges(layer, child, isVertical, palette);
  }

  if (hJoinOp.length > 0 && parent.children.length > 1) {
    drawOperatorBadge(
      layer,
      midX,
      startY,
      hHasMixedSigns ? '=' : hJoinOp,
      palette,
      true,
    );
  }
}

function drawOperatorBadge(
  layer: SVGGElement,
  cx: number,
  cy: number,
  symbol: string,
  palette: IbcsPalette,
  emphasized = false,
): void {
  const r = emphasized ? 8.5 : 7.5;
  layer.appendChild(
    svgEl('circle', {
      cx,
      cy,
      r,
      fill: emphasized ? palette.actualFill : palette.surfaceBg,
      stroke: emphasized ? palette.actualFill : palette.neutralConnector,
      'stroke-width': 1.2,
    }),
  );
  layer.appendChild(
    svgEl(
      'text',
      {
        x: cx,
        y: cy + 3.5,
        'text-anchor': 'middle',
        fill: emphasized ? '#FFFFFF' : palette.textPrimary,
        'font-size': 10.5,
        'font-weight': 700,
      },
      symbol,
    ),
  );
}

interface DrawNodesParams {
  readonly layer: SVGGElement;
  readonly positioned: PositionedNode;
  readonly maxBarRef: number;
  readonly palette: IbcsPalette;
  readonly cmpCode: 'PL' | 'PY';
  readonly cmpLabel: string;
  readonly hasComparison: boolean;
  readonly hatchId: string;
  readonly showNodeBars: boolean;
  readonly showSharePct: boolean;
  readonly isPrint: boolean;
  readonly isCrossfilterEnabled: boolean;
  readonly tooltip: IbcsTooltip | null;
  readonly onToggleCollapse: (nodeId: string) => void;
}

function drawNodes(params: DrawNodesParams): void {
  const {
    layer,
    positioned,
    maxBarRef,
    palette,
    cmpCode,
    cmpLabel,
    hasComparison,
    hatchId,
    showNodeBars,
    showSharePct,
    isPrint,
    isCrossfilterEnabled,
    tooltip,
    onToggleCollapse,
  } = params;
  const {node, x, y, width, height, isCollapsed} = positioned;
  const dimmed =
    node.point != null
      ? isPointCrossfilterDimmed(node.point, isCrossfilterEnabled)
      : false;

  const varColor =
    node.variance.isFavorable == null
      ? palette.actualFill
      : node.variance.isFavorable
        ? palette.favorable
        : palette.unfavorable;

  const g = svgEl('g', {
    style:
      node.point != null || node.children.length > 0 ? 'cursor:pointer;' : '',
    opacity: dimmed ? '0.45' : '1',
  });

  // Card background & crisp border
  const cardRect = svgEl('rect', {
    x,
    y,
    width,
    height,
    rx: 4,
    fill: node.depth === 0 ? palette.rowStripe : palette.surfaceBg,
    stroke: node.depth === 0 ? palette.axisLine : palette.borderLight,
    'stroke-width': node.depth === 0 ? 1.4 : 1,
  });
  g.appendChild(cardRect);

  // Left IBCS status accent bar
  g.appendChild(
    svgEl('rect', {
      x,
      y,
      width: 4,
      height,
      rx: 2,
      fill: varColor,
    }),
  );

  // Row 1: Node title + optional % share badge
  const hasToggle = !isPrint && node.children.length > 0;
  const rightReserve = (hasToggle ? 20 : 6) + (showSharePct && node.shareOfParentPct != null ? 36 : 0);
  const maxTitleChars = Math.max(10, Math.floor((width - 14 - rightReserve) / 6.3));
  g.appendChild(
    svgEl(
      'text',
      {
        x: x + 10,
        y: y + 17,
        fill: palette.textPrimary,
        'font-size': 11.5,
        'font-weight': 700,
      },
      truncateLabel(node.label, maxTitleChars),
    ),
  );

  if (showSharePct && node.shareOfParentPct != null) {
    const shareX = x + width - (hasToggle ? 24 : 8);
    g.appendChild(
      svgEl(
        'text',
        {
          x: shareX,
          y: y + 17,
          'text-anchor': 'end',
          fill: palette.textMuted,
          'font-size': 10,
          'font-weight': 500,
        },
        `${Math.round(node.shareOfParentPct)}%`,
      ),
    );
  }

  // Row 2: Primary KPI figure (left) + Variance Δ% badge (right)
  const valStr =
    node.primaryValue != null ? formatNodeValue(node.primaryValue, node) : '—';
  g.appendChild(
    svgEl(
      'text',
      {
        x: x + 10,
        y: y + 38,
        fill: palette.textPrimary,
        'font-size': 13.5,
        'font-weight': 700,
        style: 'font-variant-numeric:tabular-nums;',
      },
      valStr,
    ),
  );

  if (hasComparison && node.variance.deltaAbs != null) {
    const varBadgeText =
      node.variance.deltaPct != null && !node.unit.isPercentMetric
        ? formatSignedPercent(node.variance.deltaPct)
        : formatSignedDelta(node.variance.deltaAbs, node.unit);
    g.appendChild(
      svgEl(
        'text',
        {
          x: x + width - 8,
          y: y + 38,
          'text-anchor': 'end',
          fill: varColor,
          'font-size': 11,
          'font-weight': 600,
          style: 'font-variant-numeric:tabular-nums;',
        },
        varBadgeText,
      ),
    );
  }

  // Row 3: Inline IBCS micro-bar comparing AC/FC vs PY/PL on shared magnitude scale
  const isNonAdditiveRatio =
    node.unit.isPercentMetric ||
    Boolean(node.isRatioMetric) ||
    Boolean(node.isNonAdditive);
  if (showNodeBars && !isNonAdditiveRatio) {
    const barX = x + 10;
    const barW = width - 20;
    const barY = y + 48;
    // Track hairline
    g.appendChild(
      svgEl('rect', {
        x: barX,
        y: barY + 3,
        width: barW,
        height: 8,
        rx: 1,
        fill: palette.rowStripe,
      }),
    );

    const scaleRatio = (v: number | null): number =>
      v == null ? 0 : Math.min(1, Math.abs(v) / maxBarRef);

    if (hasComparison && node.comparisonValue != null) {
      const refW = Math.max(1.5, scaleRatio(node.comparisonValue) * barW);
      g.appendChild(
        createScenarioRect({
          x: barX,
          y: barY,
          width: refW,
          height: 6,
          scenario: cmpCode,
          palette,
          hatchPatternId: hatchId,
        }),
      );
    }
    if (node.primaryValue != null) {
      const primW = Math.max(1.5, scaleRatio(node.primaryValue) * barW);
      g.appendChild(
        createScenarioRect({
          x: barX,
          y: hasComparison ? barY + 4 : barY + 2,
          width: primW,
          height: 7,
          scenario: node.primaryScenario,
          palette,
          hatchPatternId: hatchId,
        }),
      );
    }
  } else if (showNodeBars && isNonAdditiveRatio && hasComparison && node.comparisonValue != null) {
    // For percentage/ratio KPIs (e.g. ROA, Margin %, Asset Turnover), show compact reference text
    g.appendChild(
      svgEl(
        'text',
        {
          x: x + 10,
          y: y + 58,
          fill: palette.textMuted,
          'font-size': 10,
        },
        `${cmpLabel}: ${formatNodeValue(node.comparisonValue, node)}`,
      ),
    );
  }

  // Interactive expand / collapse button for parent nodes
  if (hasToggle) {
    const btnX = x + width - 11;
    const btnY = y + 13;
    const toggleBtn = svgEl('g', {style: 'cursor:pointer;'});
    toggleBtn.appendChild(
      svgEl('circle', {
        cx: btnX,
        cy: btnY,
        r: 7,
        fill: palette.surfaceBg,
        stroke: palette.neutralConnector,
        'stroke-width': 1,
      }),
    );
    toggleBtn.appendChild(
      svgEl(
        'text',
        {
          x: btnX,
          y: btnY + 3.5,
          'text-anchor': 'middle',
          fill: palette.textPrimary,
          'font-size': 11,
          'font-weight': 700,
        },
        isCollapsed ? '+' : '−',
      ),
    );
    toggleBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      onToggleCollapse(node.id);
    });
    g.appendChild(toggleBtn);
  }

  // Tooltip & click dispatch
  if (tooltip != null) {
    g.addEventListener('mouseenter', (ev) => {
      cardRect.setAttribute('fill', palette.hoverHighlight);
      const rows: TooltipRow[] = [];
      if (node.primaryValue != null) {
        rows.push({
          label: node.primaryScenario,
          value: formatNodeValue(node.primaryValue, node),
        });
      }
      if (hasComparison && node.comparisonValue != null) {
        rows.push({
          label: cmpLabel,
          value: formatNodeValue(node.comparisonValue, node),
        });
      }
      if (node.variance.deltaAbs != null) {
        rows.push({
          label: `Δ ${cmpLabel}`,
          value: `${formatSignedDelta(node.variance.deltaAbs, node.unit)} (${formatSignedPercent(node.variance.deltaPct)})`,
          color: varColor,
        });
      }
      if (node.shareOfParentPct != null) {
        rows.push({
          label: 'Share of Parent',
          value: `${node.shareOfParentPct.toFixed(1)}%`,
        });
      }
      const hint =
        node.point != null
          ? isCrossfilterEnabled
            ? 'Click to cross-filter'
            : node.point.links.length > 0
              ? 'Click to drill'
              : undefined
          : node.children.length > 0
            ? 'Click − / + to collapse or expand'
            : undefined;
      tooltip.show(ev as MouseEvent, node.label, rows, hint);
    });
    g.addEventListener('mousemove', (ev) => {
      tooltip.move(ev as MouseEvent);
    });
    g.addEventListener('mouseleave', () => {
      cardRect.setAttribute(
        'fill',
        node.depth === 0 ? palette.rowStripe : palette.surfaceBg,
      );
      tooltip.hide();
    });
  }

  if (node.point != null) {
    const pt = node.point;
    g.addEventListener('click', (ev) => {
      handleIbcsPointClick(ev, pt, isCrossfilterEnabled);
    });
  }

  layer.appendChild(g);

  for (const child of positioned.children) {
    drawNodes({...params, positioned: child});
  }
}

function computeMaxNodeMagnitude(pos: PositionedNode): number {
  let maxVal = 0;
  if (
    !pos.node.unit.isPercentMetric &&
    !pos.node.isRatioMetric &&
    !pos.node.isNonAdditive
  ) {
    if (pos.node.primaryValue != null) {
      maxVal = Math.max(maxVal, Math.abs(pos.node.primaryValue));
    }
    if (pos.node.comparisonValue != null) {
      maxVal = Math.max(maxVal, Math.abs(pos.node.comparisonValue));
    }
  }
  for (const child of pos.children) {
    maxVal = Math.max(maxVal, computeMaxNodeMagnitude(child));
  }
  return maxVal;
}

function countTreeLeaves(node: IbcsTreeNode): number {
  if (node.children.length === 0) {
    return 1;
  }
  let total = 0;
  for (const child of node.children) {
    total += countTreeLeaves(child);
  }
  return total;
}

function formatNodeValue(value: number, node: IbcsTreeNode): string {
  if (node.isRatioMetric && !node.unit.isPercentMetric && Math.abs(value) < 100) {
    return `${value.toFixed(2)}×`;
  }
  if (node.unit.isPercentMetric) {
    return formatScaledValue(value, node.unit);
  }
  return formatValueWithUnit(value, node.unit);
}

function buildTreeSummary(
  root: IbcsTreeNode,
  cmpLabel: string,
  hasComparison: boolean,
): string {
  const valStr =
    root.primaryValue != null ? formatNodeValue(root.primaryValue, root) : '—';
  if (!hasComparison || root.variance.deltaAbs == null) {
    const driverCount = root.children.length;
    return driverCount === 0
      ? `${root.label}: ${valStr}`
      : `${root.label}: ${valStr} (${driverCount} direct driver${driverCount === 1 ? '' : 's'})`;
  }
  if (root.unit.isPercentMetric) {
    return `${root.label}: ${valStr} (${formatSignedDelta(root.variance.deltaAbs, root.unit)} vs ${cmpLabel})`;
  }
  return `${root.label}: ${valStr} (${formatSignedDelta(root.variance.deltaAbs, root.unit)} / ${formatSignedPercent(root.variance.deltaPct)} vs ${cmpLabel})`;
}
