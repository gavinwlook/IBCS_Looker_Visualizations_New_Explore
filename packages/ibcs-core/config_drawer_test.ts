import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {
  formatConfigAsLookMl,
  resolveInlineStyleButtonMode,
} from './config_drawer';
import {createIbcsPlugin} from './lifecycle';
import type {LookerQueryResponse, LookerRow, LookerVisConfig} from './looker_types';
import {createBaseIbcsOptions} from './options_builder';

function createFixture(): {
  readonly data: LookerRow[];
  readonly queryResponse: LookerQueryResponse;
} {
  return {
    queryResponse: {
      fields: {
        dimension_like: [{name: 'fin.month', label: 'Month'}],
        measure_like: [{name: 'fin.rev', label: 'Net Revenue'}],
      },
      pivots: [
        {key: 'AC', data: {'fin.version': 'AC'}},
        {key: 'PY', data: {'fin.version': 'PY'}},
        {key: 'PL', data: {'fin.version': 'PL'}},
      ],
    },
    data: [
      {
        'fin.month': {value: 'Apr'},
        'fin.rev': {'AC': {value: 200}, 'PY': {value: 190}, 'PL': {value: 195}},
      },
    ],
  };
}

describe('ibcs-core config_drawer', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    host.style.width = '720px';
    host.style.height = '420px';
    document.body.appendChild(host);
  });

  afterEach(() => {
    vi.useRealTimers();
    host.remove();
  });

  it('resolves inline Style button visibility cleanly across print, Explore, and Dashboard surfaces', () => {
    expect(
      resolveInlineStyleButtonMode({
        config: {'inline_style_button': 'always'},
        isPrint: true,
        isCrossfilterEnabled: false,
        containerHeight: 500,
      }),
    ).toBe('hidden');

    expect(
      resolveInlineStyleButtonMode({
        config: {},
        isPrint: false,
        isCrossfilterEnabled: false,
        containerHeight: 420,
        referrer: 'https://example.looker.com/explore-next/model/explore',
      }),
    ).toBe('visible');

    expect(
      resolveInlineStyleButtonMode({
        config: {},
        isPrint: false,
        isCrossfilterEnabled: false,
        containerHeight: 420,
        referrer: 'https://example.looker.com/dashboards/42',
      }),
    ).toBe('hover');

    expect(
      resolveInlineStyleButtonMode({
        config: {},
        isPrint: false,
        isCrossfilterEnabled: true,
        containerHeight: 420,
        referrer: 'https://example.looker.com/',
      }),
    ).toBe('hover');

    expect(
      resolveInlineStyleButtonMode({
        config: {'inline_style_button': 'hidden'},
        isPrint: false,
        isCrossfilterEnabled: false,
        containerHeight: 500,
      }),
    ).toBe('hidden');
  });

  it('formats non-default config options as clean LookML YAML', () => {
    const opts = createBaseIbcsOptions();
    const defaultsOnly = formatConfigAsLookMl({}, opts);
    expect(defaultsOnly).toContain('IBCS defaults');

    const custom = formatConfigAsLookMl(
      {
        'comparison_scenario': 'PL',
        'show_ibcs_header': false,
        'outlier_cap_pct': 50,
        'header_title': 'Net "Sales" FY27',
      },
      opts,
    );
    expect(custom).toContain('comparison_scenario: "PL"');
    expect(custom).toContain('show_ibcs_header: false');
    expect(custom).toContain('outlier_cap_pct: 50');
    expect(custom).toContain('header_title: "Net \\"Sales\\" FY27"');
    // Unchanged default keys are omitted.
    expect(custom).not.toContain('metric_polarity');
  });

  it('opens drawer, applies progressive disclosure, preserves focus, and triggers updateConfig only on user edits', () => {
    vi.useFakeTimers();
    const {data, queryResponse} = createFixture();
    const updateConfigEvents: LookerVisConfig[] = [];
    let lastRenderedConfig: LookerVisConfig = {};

    const plugin = createIbcsPlugin({
      id: 'ibcs_drawer_test',
      label: 'IBCS Drawer Test',
      baseOptions: createBaseIbcsOptions(),
      render: (ctx) => {
        lastRenderedConfig = {...ctx.config};
        const p = document.createElement('div');
        p.textContent = `cmp=${ctx.config['comparison_scenario'] ?? 'PY'} title=${ctx.config['header_title'] ?? ''}`;
        ctx.container.appendChild(p);
      },
    });

    plugin.trigger = (event, payload) => {
      if (event === 'updateConfig' && Array.isArray(payload) && payload[0] != null) {
        updateConfigEvents.push(payload[0] as LookerVisConfig);
      }
    };

    plugin.create(host, {});
    plugin.updateAsync(data, host, {}, queryResponse, {print: false}, () => {});

    // updateAsync must never emit updateConfig (avoids Looker refresh loops).
    expect(updateConfigEvents.length).toBe(0);

    const triggerBtn = host.querySelector(
      'button[data-ibcs-style-trigger="true"]',
    ) as HTMLButtonElement;
    expect(triggerBtn).not.toBeNull();
    expect(triggerBtn.classList.contains('ibcs-cfg-trigger--hidden')).toBe(false);

    // Open drawer and verify 4 tabs exist.
    triggerBtn.click();
    const tabs = Array.from(host.querySelectorAll('button[data-ibcs-tab]')).map(
      (el) => el.textContent,
    );
    expect(tabs).toEqual(['Plot', 'Header', 'Values', 'Data']);

    // Switch Compare Against radio to PL -> immediate re-render + immediate updateConfig.
    const plRadio = host.querySelector(
      '[data-ibcs-option="comparison_scenario"] input[value="PL"]',
    ) as HTMLInputElement;
    expect(plRadio).not.toBeNull();
    plRadio.checked = true;
    plRadio.dispatchEvent(new Event('change'));
    expect(lastRenderedConfig['comparison_scenario']).toBe('PL');
    expect(updateConfigEvents).toEqual([{'comparison_scenario': 'PL'}]);

    // Switch to Header tab, type in Chart Title, verify focus preserved and updateConfig debounced.
    (host.querySelector('button[data-ibcs-tab="Header"]') as HTMLButtonElement).click();
    const titleInput = host.querySelector(
      '[data-ibcs-option="header_title"] input[type="text"]',
    ) as HTMLInputElement;
    expect(titleInput).not.toBeNull();
    titleInput.focus();
    titleInput.value = 'Board Revenue';
    titleInput.dispatchEvent(new Event('input'));
    expect(document.activeElement).toBe(titleInput);
    expect(lastRenderedConfig['header_title']).toBe('Board Revenue');
    // Debounced: not flushed yet at 100ms, flushed after 350ms.
    vi.advanceTimersByTime(100);
    expect(updateConfigEvents.length).toBe(1);
    vi.advanceTimersByTime(300);
    expect(updateConfigEvents.length).toBe(2);
    expect(updateConfigEvents[1]).toEqual({'header_title': 'Board Revenue'});

    // Progressive disclosure: toggle Show Title Header OFF -> header_title disappears.
    const headerToggle = host.querySelector(
      '[data-ibcs-option="show_ibcs_header"] input[type="checkbox"]',
    ) as HTMLInputElement;
    headerToggle.checked = false;
    headerToggle.dispatchEvent(new Event('change'));
    expect(host.querySelector('[data-ibcs-option="header_title"]')).toBeNull();

    // Progressive disclosure on Values tab: selecting Custom Colors reveals color pickers.
    (host.querySelector('button[data-ibcs-tab="Values"]') as HTMLButtonElement).click();
    expect(host.querySelector('[data-ibcs-option="positive_color"]')).toBeNull();
    const customRadio = host.querySelector(
      '[data-ibcs-option="variance_palette"] input[value="custom"]',
    ) as HTMLInputElement;
    customRadio.checked = true;
    customRadio.dispatchEvent(new Event('change'));
    expect(host.querySelector('[data-ibcs-option="positive_color"]')).not.toBeNull();
    expect(host.querySelector('[data-ibcs-option="negative_color"]')).not.toBeNull();

    // Copy LookML fallback box opens cleanly in jsdom (where clipboard is absent).
    (host.querySelector('button[data-ibcs-action="copy-lookml"]') as HTMLButtonElement).click();
    const lookmlArea = host.querySelector('textarea') as HTMLTextAreaElement;
    expect(lookmlArea.value).toContain('comparison_scenario: "PL"');

    // Reset restores defaults (including previously hidden header_title).
    (host.querySelector('button[data-ibcs-action="reset"]') as HTMLButtonElement).click();
    expect(lastRenderedConfig['comparison_scenario']).toBe('PY');
    expect(lastRenderedConfig['show_ibcs_header']).toBe(true);
    expect(lastRenderedConfig['header_title']).toBe('');

    // Print mode hides trigger and closes drawer completely.
    plugin.updateAsync(data, host, {}, queryResponse, {print: true}, () => {});
    expect(triggerBtn.classList.contains('ibcs-cfg-trigger--hidden')).toBe(true);
    expect(
      host.querySelector('[data-ibcs-style-drawer="true"]')?.classList.contains('is-open'),
    ).toBe(false);
  });
});
