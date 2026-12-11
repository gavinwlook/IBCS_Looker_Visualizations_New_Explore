/**
 * @fileoverview Normalizes Looker Visualization API v2 query responses into a
 * unified IBCS dataset supporting BOTH LookML data contracts:
 *
 * - Shape A (Measure-per-Scenario): separate measures for Actual, Forecast,
 *   Plan/Budget, and Prior Year (e.g. `revenue_ac`, `revenue_pl`, `revenue_py`).
 * - Shape B (Pivoted Scenario Dimension): a single measure pivoted by a
 *   scenario/version dimension (e.g. a `version` dimension: `AC`, `rFC`, `FCT`, `PL`, `PY`).
 */

import type {
  LookerCell,
  LookerField,
  LookerLink,
  LookerPivot,
  LookerPivotCellMap,
  LookerQueryResponse,
  LookerRow,
  LookerVisConfig,
} from './looker_types';
import type {IbcsScenarioCode} from './tokens';
import {computeVariance, type MetricPolarity, type VarianceResult} from './variance';

/** Detected Looker query data shape. */
export type LookerDataShape = 'pivoted_scenario' | 'measure_per_scenario';

/** Active scenario slot mappings (either pivot keys or measure field names). */
export interface ScenarioMapping {
  readonly shape: LookerDataShape;
  readonly primaryMeasureName: string;
  readonly primaryMeasureField: LookerField | undefined;
  readonly acKey: string | null;
  readonly fcKey: string | null;
  readonly plKey: string | null;
  readonly pyKey: string | null;
  readonly comparisonRole: 'PL' | 'PY';
  readonly comparisonKey: string | null;
  readonly labels: Readonly<Record<IbcsScenarioCode, string>>;
  readonly availableCandidates: readonly ScenarioCandidate[];
}

/** Selectable pivot or measure candidate exposed in Looker Edit-pane dropdowns. */
export interface ScenarioCandidate {
  readonly key: string;
  readonly label: string;
  readonly inferredRole: IbcsScenarioCode | null;
  readonly priority: number;
}

/** Normalized IBCS datum for a single period, category, or hierarchy leaf. */
export interface IbcsDataPoint {
  readonly index: number;
  readonly category: string;
  readonly group: string | null;
  readonly hierarchyPath: readonly string[];
  readonly acValue: number | null;
  readonly fcValue: number | null;
  readonly plValue: number | null;
  readonly pyValue: number | null;
  /** Spliced primary value (AC when non-null, otherwise FC). */
  readonly primaryValue: number | null;
  /** Scenario tag for the primary value ('AC' or 'FC'). */
  readonly primaryScenario: 'AC' | 'FC';
  /** Active comparison value (PL or PY depending on config). */
  readonly comparisonValue: number | null;
  readonly comparisonScenario: 'PL' | 'PY';
  readonly variance: VarianceResult;
  readonly row: LookerRow;
  readonly primaryPivot?: LookerPivot;
  readonly primaryCell?: LookerCell;
  readonly links: readonly LookerLink[];
}

/** Fully normalized IBCS dataset consumed by all chart renderers. */
export interface IbcsDataset {
  readonly points: readonly IbcsDataPoint[];
  readonly dimensions: readonly LookerField[];
  readonly measures: readonly LookerField[];
  readonly mapping: ScenarioMapping;
  readonly hasForecast: boolean;
  /** Index of the first forecast-only point after actuals (for AC|FC divider). */
  readonly forecastStartIndex: number | null;
  /** Distinct group values when a 2nd dimension enables small multiples. */
  readonly groups: readonly string[];
  /** All finite numeric values across primary and comparison series (for scaling). */
  readonly allNumericValues: readonly number[];
}

/** Safely extracts a Looker cell from a flat or pivoted row. */
export function getCell(
  row: LookerRow,
  fieldName: string,
  pivotKey?: string,
): LookerCell | undefined {
  const entry = row[fieldName];
  if (entry == null || typeof entry !== 'object') {
    return undefined;
  }
  const isFlatCell =
    'value' in entry &&
    (entry['value'] === null || typeof entry['value'] !== 'object');
  if (pivotKey !== undefined) {
    if (isFlatCell) {
      return undefined;
    }
    return (entry as LookerPivotCellMap)[pivotKey];
  }
  return isFlatCell ? (entry as LookerCell) : undefined;
}

/** Safely extracts a finite numeric value from a Looker cell. */
export function getNumericValue(
  row: LookerRow,
  fieldName: string,
  pivotKey?: string,
): number | null {
  const cell = getCell(row, fieldName, pivotKey);
  const raw = cell?.value;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

/** Extracts display text for a Looker cell safely without HTML injection. */
export function getCellText(cell: LookerCell | undefined): string {
  if (cell == null) {
    return '';
  }
  const utils =
    typeof window !== 'undefined' ? window.LookerCharts?.Utils : undefined;
  if (utils != null && typeof utils.textForCell === 'function') {
    const text = utils.textForCell(cell);
    if (text.length > 0) {
      return text;
    }
  }
  if (cell.rendered != null && cell.rendered.length > 0) {
    return cell.rendered;
  }
  if (cell.value == null) {
    return '';
  }
  return String(cell.value);
}

/** Extracts deduplicated dimensions and measures (including table calcs). */
export function extractQueryFields(queryResponse: LookerQueryResponse): {
  readonly dimensions: readonly LookerField[];
  readonly measures: readonly LookerField[];
  readonly activePivots: readonly LookerPivot[];
} {
  const fields = queryResponse.fields;
  const rawDims =
    fields.dimension_like != null && fields.dimension_like.length > 0
      ? fields.dimension_like
      : fields.dimensions ?? [];
  const dimensions = rawDims.filter(
    (d) => !isHiddenSortHelper(d, rawDims.length),
  );
  const dimNames = new Set(rawDims.map((d) => d.name));
  const seenMeasures = new Set<string>();
  const combinedMeasures = [
    ...(fields.measure_like ?? []),
    ...(fields.measures ?? []),
    ...(fields.table_calculations ?? []),
  ];
  const measures: LookerField[] = [];
  for (const field of combinedMeasures) {
    if (!dimNames.has(field.name) && !seenMeasures.has(field.name)) {
      seenMeasures.add(field.name);
      measures.push(field);
    }
  }
  const activePivots = (queryResponse.pivots ?? []).filter((p) => !p.is_total);
  return {dimensions, measures, activePivots};
}

function isHiddenSortHelper(field: LookerField, totalDims: number): boolean {
  if (totalDims <= 1) {
    return false;
  }
  const name = field.name.toLowerCase();
  return name.endsWith('_sort') || name.endsWith('.sort_order');
}

/** Formats a readable label for a Looker pivot entry. */
export function formatPivotLabel(pivot: LookerPivot): string {
  if (pivot.metadata != null) {
    const parts: string[] = [];
    for (const meta of Object.values(pivot.metadata)) {
      const label = meta?.rendered || meta?.label;
      if (label != null && label.length > 0) {
        parts.push(label);
      }
    }
    if (parts.length > 0) {
      return parts.join(' · ');
    }
  }
  if (pivot.data != null) {
    const parts: string[] = [];
    for (const val of Object.values(pivot.data)) {
      if (val != null && val !== '') {
        parts.push(String(val));
      }
    }
    if (parts.length > 0) {
      return parts.join(' · ');
    }
  }
  if (pivot.label != null && pivot.label.length > 0) {
    return pivot.label;
  }
  return pivot.key.replace(/\|FIELD\|/g, ' · ');
}

/**
 * Infers an IBCS scenario role and tie-breaking priority from a pivot label or
 * measure name/label. Higher priority wins when multiple matches exist (e.g.,
 * `rFC` rolling forecast is preferred over multi-cycle `FCT`).
 */
export function inferScenarioRole(rawLabel: string): {
  readonly role: IbcsScenarioCode | null;
  readonly priority: number;
} {
  const normalized = rawLabel.trim().toLowerCase();
  const tokens = normalized.split(/[^a-z0-9]+/).filter((t) => t.length > 0);
  const hasToken = (t: string): boolean => tokens.includes(t);

  // Actuals (AC)
  if (normalized === 'ac' || normalized === 'act' || normalized === 'actual' || normalized === 'actuals') {
    return {role: 'AC', priority: 100};
  }
  if (hasToken('ac') || hasToken('act') || hasToken('actual') || hasToken('actuals')) {
    return {role: 'AC', priority: 80};
  }

  // Forecast (FC, rFC, FCT) — prefer rolling forecast `rFC` over generic `FCT`.
  if (normalized === 'rfc' || normalized === 'fc') {
    return {role: 'FC', priority: 100};
  }
  if (normalized === 'fct' || normalized === 'forecast') {
    return {role: 'FC', priority: 85};
  }
  if (hasToken('rfc') || hasToken('fc')) {
    return {role: 'FC', priority: 75};
  }
  if (hasToken('fct') || hasToken('forecast') || hasToken('est') || hasToken('estimate')) {
    return {role: 'FC', priority: 65};
  }

  // Plan / Budget (PL, BU, BUD)
  if (normalized === 'pl' || normalized === 'plan' || normalized === 'budget' || normalized === 'bu' || normalized === 'bud') {
    return {role: 'PL', priority: 100};
  }
  if (
    hasToken('pl') ||
    hasToken('plan') ||
    hasToken('budget') ||
    hasToken('bu') ||
    hasToken('bud') ||
    hasToken('target')
  ) {
    return {role: 'PL', priority: 80};
  }

  // Prior Year (PY, LY)
  if (normalized === 'py' || normalized === 'ly' || normalized === 'prior year' || normalized === 'last year') {
    return {role: 'PY', priority: 100};
  }
  if (hasToken('py') || hasToken('ly') || hasToken('prior') || hasToken('previous')) {
    return {role: 'PY', priority: 80};
  }

  return {role: null, priority: 0};
}

/** Resolves scenario mappings for either Shape A or Shape B queries. */
export function resolveScenarioMapping(
  queryResponse: LookerQueryResponse,
  config: LookerVisConfig,
): ScenarioMapping {
  const {measures, activePivots} = extractQueryFields(queryResponse);

  const selectedMeasureOpt = readStringOpt(config, 'measure_field');
  const primaryMeasureField =
    measures.find((m) => m.name === selectedMeasureOpt) ?? measures[0];
  const primaryMeasureName = primaryMeasureField?.name ?? '';

  const pivotCandidates: ScenarioCandidate[] = activePivots.map((pivot) => {
    const label = formatPivotLabel(pivot);
    const inferred = inferScenarioRole(label);
    return {
      key: pivot.key,
      label,
      inferredRole: inferred.role,
      priority: inferred.priority,
    };
  });

  const hasScenarioPivots =
    pivotCandidates.length > 0 &&
    pivotCandidates.some((c) => c.inferredRole != null);

  const shape: LookerDataShape =
    hasScenarioPivots || (activePivots.length >= 2 && measures.length === 1)
      ? 'pivoted_scenario'
      : 'measure_per_scenario';

  const candidates: readonly ScenarioCandidate[] =
    shape === 'pivoted_scenario'
      ? pivotCandidates
      : measures.map((m) => {
          const label = m.label_short || m.label || m.name;
          const inferred = inferScenarioRole(`${m.name} ${label}`);
          return {
            key: m.name,
            label,
            inferredRole: inferred.role,
            priority: inferred.priority,
          };
        });

  const pickBest = (role: IbcsScenarioCode): ScenarioCandidate | undefined => {
    let best: ScenarioCandidate | undefined;
    for (const c of candidates) {
      if (c.inferredRole === role) {
        if (best == null || c.priority > best.priority) {
          best = c;
        }
      }
    }
    return best;
  };

  const resolveSlot = (
    optKey: string,
    role: IbcsScenarioCode,
    fallback?: ScenarioCandidate,
  ): ScenarioCandidate | undefined => {
    const override = readStringOpt(config, optKey);
    if (override === '__none__') {
      return undefined;
    }
    if (override != null && override.length > 0 && override !== '__auto__') {
      const explicit = candidates.find((c) => c.key === override);
      if (explicit != null) {
        return explicit;
      }
    }
    return pickBest(role) ?? fallback;
  };

  // Fallback for generic Explores without IBCS names: 1st candidate = AC, 2nd = PL.
  // The PL fallback only ever claims a candidate with no recognized scenario
  // role: a series already identified as PY (or a second forecast such as FCT)
  // must never be relabelled and drawn with Plan notation.
  const firstFallback = candidates[0];
  const acCand = resolveSlot('scenario_ac', 'AC', firstFallback);
  const fcCand = resolveSlot('scenario_fc', 'FC');
  const secondFallback = candidates.find(
    (c) =>
      c.inferredRole == null &&
      c.key !== acCand?.key &&
      c.key !== fcCand?.key,
  );
  const plCand = resolveSlot('scenario_pl', 'PL', secondFallback);
  const pyCand = resolveSlot('scenario_py', 'PY');

  // Looker does not reliably inject option defaults into `config` before the
  // user first touches the Edit pane, so an absent preference must behave like
  // the declared default of the `comparison_scenario` option (Prior Year).
  const comparePref = readStringOpt(config, 'comparison_scenario') ?? 'PY';
  let comparisonRole: 'PL' | 'PY';
  let comparisonKey: string | null;
  if (comparePref === 'PY' && pyCand != null) {
    comparisonRole = 'PY';
    comparisonKey = pyCand.key;
  } else if (comparePref === 'PL' && plCand != null) {
    comparisonRole = 'PL';
    comparisonKey = plCand.key;
  } else if (pyCand != null && plCand == null) {
    comparisonRole = 'PY';
    comparisonKey = pyCand.key;
  } else if (plCand != null) {
    comparisonRole = 'PL';
    comparisonKey = plCand.key;
  } else if (pyCand != null) {
    comparisonRole = 'PY';
    comparisonKey = pyCand.key;
  } else {
    comparisonRole = 'PL';
    comparisonKey = null;
  }

  return {
    shape,
    primaryMeasureName,
    primaryMeasureField,
    acKey: acCand?.key ?? null,
    fcKey: fcCand?.key ?? null,
    plKey: plCand?.key ?? null,
    pyKey: pyCand?.key ?? null,
    comparisonRole,
    comparisonKey,
    labels: {
      'AC': acCand?.label ?? 'AC',
      'FC': fcCand?.label ?? 'FC',
      'PL': plCand?.label ?? 'PL',
      'PY': pyCand?.label ?? 'PY',
    },
    availableCandidates: candidates,
  };
}

/** Returns the display label for an IBCS scenario code (minifier-safe). */
export function getScenarioLabel(
  mapping: ScenarioMapping,
  code: IbcsScenarioCode,
): string {
  switch (code) {
    case 'AC':
      return mapping.labels['AC'];
    case 'FC':
      return mapping.labels['FC'];
    case 'PL':
      return mapping.labels['PL'];
    case 'PY':
      return mapping.labels['PY'];
    default: {
      const exhaustive: never = code;
      return exhaustive;
    }
  }
}

/** Normalizes Looker `data` + `queryResponse` into a chart-ready IBCS dataset. */
export function normalizeIbcsData(
  data: readonly LookerRow[],
  queryResponse: LookerQueryResponse,
  config: LookerVisConfig,
): IbcsDataset {
  const {dimensions, measures, activePivots} = extractQueryFields(queryResponse);
  const mapping = resolveScenarioMapping(queryResponse, config);
  const polarity: MetricPolarity =
    readStringOpt(config, 'metric_polarity') === 'lower_is_good'
      ? 'lower_is_good'
      : 'higher_is_good';

  const pivotByKey = new Map<string, LookerPivot>();
  for (const pivot of activePivots) {
    pivotByKey.set(pivot.key, pivot);
  }

  const readScenarioVal = (
    row: LookerRow,
    slotKey: string | null,
  ): {readonly val: number | null; readonly cell: LookerCell | undefined} => {
    if (slotKey == null) {
      return {val: null, cell: undefined};
    }
    if (mapping.shape === 'pivoted_scenario') {
      const cell = getCell(row, mapping.primaryMeasureName, slotKey);
      return {val: getNumericValue(row, mapping.primaryMeasureName, slotKey), cell};
    }
    const cell = getCell(row, slotKey);
    return {val: getNumericValue(row, slotKey), cell};
  };

  // Optional 2nd dimension serves as small-multiple group or hierarchy parent.
  const hasGroupDim = dimensions.length >= 2;
  const catDimIndex = hasGroupDim ? 0 : 0;
  const groupDimIndex = hasGroupDim ? 1 : -1;

  // Allow reversing which dimension is the small-multiple group via config.
  const swapDims = config['swap_group_dimension'] === true && hasGroupDim;
  const effectiveCatDim = dimensions[swapDims ? 1 : catDimIndex];
  const effectiveGroupDim =
    groupDimIndex >= 0 ? dimensions[swapDims ? 0 : groupDimIndex] : undefined;

  const points: IbcsDataPoint[] = [];
  const allNumericValues: number[] = [];
  const groupSet = new Set<string>();
  let hasForecast = false;
  let forecastStartIndex: number | null = null;
  let sawActual = false;

  for (let i = 0; i < data.length; i++) {
    const row = data[i];
    const catCell =
      effectiveCatDim != null ? getCell(row, effectiveCatDim.name) : undefined;
    const rawCat = getCellText(catCell);
    const category = rawCat.length > 0 ? rawCat : '(Unassigned)';

    const groupCell =
      effectiveGroupDim != null
        ? getCell(row, effectiveGroupDim.name)
        : undefined;
    const rawGroup =
      effectiveGroupDim != null ? getCellText(groupCell) || '(Unassigned)' : null;
    if (rawGroup != null) {
      groupSet.add(rawGroup);
    }

    const hierarchyPath = dimensions.map((d) => {
      const text = getCellText(getCell(row, d.name));
      return text.length > 0 ? text : '(Unassigned)';
    });

    const ac = readScenarioVal(row, mapping.acKey);
    const fc = readScenarioVal(row, mapping.fcKey);
    const pl = readScenarioVal(row, mapping.plKey);
    const py = readScenarioVal(row, mapping.pyKey);

    // Splice AC + FC: render AC when present; seamlessly switch to FC when AC is null.
    let primaryValue: number | null;
    let primaryScenario: 'AC' | 'FC';
    let primaryCell: LookerCell | undefined;
    let primaryPivot: LookerPivot | undefined;

    if (ac.val != null) {
      primaryValue = ac.val;
      primaryScenario = 'AC';
      primaryCell = ac.cell;
      primaryPivot =
        mapping.shape === 'pivoted_scenario' && mapping.acKey != null
          ? pivotByKey.get(mapping.acKey)
          : undefined;
      sawActual = true;
    } else if (fc.val != null) {
      primaryValue = fc.val;
      primaryScenario = 'FC';
      primaryCell = fc.cell;
      primaryPivot =
        mapping.shape === 'pivoted_scenario' && mapping.fcKey != null
          ? pivotByKey.get(mapping.fcKey)
          : undefined;
      hasForecast = true;
      if (sawActual && forecastStartIndex == null) {
        forecastStartIndex = points.length;
      }
    } else {
      primaryValue = null;
      primaryScenario = 'AC';
      primaryCell = ac.cell;
    }

    const comparisonValue = mapping.comparisonRole === 'PY' ? py.val : pl.val;
    const variance = computeVariance(primaryValue, comparisonValue, polarity);

    if (primaryValue != null) {
      allNumericValues.push(primaryValue);
    }
    if (comparisonValue != null) {
      allNumericValues.push(comparisonValue);
    }

    const links: LookerLink[] = [];
    if (primaryCell?.links != null) {
      links.push(...primaryCell.links);
    }
    if (catCell?.links != null) {
      links.push(...catCell.links);
    }

    points.push({
      index: i,
      category,
      group: rawGroup,
      hierarchyPath,
      acValue: ac.val,
      fcValue: fc.val,
      plValue: pl.val,
      pyValue: py.val,
      primaryValue,
      primaryScenario,
      comparisonValue,
      comparisonScenario: mapping.comparisonRole,
      variance,
      row,
      primaryPivot,
      primaryCell,
      links,
    });
  }

  return {
    points,
    dimensions,
    measures,
    mapping,
    hasForecast,
    forecastStartIndex,
    groups: Array.from(groupSet),
    allNumericValues,
  };
}

function readStringOpt(
  config: LookerVisConfig,
  key: string,
): string | undefined {
  const val = config[key];
  return typeof val === 'string' ? val : undefined;
}
