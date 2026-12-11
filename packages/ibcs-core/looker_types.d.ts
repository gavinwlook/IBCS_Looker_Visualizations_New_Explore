/**
 * @fileoverview Ambient and exported TypeScript declarations for the Looker
 * Custom Visualization API v2 host bridge. Uses `declare interface` to preserve external Looker host property names cleanly across bundlers and
 * minifiers in standard TypeScript.
 */

// Looker API uses snake_case field names.

/** Represents a single Looker drill or action link on a cell. */
export declare interface LookerLink {
  label: string;
  url: string;
  type?: string;
  type_label?: string;
}

/** Represents a single cell in a Looker Visualization API v2 data row. */
export declare interface LookerCell {
  value: string | number | boolean | null | undefined;
  rendered?: string | null;
  html?: string | null;
  links?: LookerLink[];
}

/** Maps Looker pivot keys to cell values. */
export declare interface LookerPivotCellMap {
  [pivotKey: string]: LookerCell | undefined;
}

/** Represents a single row in `data` (flat cells or pivot maps). */
export declare interface LookerRow {
  [fieldName: string]: LookerCell | LookerPivotCellMap | undefined;
}

/** Metadata for a Looker dimension, measure, or table calculation. */
export declare interface LookerField {
  name: string;
  label?: string;
  label_short?: string | null;
  type?: string;
  value_format?: string | null;
  value_format_name?: string | null;
  is_numeric?: boolean;
  view_label?: string;
}

/** Metadata entry inside a Looker pivot descriptor. */
export declare interface LookerPivotMetadataEntry {
  label?: string | null;
  rendered?: string | null;
}

/** Describes a single pivot column in `queryResponse.pivots`. */
export declare interface LookerPivot {
  key: string;
  label?: string;
  is_total?: boolean;
  data?: {[fieldName: string]: string | null | undefined};
  metadata?: {[fieldName: string]: LookerPivotMetadataEntry | null | undefined};
}

/** Field collections attached to `queryResponse.fields`. */
export declare interface LookerQueryFields {
  dimensions?: LookerField[];
  measures?: LookerField[];
  table_calculations?: LookerField[];
  dimension_like?: LookerField[];
  measure_like?: LookerField[];
  pivots?: LookerField[];
}

/** Metadata payload passed to `updateAsync`. */
export declare interface LookerQueryResponse {
  fields: LookerQueryFields;
  pivots?: LookerPivot[];
  has_totals?: boolean;
  has_row_totals?: boolean;
}

/** Visualization configuration map edited in Looker's Edit pane. */
export declare interface LookerVisConfig {
  [optionName: string]: string | number | boolean | string[] | null | undefined;
}

/** Single option value label->value mapping for select/radio controls. */
export declare interface LookerVisOptionValue {
  [label: string]: string;
}

/** Descriptor for a Looker Edit-pane visualization option. */
export declare interface LookerVisOption {
  type: 'string' | 'number' | 'boolean' | 'array';
  label: string;
  default?: string | number | boolean | string[];
  display?: 'text' | 'select' | 'radio' | 'number' | 'range' | 'color' | 'colors';
  values?: LookerVisOptionValue[];
  placeholder?: string;
  section?: string;
  order?: number;
  display_size?: 'normal' | 'half' | 'third';
  min?: number;
  max?: number;
  step?: number;
}

/** Map of option keys to descriptors. */
export declare interface LookerVisOptions {
  [optionName: string]: LookerVisOption;
}

/** Error payload passed to `this.addError`. */
export declare interface LookerVisError {
  group?: string;
  title: string;
  message: string;
}

/** Render context details passed to `updateAsync`. */
export declare interface LookerVisDetails {
  print?: boolean;
  crossfilterEnabled?: boolean;
  crossfilters?: unknown[];
  changed?: {
    config?: boolean;
    data?: boolean;
    queryResponse?: boolean;
    size?: boolean;
  };
}

/** Payload passed to `this.trigger('printSize', ...)`. */
export declare interface LookerPrintSizePayload {
  heightExpanded: number;
}

/** Looker Custom Visualization API v2 plugin object. */
export declare interface LookerVisualizationPlugin {
  id: string;
  label: string;
  options: LookerVisOptions;
  create: (
    this: LookerVisualizationPlugin,
    element: HTMLElement,
    config: LookerVisConfig,
  ) => void;
  updateAsync: (
    this: LookerVisualizationPlugin,
    data: LookerRow[],
    element: HTMLElement,
    config: LookerVisConfig,
    queryResponse: LookerQueryResponse,
    details: LookerVisDetails | undefined,
    done: () => void,
  ) => void;
  addError?: (error: LookerVisError) => void;
  clearErrors?: (group?: string) => void;
  trigger?: (
    event: string,
    payload: LookerVisOptions | LookerPrintSizePayload | unknown[],
  ) => void;
}

/** Options accepted by `LookerCharts.Utils.openDrillMenu`. */
export declare interface LookerDrillMenuOptions {
  links: LookerLink[];
  event: Event;
}

/** Options accepted by `LookerCharts.Utils.toggleCrossfilter`. */
export declare interface LookerCrossfilterOptions {
  row: LookerRow;
  pivot?: LookerPivot;
  event: Event;
}

/** Global LookerCharts utility namespace injected by the Looker host iframe. */
export declare interface LookerChartsNamespace {
  Utils: {
    textForCell: (cell: LookerCell) => string;
    htmlForCell: (cell: LookerCell) => string;
    filterableValueForCell: (cell: LookerCell) => string;
    openDrillMenu: (options: LookerDrillMenuOptions) => void;
    toggleCrossfilter?: (options: LookerCrossfilterOptions) => void;
    getCrossfilterSelection?: (
      row: LookerRow,
      pivot?: LookerPivot,
    ) => number;
  };
}

/** Global `looker` namespace injected by the Looker host iframe. */
export declare interface LookerHostNamespace {
  plugins: {
    visualizations: {
      add: (plugin: LookerVisualizationPlugin) => void;
    };
  };
}

declare global {
  interface Window {
    looker?: LookerHostNamespace;
    LookerCharts?: LookerChartsNamespace;
  }
}
