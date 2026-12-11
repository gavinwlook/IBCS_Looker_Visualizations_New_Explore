import {describe, expect, it} from 'vitest';

import {normalizeIbcsData} from './data_adapter';
import {createIbcsPlugin} from './lifecycle';
import type {
  LookerQueryResponse,
  LookerRow,
  LookerVisConfig,
  LookerVisOptions,
} from './looker_types';
import {
  buildDynamicScenarioOptions,
  createBaseIbcsOptions,
  getConfigColor,
  resolveIbcsPaletteFromConfig,
} from './options_builder';

function createSampleQuery(): {
  readonly data: LookerRow[];
  readonly queryResponse: LookerQueryResponse;
} {
  const queryResponse: LookerQueryResponse = {
    fields: {
      dimensions: [{name: 'month', label: 'Month'}],
      measures: [{name: 'net_revenue', label: 'Net Revenue'}],
      pivots: [{name: 'version', label: 'Version'}],
    },
    pivots: [
      {key: 'AC', label: 'AC'},
      {key: 'rFC', label: 'rFC'},
      {key: 'PY', label: 'PY'},
    ],
  };
  const data: LookerRow[] = [
    {
      'month': {value: 'Apr'},
      'net_revenue': {
        'AC': {value: 200},
        'rFC': {value: null},
        'PY': {value: 190},
      },
    },
  ];
  return {data, queryResponse};
}

describe('ibcs-core options_builder', () => {
  it('orders sections Plot -> Header -> Values with positive sequential orders', () => {
    const base = createBaseIbcsOptions({
      'chart_style': {
        type: 'string',
        label: 'Chart Style',
        display: 'radio',
        values: [{'Columns': 'column'}, {'Lines': 'line'}],
        default: 'column',
        section: 'Plot',
        order: 1,
      },
    });

    const entries = Object.values(base);
    const sectionsSeen: string[] = [];
    let prevOrder = 0;
    for (const opt of entries) {
      expect(opt.section).toBeDefined();
      expect(opt.order).toBeGreaterThan(0);
      expect(opt.order!).toBeGreaterThanOrEqual(prevOrder);
      prevOrder = opt.order!;
      if (sectionsSeen[sectionsSeen.length - 1] !== opt.section) {
        sectionsSeen.push(opt.section!);
      }
      if (opt.type === 'string' || opt.type === 'number') {
        expect(opt.display).toBeDefined();
      }
    }

    expect(sectionsSeen).toEqual(['Plot', 'Header', 'Values']);
  });

  it('omits outlier_cap_pct and widens manual_max_scale when includeOutlierCap is false', () => {
    const base = createBaseIbcsOptions({}, {includeOutlierCap: false});
    expect(base['outlier_cap_pct']).toBeUndefined();
    expect(base['manual_max_scale'].display_size).toBe('normal');
  });

  it('applies progressive disclosure for header toggle and custom color pickers', () => {
    const {data, queryResponse} = createSampleQuery();
    const base = createBaseIbcsOptions();
    const dataset = normalizeIbcsData(data, queryResponse, {});
    const dims = queryResponse.fields.dimensions ?? [];
    const meas = queryResponse.fields.measures ?? [];

    const defaultDyn = buildDynamicScenarioOptions(base, {
      config: {},
      dataset,
      dimensions: dims,
      measures: meas,
    });
    expect(defaultDyn.options['header_org']).toBeDefined();
    expect(defaultDyn.options['header_title']).toBeDefined();
    expect(defaultDyn.options['header_message']).toBeDefined();
    expect(defaultDyn.options['positive_color']).toBeUndefined();
    expect(defaultDyn.options['negative_color']).toBeUndefined();
    expect(defaultDyn.options['scenario_ac'].section).toBe('Data');
    // Ensure dropdown values arrays are distinct instances per option.
    expect(defaultDyn.options['scenario_ac'].values).not.toBe(
      defaultDyn.options['scenario_py'].values,
    );

    const hiddenHeaderAndCustom = buildDynamicScenarioOptions(base, {
      config: {
        'show_ibcs_header': false,
        'variance_palette': 'custom',
      },
      dataset,
      dimensions: dims,
      measures: meas,
    });
    expect(hiddenHeaderAndCustom.options['header_org']).toBeUndefined();
    expect(hiddenHeaderAndCustom.options['header_title']).toBeUndefined();
    expect(hiddenHeaderAndCustom.options['header_message']).toBeUndefined();
    expect(hiddenHeaderAndCustom.options['positive_color'].display).toBe('color');
    expect(hiddenHeaderAndCustom.options['negative_color'].display).toBe('color');
    expect(hiddenHeaderAndCustom.signature).not.toBe(defaultDyn.signature);
  });

  it('keeps signature stable when typing text/number values to avoid focus loss', () => {
    const {data, queryResponse} = createSampleQuery();
    const base = createBaseIbcsOptions();
    const dataset = normalizeIbcsData(data, queryResponse, {});
    const dims = queryResponse.fields.dimensions ?? [];
    const meas = queryResponse.fields.measures ?? [];

    const first = buildDynamicScenarioOptions(base, {
      config: {'header_title': 'Rev', 'manual_max_scale': 500},
      dataset,
      dimensions: dims,
      measures: meas,
    });
    const second = buildDynamicScenarioOptions(base, {
      config: {'header_title': 'Revenue FY27', 'manual_max_scale': 1000},
      dataset,
      dimensions: dims,
      measures: meas,
    });
    expect(second.signature).toBe(first.signature);
  });

  it('resolves custom favorable and unfavorable colors from strings or arrays', () => {
    expect(getConfigColor({'positive_color': '#0055AA'}, 'positive_color', '#111')).toBe(
      '#0055AA',
    );
    expect(
      getConfigColor({'positive_color': ['#22AA44']}, 'positive_color', '#111'),
    ).toBe('#22AA44');

    const customPalette = resolveIbcsPaletteFromConfig({
      'variance_palette': 'custom',
      'positive_color': '#0A7B83',
      'negative_color': ['#C0392B'],
    });
    expect(customPalette.favorable).toBe('#0A7B83');
    expect(customPalette.unfavorable).toBe('#C0392B');

    const classicPalette = resolveIbcsPaletteFromConfig({
      'variance_palette': 'ibcs_classic',
      'positive_color': '#0A7B83',
    });
    expect(classicPalette.favorable).toBe('#8CB400');
  });

  it('syncs plugin.options alongside registerOptions trigger in lifecycle', () => {
    const {data, queryResponse} = createSampleQuery();
    const registered: LookerVisOptions[] = [];
    const plugin = createIbcsPlugin({
      id: 'ibcs_test',
      label: 'IBCS Test',
      baseOptions: createBaseIbcsOptions(),
      filterOptions: (options, {config}) => {
        if (config['hide_cap'] === true) {
          delete options['outlier_cap_pct'];
        }
        return options;
      },
      render: () => {},
    });

    plugin.trigger = (event, payload) => {
      if (event === 'registerOptions') {
        registered.push(payload as LookerVisOptions);
      }
    };

    const el = document.createElement('div');
    plugin.create(el, {});
    const config1: LookerVisConfig = {};
    plugin.updateAsync(data, el, config1, queryResponse, {print: true}, () => {});
    expect(registered.length).toBe(1);
    expect(plugin.options).toBe(registered[0]);
    expect(plugin.options['outlier_cap_pct']).toBeDefined();

    // Typing a text value should not re-trigger registerOptions.
    plugin.updateAsync(
      data,
      el,
      {'header_title': 'Updated Title'},
      queryResponse,
      {print: true},
      () => {},
    );
    expect(registered.length).toBe(1);

    // Toggling filter condition should re-register and widen manual_max_scale.
    plugin.updateAsync(
      data,
      el,
      {'hide_cap': true},
      queryResponse,
      {print: true},
      () => {},
    );
    expect(registered.length).toBe(2);
    expect(plugin.options['outlier_cap_pct']).toBeUndefined();
    expect(plugin.options['manual_max_scale'].display_size).toBe('normal');
  });
});
