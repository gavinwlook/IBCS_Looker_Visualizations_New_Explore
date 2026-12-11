import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {
  formatConfigAsLookMl,
  resolveInlineStyleButtonMode,
} from './config_drawer';
import {createIbcsPlugin} from './lifecycle';
import type {
  LookerQueryResponse,
  LookerRow,
  LookerVisConfig,
  LookerVisDetails,
} from './looker_types';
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

/**
 * Mounts a plugin against a minimal Looker host.
 * - `none`: the host swallows `updateConfig` and never calls back
 * - `sync`: the host merges the patch and calls `updateAsync` straight away
 * - `manual`: the test decides when the host calls back
 */
function mountPlugin(host: HTMLElement, echo: 'none' | 'sync' | 'manual') {
  const {data, queryResponse} = createFixture();
  const sent: LookerVisConfig[] = [];
  let hostConfig: LookerVisConfig = {};
  let rendered: LookerVisConfig = {};

  const plugin = createIbcsPlugin({
    id: 'ibcs_drawer_test',
    label: 'IBCS Drawer Test',
    baseOptions: createBaseIbcsOptions(),
    render: (ctx) => {
      rendered = {...ctx.config};
      const p = document.createElement('div');
      p.textContent = `cmp=${ctx.config['comparison_scenario'] ?? 'PY'}`;
      ctx.container.appendChild(p);
    },
  });
  const update = (details: LookerVisDetails = {print: false}): void => {
    plugin.updateAsync(data, host, {...hostConfig}, queryResponse, details, () => {});
  };
  plugin.trigger = (event, payload) => {
    if (event !== 'updateConfig' || !Array.isArray(payload)) {
      return;
    }
    const patch = payload[0] as LookerVisConfig;
    sent.push(patch);
    if (echo === 'sync') {
      hostConfig = {...hostConfig, ...patch};
      update();
    }
  };
  plugin.create(host, {});
  update();

  const q = <T extends Element>(selector: string): T => {
    const el = host.querySelector(selector);
    if (el == null) {
      throw new Error(`missing element: ${selector}`);
    }
    return el as T;
  };
  return {
    sent,
    update,
    q,
    rendered: () => rendered,
    setHostConfig: (config: LookerVisConfig) => {
      hostConfig = config;
    },
    trigger: () => q<HTMLButtonElement>('button[data-ibcs-style-trigger="true"]'),
    drawer: () => q<HTMLElement>('[data-ibcs-style-drawer="true"]'),
    status: () => q<HTMLElement>('.ibcs-cfg-status'),
    tab: (name: string) => q<HTMLButtonElement>(`button[data-ibcs-tab="${name}"]`),
  };
}

describe('ibcs-core config_drawer', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('div');
    host.style.width = '720px';
    host.style.height = '420px';
    document.body.appendChild(host);
  });

  afterEach(() => {
    vi.useRealTimers();
    host.remove();
  });

  it('resolves inline Style button visibility across print, Explore, and Dashboard surfaces', () => {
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

    // Without any dashboard signal the button stays visible, even on a host
    // that only reveals its origin as the referrer.
    expect(
      resolveInlineStyleButtonMode({
        config: {},
        isPrint: false,
        isCrossfilterEnabled: false,
        containerHeight: 420,
        referrer: 'https://example.looker.com/',
      }),
    ).toBe('visible');

    expect(
      resolveInlineStyleButtonMode({
        config: {'inline_style_button': 'hidden'},
        isPrint: false,
        isCrossfilterEnabled: false,
        containerHeight: 500,
      }),
    ).toBe('hidden');
  });

  it('formats non-default config options as LookML', () => {
    const opts = createBaseIbcsOptions();
    expect(formatConfigAsLookMl({}, opts)).toContain('IBCS defaults');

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

  it('applies edits live, discloses options progressively, and sends updateConfig only on user edits', () => {
    const m = mountPlugin(host, 'none');

    // Rendering alone must never emit updateConfig (it would loop in Looker).
    expect(m.sent.length).toBe(0);
    expect(m.trigger().classList.contains('ibcs-cfg-trigger--hidden')).toBe(false);

    m.trigger().click();
    const tabs = Array.from(host.querySelectorAll('button[data-ibcs-tab]')).map(
      (el) => el.textContent,
    );
    expect(tabs).toEqual(['Plot', 'Header', 'Values', 'Data']);

    // A radio change re-renders at once and is sent at once.
    const plRadio = m.q<HTMLInputElement>(
      '[data-ibcs-option="comparison_scenario"] input[value="PL"]',
    );
    plRadio.checked = true;
    plRadio.dispatchEvent(new Event('change'));
    expect(m.rendered()['comparison_scenario']).toBe('PL');
    expect(m.sent).toEqual([{'comparison_scenario': 'PL'}]);

    // Typing keeps keyboard focus and is debounced.
    m.tab('Header').click();
    const titleInput = m.q<HTMLInputElement>(
      '[data-ibcs-option="header_title"] input[type="text"]',
    );
    titleInput.focus();
    titleInput.value = 'Board Revenue';
    titleInput.dispatchEvent(new Event('input'));
    expect(document.activeElement).toBe(titleInput);
    expect(m.rendered()['header_title']).toBe('Board Revenue');
    vi.advanceTimersByTime(100);
    expect(m.sent.length).toBe(1);
    vi.advanceTimersByTime(300);
    expect(m.sent.length).toBe(2);
    expect(m.sent[1]).toEqual({'header_title': 'Board Revenue'});

    // Switching the header off removes its text fields.
    const headerToggle = m.q<HTMLInputElement>(
      '[data-ibcs-option="show_ibcs_header"] input[type="checkbox"]',
    );
    headerToggle.checked = false;
    headerToggle.dispatchEvent(new Event('change'));
    expect(host.querySelector('[data-ibcs-option="header_title"]')).toBeNull();

    // Choosing custom colors reveals the color pickers.
    m.tab('Values').click();
    expect(host.querySelector('[data-ibcs-option="positive_color"]')).toBeNull();
    const customRadio = m.q<HTMLInputElement>(
      '[data-ibcs-option="variance_palette"] input[value="custom"]',
    );
    customRadio.checked = true;
    customRadio.dispatchEvent(new Event('change'));
    expect(host.querySelector('[data-ibcs-option="positive_color"]')).not.toBeNull();
    expect(host.querySelector('[data-ibcs-option="negative_color"]')).not.toBeNull();

    // Without clipboard access the LookML is offered in a selectable box.
    m.q<HTMLButtonElement>('button[data-ibcs-action="copy-lookml"]').click();
    expect(m.q<HTMLTextAreaElement>('textarea').value).toContain(
      'comparison_scenario: "PL"',
    );

    // Print mode removes the button and closes the panel.
    m.update({print: true});
    expect(m.trigger().classList.contains('ibcs-cfg-trigger--hidden')).toBe(true);
    expect(m.drawer().classList.contains('is-open')).toBe(false);
  });

  it('asks for confirmation before resetting every option', () => {
    const m = mountPlugin(host, 'sync');
    m.trigger().click();
    const plRadio = m.q<HTMLInputElement>(
      '[data-ibcs-option="comparison_scenario"] input[value="PL"]',
    );
    plRadio.checked = true;
    plRadio.dispatchEvent(new Event('change'));
    expect(m.rendered()['comparison_scenario']).toBe('PL');

    const resetBtn = m.q<HTMLButtonElement>('button[data-ibcs-action="reset"]');

    // The first click only arms the button and disarms again by itself.
    resetBtn.click();
    expect(resetBtn.textContent).toBe('Confirm reset');
    expect(m.rendered()['comparison_scenario']).toBe('PL');
    vi.advanceTimersByTime(3000);
    expect(resetBtn.textContent).toBe('Reset');
    expect(m.rendered()['comparison_scenario']).toBe('PL');

    // Two clicks reset.
    resetBtn.click();
    resetBtn.click();
    expect(resetBtn.textContent).toBe('Reset');
    expect(m.rendered()['comparison_scenario']).toBe('PY');
    expect(m.rendered()['show_ibcs_header']).toBe(true);
  });

  it('reports settings as saved only after Looker has returned them', () => {
    // A host that swallows updateConfig: the drawer must not claim success.
    const silent = mountPlugin(host, 'none');
    expect(silent.status().textContent).toBe('Edits apply instantly');
    silent.trigger().click();
    const plRadio = silent.q<HTMLInputElement>(
      '[data-ibcs-option="comparison_scenario"] input[value="PL"]',
    );
    plRadio.checked = true;
    plRadio.dispatchEvent(new Event('change'));
    // The chart previews the change, but the status only says it was sent.
    expect(silent.rendered()['comparison_scenario']).toBe('PL');
    expect(silent.status().textContent).toBe('Sending to Looker\u2026');
    vi.advanceTimersByTime(4000);
    expect(silent.status().textContent).toBe('Not confirmed by Looker');
    expect(silent.status().classList.contains('is-warn')).toBe(true);
    host.replaceChildren();

    // A host that returns the new settings through updateAsync.
    const echoing = mountPlugin(host, 'sync');
    echoing.trigger().click();
    const plRadio2 = echoing.q<HTMLInputElement>(
      '[data-ibcs-option="comparison_scenario"] input[value="PL"]',
    );
    plRadio2.checked = true;
    plRadio2.dispatchEvent(new Event('change'));
    expect(echoing.status().textContent).toBe('Saved in Looker');
    vi.advanceTimersByTime(5000);
    expect(echoing.status().textContent).toBe('Saved in Looker');
  });

  it('withdraws the warning when Looker returns the settings late', () => {
    const m = mountPlugin(host, 'manual');
    m.trigger().click();
    const plRadio = m.q<HTMLInputElement>(
      '[data-ibcs-option="comparison_scenario"] input[value="PL"]',
    );
    plRadio.checked = true;
    plRadio.dispatchEvent(new Event('change'));
    vi.advanceTimersByTime(4000);
    expect(m.status().textContent).toBe('Not confirmed by Looker');
    // The preview is kept while the answer is outstanding.
    expect(m.rendered()['comparison_scenario']).toBe('PL');

    m.setHostConfig({'comparison_scenario': 'PL'});
    m.update();
    expect(m.status().textContent).toBe('Saved in Looker');
    expect(m.status().classList.contains('is-warn')).toBe(false);
  });

  it('keeps what the user is typing when an older value comes back from Looker', () => {
    const m = mountPlugin(host, 'manual');
    m.trigger().click();
    m.tab('Header').click();
    const titleInput = m.q<HTMLInputElement>(
      '[data-ibcs-option="header_title"] input[type="text"]',
    );
    titleInput.focus();

    titleInput.value = 'Boa';
    titleInput.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(320);
    expect(m.sent).toEqual([{'header_title': 'Boa'}]);

    // The user keeps typing before Looker answers.
    titleInput.value = 'Board';
    titleInput.dispatchEvent(new Event('input'));
    expect(m.rendered()['header_title']).toBe('Board');

    // Looker now returns the older value.
    m.setHostConfig({'header_title': 'Boa'});
    m.update();
    expect(m.rendered()['header_title']).toBe('Board');
    expect(titleInput.value).toBe('Board');
    expect(m.status().textContent).toBe('Sending to Looker\u2026');

    // The newer value is sent and confirmed.
    vi.advanceTimersByTime(320);
    expect(m.sent[1]).toEqual({'header_title': 'Board'});
    m.setHostConfig({'header_title': 'Board'});
    m.update();
    expect(m.rendered()['header_title']).toBe('Board');
    expect(m.status().textContent).toBe('Saved in Looker');
  });

  it('keeps the panel open when the Style button is set to Hidden so the choice can be undone', () => {
    const m = mountPlugin(host, 'sync');
    m.trigger().click();
    const select = m.q<HTMLSelectElement>(
      '[data-ibcs-option="inline_style_button"] select',
    );
    const labels = Array.from(select.options).map((o) => o.textContent ?? '');
    expect(labels.some((l) => l.includes('re-enable in classic Explore'))).toBe(true);

    select.value = 'hidden';
    select.dispatchEvent(new Event('change'));
    expect(m.rendered()['inline_style_button']).toBe('hidden');
    // Still open, with a warning; the button itself is already gone.
    expect(m.drawer().classList.contains('is-open')).toBe(true);
    expect(m.status().textContent).toBe('Button hides when this panel closes');
    expect(m.trigger().classList.contains('ibcs-cfg-trigger--hidden')).toBe(true);

    // The choice can be undone from the open panel.
    const again = m.q<HTMLSelectElement>(
      '[data-ibcs-option="inline_style_button"] select',
    );
    again.value = 'auto';
    again.dispatchEvent(new Event('change'));
    expect(m.trigger().classList.contains('ibcs-cfg-trigger--hidden')).toBe(false);
    expect(m.drawer().classList.contains('is-open')).toBe(true);
  });

  it('reserves a strip above the chart for the Style button only when the title header is off', () => {
    const m = mountPlugin(host, 'none');
    const spacer = m.q<HTMLElement>('[data-ibcs-style-spacer="true"]');
    expect(spacer.style.display).toBe('none');

    m.setHostConfig({'show_ibcs_header': false});
    m.update();
    expect(spacer.style.display).toBe('block');

    // No strip when the button is hover-only, hidden, or when printing.
    m.setHostConfig({'show_ibcs_header': false, 'inline_style_button': 'hover'});
    m.update();
    expect(spacer.style.display).toBe('none');
    m.setHostConfig({'show_ibcs_header': false});
    m.update({print: true});
    expect(spacer.style.display).toBe('none');
  });
});
