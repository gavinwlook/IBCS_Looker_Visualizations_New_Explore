project_name: "ibcs_looker_visualizations_new_explore"

constant: VIS_TIMESERIES_LABEL {
  value: "IBCS Time-Series Variance"
  export: override_optional
}

constant: VIS_VARIANCE_BAR_LABEL {
  value: "IBCS Structural Variance Bar"
  export: override_optional
}

constant: VIS_PIN_CHART_LABEL {
  value: "IBCS Pin / Lollipop Variance"
  export: override_optional
}

constant: VIS_WATERFALL_LABEL {
  value: "IBCS Waterfall / Bridge"
  export: override_optional
}

constant: VIS_LINE_LABEL {
  value: "IBCS Line Chart"
  export: override_optional
}

constant: VIS_TABLE_LABEL {
  value: "IBCS Variance Table"
  export: override_optional
}

constant: VIS_TREE_LABEL {
  value: "IBCS Decomposition Tree"
  export: override_optional
}

visualization: {
  id: "ibcs_timeseries"
  label: "@{VIS_TIMESERIES_LABEL}"
  file: "viz/ibcs_timeseries.js"
}

visualization: {
  id: "ibcs_variance_bar"
  label: "@{VIS_VARIANCE_BAR_LABEL}"
  file: "viz/ibcs_variance_bar.js"
}

visualization: {
  id: "ibcs_pin_chart"
  label: "@{VIS_PIN_CHART_LABEL}"
  file: "viz/ibcs_pin_chart.js"
}

visualization: {
  id: "ibcs_waterfall"
  label: "@{VIS_WATERFALL_LABEL}"
  file: "viz/ibcs_waterfall.js"
}

visualization: {
  id: "ibcs_line"
  label: "@{VIS_LINE_LABEL}"
  file: "viz/ibcs_line.js"
}

visualization: {
  id: "ibcs_table"
  label: "@{VIS_TABLE_LABEL}"
  file: "viz/ibcs_table.js"
}

visualization: {
  id: "ibcs_tree"
  label: "@{VIS_TREE_LABEL}"
  file: "viz/ibcs_tree.js"
}
