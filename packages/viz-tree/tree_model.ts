/**
 * @fileoverview Pure tree data builders for IBCS Decomposition Trees.
 *
 * Supports two tree modes:
 * 1. `dimension_hierarchy`: rolls up 1..N Looker dimensions into an additive
 *    tree with Top-N + Other folding at each level.
 * 2. `kpi_formula`: builds mathematical KPI / DuPont / P&L equation trees from
 *    multiple Looker measures via either user-defined formulas or automatic
 *    financial relationship detection (`ROA = Margin × Turnover`,
 *    `Net Revenue = Gross Revenue − Rebates − Discounts`, etc.).
 */

import {
  computeVariance,
  getConfigNumber,
  getConfigString,
  getMetricPolarity,
  getNumericValue,
  resolveUnitScale,
  type IbcsDataPoint,
  type IbcsDataset,
  type LookerField,
  type LookerRow,
  type LookerVisConfig,
  type MetricPolarity,
  type UnitScaleContext,
  type UnitScaleMode,
  type VarianceResult,
} from '../ibcs-core/index';

/** Mathematical relationship operator displayed between parent and child nodes. */
export type TreeOperator = '+' | '−' | '×' | '÷' | '';

/** Normalized IBCS decomposition tree node. */
export interface IbcsTreeNode {
  readonly id: string;
  readonly label: string;
  readonly depth: number;
  readonly primaryValue: number | null;
  readonly primaryScenario: 'AC' | 'FC';
  readonly comparisonValue: number | null;
  readonly variance: VarianceResult;
  readonly shareOfParentPct: number | null;
  readonly operator: TreeOperator;
  readonly childJoinOperator: TreeOperator;
  readonly unit: UnitScaleContext;
  /** Unit-less multiplier displayed as `0.80×` (e.g. asset turnover). */
  readonly isRatioMetric?: boolean;
  /** Percentage, ratio or average: never summed or drawn on the shared bar scale. */
  readonly isNonAdditive?: boolean;
  readonly point?: IbcsDataPoint;
  readonly children: readonly IbcsTreeNode[];
}

const DEDUCTION_KEYWORDS = [
  'rebate',
  'discount',
  'cost',
  'cogs',
  'tax',
  'expense',
  'opex',
  'deduction',
  'fee',
  'interest',
  'depreciation',
];

const RESULT_KEYWORDS = [
  'net revenue',
  'net sales',
  'gross profit',
  'gross margin',
  'ebitda',
  'ebit',
  'operating income',
  'operating profit',
  'net income',
  'net profit',
  'return on equity',
  'roe',
  'return on assets',
  'roa',
  'return on invested capital',
  'roic',
];

/** Determines whether the tree operates in KPI Formula or Dimension Breakdown mode. */
export function resolveTreeMode(
  config: LookerVisConfig,
  dataset: IbcsDataset,
): 'kpi_formula' | 'dimension_hierarchy' {
  const pref = getConfigString(config, 'tree_mode', 'auto');
  if (pref === 'kpi_formula' || pref === 'dimension_hierarchy') {
    return pref;
  }
  const formula = getConfigString(config, 'custom_formula', '').trim();
  if (formula.length > 0) {
    return 'kpi_formula';
  }
  if (dataset.dimensions.length === 0) {
    return 'kpi_formula';
  }
  if (
    dataset.mapping.shape === 'pivoted_scenario' &&
    dataset.measures.length >= 3
  ) {
    return 'kpi_formula';
  }
  return 'dimension_hierarchy';
}

/** Builds a dimension-based additive decomposition tree with Top-N + Other folding. */
export function buildDimensionTree(params: {
  readonly dataset: IbcsDataset;
  readonly config: LookerVisConfig;
  readonly unit: UnitScaleContext;
}): IbcsTreeNode {
  const {dataset, config, unit} = params;
  const polarity = getMetricPolarity(config);
  // Percentages, ratios and averages cannot be summed across categories.
  const semantics = classifyMeasureSemantics(
    dataset.mapping.primaryMeasureField,
    dataset.allNumericValues,
  );
  const nonAdditive = semantics.isNonAdditive;
  const maxBranches = Math.max(2, getConfigNumber(config, 'max_branches', 6));
  const maxDepth = Math.min(4, Math.max(1, dataset.dimensions.length));
  const rawShort = dataset.mapping.primaryMeasureField?.label_short ?? '';
  const rawFull = dataset.mapping.primaryMeasureField?.label ?? '';
  const isShortScenario = /^(ac|act|fc|rfc|fct|pl|py|ly)$/i.test(rawShort.trim());
  const rootMeasureLabel =
    (isShortScenario
      ? rawFull.replace(/\b(AC|ACT|FC|rFC|FCT|PL|PY|LY)\b/gi, '').trim()
      : rawShort) ||
    rawFull ||
    'Total';

  const aggregatePoints = (
    pts: readonly IbcsDataPoint[],
  ): {
    readonly prim: number | null;
    readonly cmp: number | null;
    readonly scenario: 'AC' | 'FC';
  } => {
    let sumP = 0;
    let countP = 0;
    let sumC = 0;
    let countC = 0;
    let hasAc = false;
    let hasFc = false;
    for (const p of pts) {
      if (p.primaryValue != null) {
        sumP += p.primaryValue;
        countP += 1;
        if (p.primaryScenario === 'AC') hasAc = true;
        else hasFc = true;
      }
      if (p.comparisonValue != null) {
        sumC += p.comparisonValue;
        countC += 1;
      }
    }
    const prim =
      countP === 0 ? null : nonAdditive ? sumP / countP : sumP;
    const cmp =
      countC === 0 ? null : nonAdditive ? sumC / countC : sumC;
    return {prim, cmp, scenario: !hasAc && hasFc ? 'FC' : 'AC'};
  };

  const buildLevel = (
    pts: readonly IbcsDataPoint[],
    depth: number,
    parentPrim: number | null,
    idPrefix: string,
  ): readonly IbcsTreeNode[] => {
    if (depth >= maxDepth || pts.length === 0) {
      return [];
    }
    const grouped = new Map<string, IbcsDataPoint[]>();
    for (const p of pts) {
      const key = p.hierarchyPath[depth] ?? p.category ?? '(Unassigned)';
      const bucket = grouped.get(key);
      if (bucket != null) {
        bucket.push(p);
      } else {
        grouped.set(key, [p]);
      }
    }

    const entries = Array.from(grouped.entries()).map(([label, bucket]) => {
      const agg = aggregatePoints(bucket);
      return {label, bucket, agg};
    });
    entries.sort(
      (a, b) => Math.abs(b.agg.prim ?? 0) - Math.abs(a.agg.prim ?? 0),
    );

    const visible: typeof entries = [];
    const overflow: IbcsDataPoint[] = [];
    if (entries.length > maxBranches) {
      const keep = Math.max(1, maxBranches - 1);
      for (let i = 0; i < entries.length; i++) {
        if (i < keep) {
          visible.push(entries[i]);
        } else {
          overflow.push(...entries[i].bucket);
        }
      }
    } else {
      visible.push(...entries);
    }

    const children: IbcsTreeNode[] = visible.map((entry, idx) => {
      const nodeId = `${idPrefix}/${idx}:${entry.label}`;
      const sharePct =
        !nonAdditive &&
        entry.agg.prim != null &&
        parentPrim != null &&
        Math.abs(parentPrim) > 1e-9
          ? (entry.agg.prim / parentPrim) * 100
          : null;
      const subChildren = buildLevel(
        entry.bucket,
        depth + 1,
        entry.agg.prim,
        nodeId,
      );
      return {
        id: nodeId,
        label: entry.label,
        depth: depth + 1,
        primaryValue: entry.agg.prim,
        primaryScenario: entry.agg.scenario,
        comparisonValue: entry.agg.cmp,
        variance: computeVariance(entry.agg.prim, entry.agg.cmp, polarity),
        shareOfParentPct: sharePct,
        operator: nonAdditive ? '' : '+',
        childJoinOperator:
          subChildren.length > 0 && !nonAdditive ? '+' : '',
        unit,
        isRatioMetric: semantics.isRatioMetric,
        isNonAdditive: nonAdditive,
        point: entry.bucket.length === 1 ? entry.bucket[0] : undefined,
        children: subChildren,
      };
    });

    if (overflow.length > 0) {
      const agg = aggregatePoints(overflow);
      const sharePct =
        !nonAdditive &&
        agg.prim != null &&
        parentPrim != null &&
        Math.abs(parentPrim) > 1e-9
          ? (agg.prim / parentPrim) * 100
          : null;
      children.push({
        id: `${idPrefix}/other`,
        label: `Other (${entries.length - visible.length})`,
        depth: depth + 1,
        primaryValue: agg.prim,
        primaryScenario: agg.scenario,
        comparisonValue: agg.cmp,
        variance: computeVariance(agg.prim, agg.cmp, polarity),
        shareOfParentPct: sharePct,
        operator: nonAdditive ? '' : '+',
        childJoinOperator: '',
        unit,
        isRatioMetric: semantics.isRatioMetric,
        isNonAdditive: nonAdditive,
        children: [],
      });
    }

    return children;
  };

  const rootAgg = aggregatePoints(dataset.points);
  const rootChildren = buildLevel(dataset.points, 0, rootAgg.prim, 'root');
  return {
    id: 'root',
    label: `${nonAdditive ? 'Avg' : 'Total'} ${rootMeasureLabel}`,
    depth: 0,
    primaryValue: rootAgg.prim,
    primaryScenario: rootAgg.scenario,
    comparisonValue: rootAgg.cmp,
    variance: computeVariance(rootAgg.prim, rootAgg.cmp, polarity),
    shareOfParentPct: nonAdditive ? null : 100,
    operator: '',
    childJoinOperator:
      rootChildren.length > 0 && !nonAdditive ? '+' : '',
    unit,
    isRatioMetric: semantics.isRatioMetric,
    isNonAdditive: nonAdditive,
    children: rootChildren,
  };
}

interface MeasureMetric {
  readonly field: LookerField;
  readonly label: string;
  readonly normLabel: string;
  readonly primaryValue: number | null;
  readonly comparisonValue: number | null;
  readonly unit: UnitScaleContext;
  readonly isRatioMetric: boolean;
  readonly isNonAdditive: boolean;
  readonly isDeduction: boolean;
}

interface ParsedEquation {
  readonly parentName: string;
  readonly terms: readonly {
    readonly name: string;
    readonly operator: TreeOperator;
  }[];
  readonly joinOperator: TreeOperator;
}

/** Builds a mathematical KPI / DuPont / P&L equation tree across multiple measures. */
export function buildKpiFormulaTree(params: {
  readonly data: readonly LookerRow[];
  readonly dataset: IbcsDataset;
  readonly config: LookerVisConfig;
  readonly unitScaleMode: UnitScaleMode;
  readonly customUnitLabel: string;
}): IbcsTreeNode {
  const {data, dataset, config, unitScaleMode, customUnitLabel} = params;
  const polarity = getMetricPolarity(config);
  const customFormula = getConfigString(config, 'custom_formula', '').trim();

  const metrics = extractMeasureMetrics(
    data,
    dataset,
    unitScaleMode,
    customUnitLabel,
  );
  if (metrics.length === 0) {
    const emptyUnit = resolveUnitScale({values: [], mode: unitScaleMode});
    return {
      id: 'root',
      label: 'KPI',
      depth: 0,
      primaryValue: null,
      primaryScenario: 'AC',
      comparisonValue: null,
      variance: computeVariance(null, null, polarity),
      shareOfParentPct: null,
      operator: '',
      childJoinOperator: '',
      unit: emptyUnit,
      children: [],
    };
  }

  // 1. Custom user formula equations (e.g. `ROA = Profit Margin * Asset Turnover`)
  if (customFormula.length > 0) {
    const equations = parseFormulaEquations(customFormula);
    if (equations.length > 0) {
      const built = assembleFromEquations(equations, metrics, polarity);
      if (built != null) {
        return built;
      }
    }
  }

  // 2. Built-in DuPont ROA / ROE detection
  const dupontTree = tryBuildDupontTree(metrics, polarity);
  if (dupontTree != null) {
    return dupontTree;
  }

  // 3. Built-in P&L / Account additive-deduction tree (e.g. Gross - Rebates - Discounts = Net)
  return buildAccountEquationTree(metrics, polarity);
}

function extractMeasureMetrics(
  data: readonly LookerRow[],
  dataset: IbcsDataset,
  unitScaleMode: UnitScaleMode,
  customUnitLabel: string,
): readonly MeasureMetric[] {
  const mapping = dataset.mapping;
  const isPivoted = mapping.shape === 'pivoted_scenario';
  const acKey = isPivoted ? mapping.acKey : undefined;
  const fcKey = isPivoted ? mapping.fcKey : undefined;
  const cmpKey = isPivoted ? mapping.comparisonKey : undefined;

  return dataset.measures.map((field) => {
    const label = cleanMeasureLabel(field);
    const normLabel = normalizeMetricName(label);
    const primRowValues: number[] = [];
    const cmpRowValues: number[] = [];

    for (const row of data) {
      const pVal = isPivoted
        ? (acKey != null ? getNumericValue(row, field.name, acKey) : null) ??
          (fcKey != null ? getNumericValue(row, field.name, fcKey) : null)
        : getNumericValue(row, field.name);
      if (pVal != null) {
        primRowValues.push(pVal);
      }
      if (isPivoted && cmpKey != null) {
        const cVal = getNumericValue(row, field.name, cmpKey);
        if (cVal != null) {
          cmpRowValues.push(cVal);
        }
      }
    }

    // Absolute measures are summed across rows; only genuine percentages,
    // ratios and averages are averaged. A label such as "Gross Margin" or
    // "Turnover" alone is not evidence of a ratio.
    const semantics = classifyMeasureSemantics(field, [
      ...primRowValues,
      ...cmpRowValues,
    ]);
    const prim = aggregateRowValues(primRowValues, semantics.isNonAdditive);
    const cmp = aggregateRowValues(cmpRowValues, semantics.isNonAdditive);
    const values = [prim, cmp].filter((v): v is number => v != null);
    const unit = resolveUnitScale({
      values,
      mode: unitScaleMode,
      measureField: field,
      customUnitLabel,
    });
    const isDeduction = DEDUCTION_KEYWORDS.some((kw) => normLabel.includes(kw));

    return {
      field,
      label,
      normLabel,
      primaryValue: prim,
      comparisonValue: cmp,
      unit,
      isRatioMetric: semantics.isRatioMetric,
      isNonAdditive: semantics.isNonAdditive,
      isDeduction,
    };
  });
}

function parseFormulaEquations(raw: string): readonly ParsedEquation[] {
  const lines = raw
    .split(/[;\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s.includes('='));

  const result: ParsedEquation[] = [];
  for (const line of lines) {
    const eqIdx = line.indexOf('=');
    const lhs = line.slice(0, eqIdx).trim();
    const rhs = line.slice(eqIdx + 1).trim();
    if (lhs.length === 0 || rhs.length === 0) {
      continue;
    }

    const tokens = rhs.split(/\s*([+\-−*×/÷])\s*/).filter((t) => t.length > 0);
    const terms: {readonly name: string; readonly operator: TreeOperator}[] = [];
    let pendingOp: TreeOperator = '';
    for (const tok of tokens) {
      if (/^[+\-−*×/÷]$/.test(tok)) {
        pendingOp = normalizeOperator(tok);
      } else {
        terms.push({
          name: tok.trim(),
          operator: terms.length === 0 ? '' : pendingOp || '+',
        });
        pendingOp = '';
      }
    }
    if (terms.length > 0) {
      const firstOp = terms[1]?.operator ?? '+';
      const normalizedTerms = terms.map((t, idx) => ({
        name: t.name,
        operator: idx === 0 && (firstOp === '+' || firstOp === '−') ? '+' : t.operator,
      }));
      result.push({
        parentName: lhs,
        terms: normalizedTerms,
        joinOperator: firstOp,
      });
    }
  }
  return result;
}

function assembleFromEquations(
  equations: readonly ParsedEquation[],
  metrics: readonly MeasureMetric[],
  basePolarity: MetricPolarity,
): IbcsTreeNode | null {
  const eqByParent = new Map<string, ParsedEquation>();
  for (const eq of equations) {
    eqByParent.set(normalizeMetricName(eq.parentName), eq);
  }

  const findMetric = (name: string): MeasureMetric | undefined => {
    const norm = normalizeMetricName(name);
    return (
      metrics.find((m) => m.normLabel === norm) ??
      metrics.find((m) => normalizeMetricName(m.field.name) === norm) ??
      metrics.find((m) => m.normLabel.includes(norm) || norm.includes(m.normLabel))
    );
  };

  const visited = new Set<string>();
  const buildNode = (
    name: string,
    depth: number,
    operator: TreeOperator,
    parentMetric: MeasureMetric | undefined,
  ): IbcsTreeNode => {
    const metric = findMetric(name);
    const normKey = normalizeMetricName(metric?.label ?? name);
    const eq = !visited.has(normKey)
      ? eqByParent.get(normKey) ??
        eqByParent.get(normalizeMetricName(name))
      : undefined;

    const childNodes: IbcsTreeNode[] = [];
    if (eq != null && depth < 4) {
      visited.add(normKey);
      for (const term of eq.terms) {
        childNodes.push(buildNode(term.name, depth + 1, term.operator, metric));
      }
      visited.delete(normKey);
    }

    const unit =
      metric?.unit ??
      resolveUnitScale({values: [], mode: 'auto'});
    const sharePct =
      operator === '+' || operator === '−'
        ? computeSharePct(metric?.primaryValue ?? null, parentMetric?.primaryValue ?? null, unit)
        : null;

    return {
      id: `formula:${depth}:${normKey}`,
      label: metric?.label ?? name,
      depth,
      primaryValue: metric?.primaryValue ?? null,
      primaryScenario: 'AC',
      comparisonValue: metric?.comparisonValue ?? null,
      variance: computeOperandVariance(
        metric?.primaryValue ?? null,
        metric?.comparisonValue ?? null,
        operator,
        basePolarity,
      ),
      shareOfParentPct: sharePct,
      operator,
      childJoinOperator: eq?.joinOperator ?? '',
      unit,
      isRatioMetric: metric?.isRatioMetric ?? false,
      isNonAdditive: metric?.isNonAdditive ?? false,
      children: childNodes,
    };
  };

  return buildNode(equations[0].parentName, 0, '', undefined);
}

function tryBuildDupontTree(
  metrics: readonly MeasureMetric[],
  polarity: MetricPolarity,
): IbcsTreeNode | null {
  const find = (patterns: readonly RegExp[]): MeasureMetric | undefined =>
    metrics.find((m) => patterns.some((p) => p.test(m.normLabel)));

  const roe = find([/\broe\b/, /return on equity/]);
  const roa = find([/\broa\b/, /return on assets/]);
  const margin = find([/profit margin/, /net margin/, /ros\b/, /margin/]);
  const turnover = find([/asset turnover/, /turnover/]);
  const leverage = find([/leverage/, /equity multiplier/]);
  const netIncome = find([/net income/, /net profit/, /\bebit\b/]);
  const revenue = find([/net revenue/, /revenue/, /sales/]);
  const assets = find([/total assets/, /\bassets\b/]);

  const makeLeaf = (
    m: MeasureMetric,
    depth: number,
    op: TreeOperator,
    children: readonly IbcsTreeNode[] = [],
    joinOp: TreeOperator = '',
  ): IbcsTreeNode => ({
    id: `dupont:${depth}:${m.field.name}`,
    label: m.label,
    depth,
    primaryValue: m.primaryValue,
    primaryScenario: 'AC',
    comparisonValue: m.comparisonValue,
    variance: computeOperandVariance(
      m.primaryValue,
      m.comparisonValue,
      op,
      polarity,
    ),
    shareOfParentPct: null,
    operator: op,
    childJoinOperator: joinOp,
    unit: m.unit,
    isRatioMetric: m.isRatioMetric,
    isNonAdditive: m.isNonAdditive,
    children,
  });

  if (roa != null && margin != null && turnover != null) {
    const marginChildren: IbcsTreeNode[] = [];
    if (netIncome != null && revenue != null) {
      marginChildren.push(makeLeaf(netIncome, 2, ''));
      marginChildren.push(makeLeaf(revenue, 2, '÷'));
    }
    const turnoverChildren: IbcsTreeNode[] = [];
    if (revenue != null && assets != null) {
      turnoverChildren.push(makeLeaf(revenue, 2, ''));
      turnoverChildren.push(makeLeaf(assets, 2, '÷'));
    }
    const roaNode = makeLeaf(
      roa,
      roe != null && leverage != null ? 1 : 0,
      roe != null && leverage != null ? '' : '',
      [
        makeLeaf(
          margin,
          roe != null && leverage != null ? 2 : 1,
          '',
          marginChildren,
          marginChildren.length > 0 ? '÷' : '',
        ),
        makeLeaf(
          turnover,
          roe != null && leverage != null ? 2 : 1,
          '×',
          turnoverChildren,
          turnoverChildren.length > 0 ? '÷' : '',
        ),
      ],
      '×',
    );
    if (roe != null && leverage != null) {
      return makeLeaf(roe, 0, '', [roaNode, makeLeaf(leverage, 1, '×')], '×');
    }
    return roaNode;
  }

  return null;
}

function buildAccountEquationTree(
  metrics: readonly MeasureMetric[],
  polarity: MetricPolarity,
): IbcsTreeNode {
  // Choose result metric (e.g. Net Revenue, Gross Margin, EBIT) as root KPI;
  // fallback to the last metric if the first looks like Gross, else first.
  let rootIdx = metrics.findIndex((m) =>
    RESULT_KEYWORDS.some((kw) => m.normLabel.includes(kw)),
  );
  if (rootIdx < 0) {
    rootIdx =
      metrics.length >= 2 && metrics[0].normLabel.includes('gross')
        ? metrics.length - 1
        : 0;
  }

  const rootMetric = metrics[rootIdx];
  const componentMetrics = metrics.filter((_, idx) => idx !== rootIdx);

  const children: IbcsTreeNode[] = componentMetrics.map((m, idx) => {
    const op: TreeOperator = m.isDeduction ? '−' : '+';
    return {
      id: `kpi:1:${idx}:${m.field.name}`,
      label: m.label,
      depth: 1,
      primaryValue: m.primaryValue,
      primaryScenario: 'AC',
      comparisonValue: m.comparisonValue,
      variance: computeOperandVariance(
        m.primaryValue,
        m.comparisonValue,
        op,
        polarity,
      ),
      shareOfParentPct: computeSharePct(
        m.primaryValue,
        rootMetric.primaryValue,
        m.unit,
      ),
      operator: op,
      childJoinOperator: '',
      unit: m.unit,
      isRatioMetric: m.isRatioMetric,
      isNonAdditive: m.isNonAdditive,
      children: [],
    };
  });

  const hasDeduction = children.some((c) => c.operator === '−');
  return {
    id: `kpi:0:${rootMetric.field.name}`,
    label: rootMetric.label,
    depth: 0,
    primaryValue: rootMetric.primaryValue,
    primaryScenario: 'AC',
    comparisonValue: rootMetric.comparisonValue,
    variance: computeVariance(
      rootMetric.primaryValue,
      rootMetric.comparisonValue,
      polarity,
    ),
    shareOfParentPct: rootMetric.unit.isPercentMetric ? null : 100,
    operator: '',
    childJoinOperator: children.length > 0 ? (hasDeduction ? '−' : '+') : '',
    unit: rootMetric.unit,
    isRatioMetric: rootMetric.isRatioMetric,
    isNonAdditive: rootMetric.isNonAdditive,
    children,
  };
}

function computeSharePct(
  val: number | null,
  parentVal: number | null,
  unit: UnitScaleContext,
): number | null {
  if (
    unit.isPercentMetric ||
    val == null ||
    parentVal == null ||
    Math.abs(parentVal) <= 1e-9
  ) {
    return null;
  }
  return (Math.abs(val) / Math.abs(parentVal)) * 100;
}

function invertPolarity(p: MetricPolarity): MetricPolarity {
  return p === 'higher_is_good' ? 'lower_is_good' : 'higher_is_good';
}

function normalizeOperator(tok: string): TreeOperator {
  switch (tok) {
    case '+':
      return '+';
    case '-':
    case '−':
      return '−';
    case '*':
    case '×':
      return '×';
    case '/':
    case '÷':
      return '÷';
    default:
      return '+';
  }
}

function cleanMeasureLabel(field: LookerField): string {
  const short = field.label_short?.trim() ?? '';
  const full = field.label?.trim() ?? '';
  return short || full || field.name;
}

function normalizeMetricName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Looker measure types that are safe to sum across rows. */
const ADDITIVE_MEASURE_TYPES: ReadonlySet<string> = new Set([
  'sum',
  'sum_distinct',
  'count',
  'count_distinct',
  'running_total',
]);

/** Looker measure types that must never be summed across rows. */
const NON_ADDITIVE_MEASURE_TYPES: ReadonlySet<string> = new Set([
  'average',
  'average_distinct',
  'median',
  'median_distinct',
  'min',
  'max',
  'percent_of_total',
  'percent_of_previous',
]);

const RATIO_LABEL_PATTERN =
  /\b(pct|percent|margin|ratio|roa|roe|roic|turnover|rate|multiple|multiplier|leverage)\b/;

/** Describes how a measure combines across rows and how it is displayed. */
export interface MeasureSemantics {
  /** True when summing across rows is meaningless (percentage, ratio, average). */
  readonly isNonAdditive: boolean;
  /** True for unit-less multipliers displayed as `0.80×`. */
  readonly isRatioMetric: boolean;
}

/**
 * Classifies a measure as additive or non-additive.
 *
 * Evidence is weighed in order of reliability: an explicit percent format,
 * then the LookML measure type, and only then the label. A ratio-sounding label
 * ("Gross Margin", "Turnover", "Rate") counts as a ratio only for small,
 * unit-less values, because the same words routinely name absolute currency
 * amounts that must be summed.
 */
export function classifyMeasureSemantics(
  field: LookerField | undefined,
  rowValues: readonly number[],
): MeasureSemantics {
  const probe = resolveUnitScale({
    values: rowValues,
    mode: 'auto',
    measureField: field,
  });
  if (probe.isPercentMetric) {
    return {isNonAdditive: true, isRatioMetric: false};
  }
  const measureType = (field?.type ?? '').toLowerCase();
  if (ADDITIVE_MEASURE_TYPES.has(measureType)) {
    return {isNonAdditive: false, isRatioMetric: false};
  }
  const normLabel = normalizeMetricName(
    field?.label_short || field?.label || field?.name || '',
  );
  const isSmallAndUnitless =
    rowValues.length > 0 &&
    probe.unitSuffix.length === 0 &&
    rowValues.every((v) => Math.abs(v) < 100);
  const isRatioMetric =
    isSmallAndUnitless && RATIO_LABEL_PATTERN.test(normLabel);
  return {
    isNonAdditive: isRatioMetric || NON_ADDITIVE_MEASURE_TYPES.has(measureType),
    isRatioMetric,
  };
}

function aggregateRowValues(
  values: readonly number[],
  isNonAdditive: boolean,
): number | null {
  if (values.length === 0) {
    return null;
  }
  let total = 0;
  for (const v of values) {
    total += v;
  }
  return isNonAdditive ? total / values.length : total;
}

/**
 * Variance of a formula operand, colored by its effect on the parent KPI.
 *
 * Deductions (`−`) invert polarity: a higher cost is unfavorable. Divisors
 * (`÷`) are reported neutrally: a larger denominator is not good or bad
 * performance in itself, and the same metric frequently appears elsewhere in
 * the tree as a numerator, where it would otherwise carry the opposite color.
 */
function computeOperandVariance(
  primary: number | null,
  comparison: number | null,
  operator: TreeOperator,
  polarity: MetricPolarity,
): VarianceResult {
  if (operator === '÷') {
    const raw = computeVariance(primary, comparison, polarity);
    return {deltaAbs: raw.deltaAbs, deltaPct: raw.deltaPct, isFavorable: null};
  }
  return computeVariance(
    primary,
    comparison,
    operator === '−' ? invertPolarity(polarity) : polarity,
  );
}
