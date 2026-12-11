/**
 * @fileoverview Pure DOM SVG and HTML primitives for IBCS visualizations.
 *
 * All elements are created with `document.createElementNS` / `createElement`
 * and `textContent` (zero `innerHTML`) so visualizations are XSS-safe,
 * CSP-compliant in Looker iframes, and Trusted-Types-clean.
 */

import {
  IBCS_GEOMETRY,
  IBCS_TYPOGRAPHY,
  type IbcsPalette,
  type IbcsScenarioCode,
} from './tokens';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Creates an SVG element with stringified attributes and optional text. */
export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Readonly<Record<string, string | number>> = {},
  text?: string,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, val] of Object.entries(attrs)) {
    node.setAttribute(key, String(val));
  }
  if (text != null) {
    node.textContent = text;
  }
  return node;
}

/** Creates an HTML element with optional className, inline style, and text. */
export function htmlEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: {
    readonly style?: string;
    readonly text?: string;
    readonly attrs?: Readonly<Record<string, string>>;
  } = {},
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (options.style != null) {
    node.setAttribute('style', options.style);
  }
  if (options.attrs != null) {
    for (const [k, v] of Object.entries(options.attrs)) {
      node.setAttribute(k, v);
    }
  }
  if (options.text != null) {
    node.textContent = options.text;
  }
  return node;
}

/** Appends a unique IBCS diagonal hatch `<pattern>` definition to an SVG. */
export function appendForecastHatchDef(
  svg: SVGSVGElement,
  patternId: string,
  palette: IbcsPalette,
): void {
  const defs = svgEl('defs');
  const pattern = svgEl('pattern', {
    'id': patternId,
    'width': 6,
    'height': 6,
    'patternUnits': 'userSpaceOnUse',
    'patternTransform': 'rotate(45)',
  });
  pattern.appendChild(
    svgEl('rect', {
      'width': 6,
      'height': 6,
      'fill': palette.forecastBg,
    }),
  );
  pattern.appendChild(
    svgEl('line', {
      'x1': 0,
      'y1': 0,
      'x2': 0,
      'y2': 6,
      'stroke': palette.forecastStripe,
      'stroke-width': 2.2,
    }),
  );
  defs.appendChild(pattern);
  svg.appendChild(defs);
}

/** Options for drawing an IBCS scenario-styled rectangle (bar or column). */
export interface ScenarioRectOptions {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly scenario: IbcsScenarioCode;
  readonly palette: IbcsPalette;
  readonly hatchPatternId: string;
  readonly dimmed?: boolean;
}

/** Returns an SVG `<rect>` styled with canonical IBCS scenario notation. */
export function createScenarioRect(
  options: ScenarioRectOptions,
): SVGRectElement {
  const {x, y, width, height, scenario, palette, hatchPatternId, dimmed = false} =
    options;
  const safeW = Math.max(0.5, width);
  const safeH = Math.max(0.5, height);

  if (dimmed) {
    return svgEl('rect', {
      'x': x,
      'y': y,
      'width': safeW,
      'height': safeH,
      'fill': palette.crossfilterDim,
      'stroke': scenario === 'PL' ? palette.neutralConnector : 'none',
      'stroke-width': scenario === 'PL' ? 1 : 0,
    });
  }

  switch (scenario) {
    case 'AC':
      return svgEl('rect', {
        'x': x,
        'y': y,
        'width': safeW,
        'height': safeH,
        'fill': palette.actualFill,
      });
    case 'PY':
      return svgEl('rect', {
        'x': x,
        'y': y,
        'width': safeW,
        'height': safeH,
        'fill': palette.priorYearFill,
      });
    case 'PL':
      return svgEl('rect', {
        'x': x,
        'y': y,
        'width': safeW,
        'height': safeH,
        'fill': palette.planFill,
        'stroke': palette.planStroke,
        'stroke-width': IBCS_GEOMETRY.planStrokeWidth,
      });
    case 'FC':
      return svgEl('rect', {
        'x': x,
        'y': y,
        'width': safeW,
        'height': safeH,
        'fill': `url(#${hatchPatternId})`,
        'stroke': palette.forecastStroke,
        'stroke-width': IBCS_GEOMETRY.forecastStrokeWidth,
      });
    default: {
      const exhaustive: never = scenario;
      return exhaustive;
    }
  }
}

/** Options for drawing an IBCS variance pin (lollipop or outlier triangle). */
export interface VariancePinOptions {
  readonly orientation: 'vertical' | 'horizontal';
  readonly baseCoord: number;
  readonly tipCoord: number;
  readonly crossCoord: number;
  readonly color: string;
  readonly isOutlier: boolean;
  readonly isPositive: boolean;
}

/** Returns an SVG `<g>` containing an IBCS variance pin stem and head/arrow. */
export function createVariancePin(options: VariancePinOptions): SVGGElement {
  const {
    orientation,
    baseCoord,
    tipCoord,
    crossCoord,
    color,
    isOutlier,
    isPositive,
  } = options;
  const g = svgEl('g');

  if (orientation === 'vertical') {
    g.appendChild(
      svgEl('line', {
        'x1': crossCoord,
        'y1': baseCoord,
        'x2': crossCoord,
        'y2': tipCoord,
        'stroke': color,
        'stroke-width': IBCS_GEOMETRY.pinStemWidth,
      }),
    );
    if (isOutlier) {
      const s = IBCS_GEOMETRY.outlierTriangleSize;
      const dir = isPositive ? -1 : 1;
      const pts = [
        `${crossCoord},${tipCoord + dir * s}`,
        `${crossCoord - s * 0.78},${tipCoord - dir * (s * 0.35)}`,
        `${crossCoord + s * 0.78},${tipCoord - dir * (s * 0.35)}`,
      ].join(' ');
      g.appendChild(svgEl('polygon', {'points': pts, 'fill': color}));
    } else {
      g.appendChild(
        svgEl('circle', {
          'cx': crossCoord,
          'cy': tipCoord,
          'r': IBCS_GEOMETRY.pinHeadRadius,
          'fill': color,
        }),
      );
    }
  } else {
    g.appendChild(
      svgEl('line', {
        'x1': baseCoord,
        'y1': crossCoord,
        'x2': tipCoord,
        'y2': crossCoord,
        'stroke': color,
        'stroke-width': IBCS_GEOMETRY.pinStemWidth,
      }),
    );
    if (isOutlier) {
      const s = IBCS_GEOMETRY.outlierTriangleSize;
      const dir = isPositive ? 1 : -1;
      const pts = [
        `${tipCoord + dir * s},${crossCoord}`,
        `${tipCoord - dir * (s * 0.35)},${crossCoord - s * 0.78}`,
        `${tipCoord - dir * (s * 0.35)},${crossCoord + s * 0.78}`,
      ].join(' ');
      g.appendChild(svgEl('polygon', {'points': pts, 'fill': color}));
    } else {
      g.appendChild(
        svgEl('circle', {
          'cx': tipCoord,
          'cy': crossCoord,
          'r': IBCS_GEOMETRY.pinHeadRadius,
          'fill': color,
        }),
      );
    }
  }

  return g;
}

/** Legend swatch descriptor displayed in the IBCS 3-line header. */
export interface IbcsLegendItem {
  readonly scenario: IbcsScenarioCode;
  readonly label: string;
}

/** Options for rendering the standardized IBCS 3-line header block. */
export interface IbcsHeaderOptions {
  readonly orgLine: string;
  readonly titleLine: string;
  readonly messageLine: string;
  readonly legendItems: readonly IbcsLegendItem[];
  readonly palette: IbcsPalette;
}

/** Renders the standardized IBCS 3-line header (Who / What & Units / Message). */
export function createIbcsHeaderElement(
  options: IbcsHeaderOptions,
): HTMLDivElement {
  const {orgLine, titleLine, messageLine, legendItems, palette} = options;
  const header = htmlEl('div', {
    style: [
      `font-family:${IBCS_TYPOGRAPHY.fontFamily}`,
      `color:${palette.textPrimary}`,
      `border-bottom:1.5px solid ${palette.axisLine}`,
      'padding:2px 2px 6px 2px',
      'margin-bottom:6px',
      'flex:0 0 auto',
    ].join(';'),
  });

  // Top row: Line 1 (Organization / Scope) + inline scenario legend swatches.
  const topRow = htmlEl('div', {
    attrs: {'class': 'ibcs-cfg-header-top'},
    style:
      'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:2px;',
  });
  if (orgLine.length > 0) {
    topRow.appendChild(
      htmlEl('div', {
        style: `font-size:${IBCS_TYPOGRAPHY.titleOrgSize}px;font-weight:500;color:${palette.textMuted};`,
        text: orgLine,
      }),
    );
  }
  if (legendItems.length > 0) {
    const legendWrap = htmlEl('div', {
      style: 'display:flex;flex-wrap:wrap;align-items:center;gap:10px;',
    });
    for (const item of legendItems) {
      legendWrap.appendChild(createScenarioBadge(item, palette));
    }
    topRow.appendChild(legendWrap);
  }
  if (topRow.childNodes.length > 0) {
    header.appendChild(topRow);
  }

  // Line 2: Measure, units & period.
  if (titleLine.length > 0) {
    header.appendChild(
      htmlEl('div', {
        style: `font-size:${IBCS_TYPOGRAPHY.titleWhatSize}px;font-weight:700;color:${palette.textPrimary};line-height:1.25;`,
        text: titleLine,
      }),
    );
  }

  // Line 3: Core business message (IBCS SAY).
  if (messageLine.length > 0) {
    header.appendChild(
      htmlEl('div', {
        style: `font-size:${IBCS_TYPOGRAPHY.titleMsgSize}px;font-weight:400;color:${palette.textSecondary};margin-top:2px;line-height:1.3;`,
        text: messageLine,
      }),
    );
  }

  return header;
}

function createScenarioBadge(
  item: IbcsLegendItem,
  palette: IbcsPalette,
): HTMLSpanElement {
  const wrap = htmlEl('span', {
    style: `display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:500;color:${palette.textSecondary};`,
  });
  let swatchStyle = 'display:inline-block;width:10px;height:10px;box-sizing:border-box;';
  switch (item.scenario) {
    case 'AC':
      swatchStyle += `background:${palette.actualFill};`;
      break;
    case 'PY':
      swatchStyle += `background:${palette.priorYearFill};`;
      break;
    case 'PL':
      swatchStyle += `background:${palette.planFill};border:1.5px solid ${palette.planStroke};`;
      break;
    case 'FC':
      swatchStyle += `background:repeating-linear-gradient(-45deg,${palette.forecastStripe} 0 1.5px,${palette.forecastBg} 1.5px 4px);border:1px solid ${palette.forecastStroke};`;
      break;
    default: {
      const exhaustive: never = item.scenario;
      return exhaustive;
    }
  }
  wrap.appendChild(htmlEl('span', {style: swatchStyle}));
  wrap.appendChild(htmlEl('span', {text: item.label}));
  return wrap;
}

/** Single row inside a floating IBCS tooltip. */
export interface TooltipRow {
  readonly label: string;
  readonly value: string;
  readonly color?: string;
}

/** Lightweight, XSS-safe floating tooltip anchored within the viz container. */
export class IbcsTooltip {
  private readonly el: HTMLDivElement;

  constructor(private readonly host: HTMLElement, private readonly palette: IbcsPalette) {
    this.el = htmlEl('div', {
      style: [
        'position:absolute',
        'pointer-events:none',
        'display:none',
        'z-index:20',
        `background:${palette.surfaceBg}`,
        `color:${palette.textPrimary}`,
        `border:1px solid ${palette.borderLight}`,
        'border-radius:4px',
        'box-shadow:0 4px 12px rgba(0,0,0,0.12)',
        'padding:7px 10px',
        `font-family:${IBCS_TYPOGRAPHY.fontFamily}`,
        'font-size:11px',
        'line-height:1.4',
        'min-width:150px',
        'max-width:260px',
      ].join(';'),
    });
    host.appendChild(this.el);
  }

  /** Displays the tooltip near the pointer event within host bounds. */
  show(
    event: MouseEvent,
    title: string,
    rows: readonly TooltipRow[],
    hint?: string,
  ): void {
    this.el.replaceChildren();
    this.el.appendChild(
      htmlEl('div', {
        style: `font-weight:700;margin-bottom:4px;color:${this.palette.textPrimary};border-bottom:1px solid ${this.palette.borderLight};padding-bottom:3px;`,
        text: title,
      }),
    );

    for (const row of rows) {
      const line = htmlEl('div', {
        style:
          'display:flex;justify-content:space-between;align-items:baseline;gap:12px;',
      });
      line.appendChild(
        htmlEl('span', {
          style: `color:${this.palette.textMuted};`,
          text: row.label,
        }),
      );
      line.appendChild(
        htmlEl('span', {
          style: `font-weight:600;font-variant-numeric:tabular-nums;color:${row.color ?? this.palette.textPrimary};`,
          text: row.value,
        }),
      );
      this.el.appendChild(line);
    }

    if (hint != null && hint.length > 0) {
      this.el.appendChild(
        htmlEl('div', {
          style: `margin-top:4px;padding-top:3px;border-top:1px solid ${this.palette.borderLight};font-size:10px;color:${this.palette.textMuted};`,
          text: hint,
        }),
      );
    }

    this.el.style.display = 'block';
    this.position(event);
  }

  /** Updates tooltip position on pointer move. */
  move(event: MouseEvent): void {
    if (this.el.style.display !== 'none') {
      this.position(event);
    }
  }

  /** Hides the tooltip. */
  hide(): void {
    this.el.style.display = 'none';
  }

  private position(event: MouseEvent): void {
    const rect = this.host.getBoundingClientRect();
    const tipW = this.el.offsetWidth || 180;
    const tipH = this.el.offsetHeight || 80;
    let left = event.clientX - rect.left + 12;
    let top = event.clientY - rect.top - tipH / 2;

    if (left + tipW > rect.width - 4) {
      left = Math.max(4, event.clientX - rect.left - tipW - 12);
    }
    if (top + tipH > rect.height - 4) {
      top = Math.max(4, rect.height - tipH - 4);
    }
    if (top < 4) {
      top = 4;
    }

    this.el.style.left = `${Math.round(left)}px`;
    this.el.style.top = `${Math.round(top)}px`;
  }
}

/** Creates a Looker-native "No results" empty state element via DOM APIs. */
export function createEmptyStateElement(
  message = 'No results',
): HTMLDivElement {
  const wrap = htmlEl('div', {
    style: [
      'display:flex',
      'flex-direction:column',
      'align-items:center',
      'justify-content:center',
      'width:100%',
      'height:100%',
      `font-family:${IBCS_TYPOGRAPHY.fontFamily}`,
      'gap:6px',
      'color:#5F6368',
    ].join(';'),
  });
  const icon = svgEl('svg', {
    'viewBox': '0 0 24 24',
    'width': 24,
    'height': 24,
    'fill': '#8C8C8C',
    'aria-hidden': 'true',
  });
  icon.appendChild(
    svgEl('path', {
      'd': 'M11 7h2v2h-2zm0 4h2v6h-2zm1-9C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z',
    }),
  );
  wrap.appendChild(icon);
  wrap.appendChild(
    htmlEl('span', {
      style: 'font-size:14px;font-weight:500;color:#262D33;',
      text: message,
    }),
  );
  return wrap;
}

/** Truncates a label with ellipsis if it exceeds `maxChars`. */
export function truncateLabel(label: string, maxChars: number): string {
  if (label.length <= maxChars) {
    return label;
  }
  return `${label.slice(0, Math.max(1, maxChars - 1))}…`;
}

/** Result of {@link selectCategoryLabelIndices}. */
export interface CategoryLabelSelection {
  /** Indices of the category labels that should be rendered. */
  readonly visible: ReadonlySet<number>;
  /** Effective stride between rendered labels. */
  readonly stride: number;
  /** Maximum characters to keep when truncating a rendered label. */
  readonly maxChars: number;
}

/**
 * Selects which labels of a dense category axis to render so the longest label
 * fits without overlapping its neighbours.
 *
 * Dense axes are thinned (every Nth label) instead of truncated: truncating
 * time labels such as `2026-04` to a fixed width removes exactly the part that
 * distinguishes one period from the next.
 */
export function selectCategoryLabelIndices(options: {
  readonly labels: readonly string[];
  /** Distance in px between the centers of two neighbouring bands. */
  readonly bandStep: number;
  readonly fontSize?: number;
  /** Lower bound for the stride (e.g. a stride already required by markers). */
  readonly minStride?: number;
  readonly maxChars?: number;
  /** Keeps the final label, dropping earlier labels that would collide with it. */
  readonly alwaysShowLast?: boolean;
}): CategoryLabelSelection {
  const {
    labels,
    bandStep,
    fontSize = IBCS_TYPOGRAPHY.axisSize,
    minStride = 1,
    maxChars = 14,
    alwaysShowLast = false,
  } = options;

  let longest = 0;
  for (const label of labels) {
    longest = Math.max(longest, Math.min(maxChars, label.length));
  }
  const neededPx = longest * fontSize * 0.58 + 8;
  const fitStride = Math.max(1, Math.ceil(neededPx / Math.max(1, bandStep)));
  const stride = Math.max(1, Math.round(minStride), fitStride);

  const visible = new Set<number>();
  for (let i = 0; i < labels.length; i += stride) {
    visible.add(i);
  }
  const last = labels.length - 1;
  if (alwaysShowLast && last > 0 && !visible.has(last)) {
    for (const idx of Array.from(visible)) {
      if (idx !== 0 && last - idx < fitStride) {
        visible.delete(idx);
      }
    }
    visible.add(last);
  }
  return {visible, stride, maxChars};
}
