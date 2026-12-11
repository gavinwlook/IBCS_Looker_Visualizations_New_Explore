/**
 * @fileoverview In-canvas Style configuration drawer for Looker's New Explore
 * Experience (`/explore-next/`).
 *
 * Looker's New Explore renders custom visualizations but currently does not
 * populate the host Style tab for custom visualization options. This shared
 * drawer renders the exact progressive-disclosure option schema produced by
 * `buildDynamicScenarioOptions` (`Plot`, `Header`, `Values`, `Data`), updates
 * the chart live, and persists every change back to Looker via
 * `this.trigger('updateConfig', [patch])`.
 *
 * Pure DOM/SVG (zero `innerHTML`, zero external runtime dependencies).
 */

import type {
  LookerVisConfig,
  LookerVisOption,
  LookerVisOptions,
} from './looker_types';
import {htmlEl, svgEl} from './svg_primitives';
import {IBCS_TYPOGRAPHY} from './tokens';

/** Resolved visibility behavior for the floating in-chart Style button. */
export type ResolvedStyleButtonMode = 'visible' | 'hover' | 'hidden';

/** Valid user-facing config values for `inline_style_button`. */
export type InlineStyleButtonSetting = 'auto' | 'always' | 'hover' | 'hidden';

/**
 * What Looker has done with the settings sent from the drawer:
 * - `local`: no Looker host is connected, edits are a preview only
 * - `idle`: nothing has been sent yet
 * - `sent`: an `updateConfig` event is on its way
 * - `confirmed`: Looker returned the new settings through `updateAsync`
 * - `unconfirmed`: Looker did not return them in time
 */
export type StyleSyncStatus =
  | 'local'
  | 'idle'
  | 'sent'
  | 'confirmed'
  | 'unconfirmed';

/** Snapshot passed into `IbcsStyleDrawer.sync()` on every render. */
export interface StyleDrawerSyncState {
  readonly chartLabel: string;
  readonly options: LookerVisOptions;
  readonly optionsSignature: string;
  readonly config: LookerVisConfig;
  readonly buttonMode: ResolvedStyleButtonMode;
  /** Looker is rendering a PDF or an image: no configuration chrome at all. */
  readonly isPrint: boolean;
}

/** Callbacks invoked when the user edits or resets options inside the drawer. */
export interface StyleDrawerCallbacks {
  readonly onChange: (
    key: string,
    value: string | number | boolean,
    immediate: boolean,
  ) => void;
  readonly onReset: (patch: LookerVisConfig) => void;
}

const STYLE_TAG_ID = 'ibcs-style-drawer-css';
let drawerInstanceCounter = 0;

/**
 * Resolves whether the floating Style button should be visible, hover-only,
 * or completely hidden.
 *
 * Never renders during Looker PDF/PNG printing (`isPrint === true`). In `auto`
 * mode, stays visible in Explore so New Explore users find Style controls
 * immediately, while switching to hover-only on dashboards or compact tiles so
 * executive dashboards remain visually spotless at rest.
 */
export function resolveInlineStyleButtonMode(params: {
  readonly config: LookerVisConfig;
  readonly isPrint: boolean;
  readonly isCrossfilterEnabled: boolean;
  readonly containerHeight: number;
  readonly referrer?: string;
}): ResolvedStyleButtonMode {
  const {
    config,
    isPrint,
    isCrossfilterEnabled,
    containerHeight,
    referrer,
  } = params;
  if (isPrint) {
    return 'hidden';
  }
  const raw = config['inline_style_button'];
  const setting: InlineStyleButtonSetting =
    raw === 'always' || raw === 'hover' || raw === 'hidden' ? raw : 'auto';
  if (setting === 'hidden') {
    return 'hidden';
  }
  if (setting === 'always') {
    return 'visible';
  }
  if (setting === 'hover') {
    return 'hover';
  }

  // Auto mode: detect surface hints cleanly.
  const ref =
    referrer ??
    (typeof document !== 'undefined' ? document.referrer ?? '' : '');
  const refLower = ref.toLowerCase();
  if (
    refLower.includes('/dashboards/') ||
    refLower.includes('/dashboards-next/') ||
    refLower.includes('/embed/dashboards/')
  ) {
    return 'hover';
  }
  if (
    refLower.includes('/explore-next/') ||
    refLower.includes('/explore/')
  ) {
    return 'visible';
  }
  if (isCrossfilterEnabled || (containerHeight > 0 && containerHeight < 260)) {
    return 'hover';
  }
  return 'visible';
}

/**
 * Formats all non-default visualization options as a LookML dashboard snippet.
 * Useful when moving an Explore visualization into a LookML dashboard file.
 */
export function formatConfigAsLookMl(
  config: LookerVisConfig,
  options: LookerVisOptions,
): string {
  const lines: string[] = [];
  for (const [key, opt] of Object.entries(options)) {
    const val = config[key];
    if (val === undefined || val === null) {
      continue;
    }
    if (valuesEqual(val, opt.default)) {
      continue;
    }
    if (typeof val === 'string' && val.length === 0 && (opt.default == null || opt.default === '')) {
      continue;
    }
    if (typeof val === 'boolean') {
      lines.push(`${key}: ${val ? 'true' : 'false'}`);
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      lines.push(`${key}: ${val}`);
    } else if (typeof val === 'string') {
      const escaped = val.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      lines.push(`${key}: "${escaped}"`);
    } else if (Array.isArray(val) && val.length > 0) {
      const escaped = String(val[0]).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      lines.push(`${key}: ["${escaped}"]`);
    }
  }
  if (lines.length === 0) {
    return [
      '# All options are currently using IBCS defaults.',
      'comparison_scenario: "PY"',
      'metric_polarity: "higher_is_good"',
    ].join('\n');
  }
  return lines.join('\n');
}

interface BoundControl {
  readonly option: LookerVisOption;
  readonly updateValue: (val: unknown) => void;
}

/**
 * Persistent floating trigger + slide-over Style panel mounted inside the
 * visualization root container. Preserves open state, active tab, and input
 * focus across chart re-renders.
 */
export class IbcsStyleDrawer {
  private readonly instanceId: string;
  private readonly triggerBtn: HTMLButtonElement;
  private readonly backdrop: HTMLDivElement;
  private readonly drawer: HTMLDivElement;
  private readonly subtitleEl: HTMLDivElement;
  private readonly tabsBar: HTMLDivElement;
  private readonly bodyEl: HTMLDivElement;
  private readonly lookmlPopover: HTMLDivElement;
  private readonly lookmlTextarea: HTMLTextAreaElement;
  private readonly statusEl: HTMLSpanElement;
  private readonly resetBtn: HTMLButtonElement;
  private readonly spacer: HTMLDivElement;
  private readonly keydownHandler: (ev: KeyboardEvent) => void;

  private isOpen = false;
  private activeSection = '';
  private renderedStructureKey = '';
  private lastState: StyleDrawerSyncState | null = null;
  private syncStatus: StyleSyncStatus = 'idle';
  private readonly boundControls = new Map<string, BoundControl>();
  private statusResetTimer: ReturnType<typeof setTimeout> | null = null;
  private resetArmTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly callbacks: StyleDrawerCallbacks,
  ) {
    drawerInstanceCounter += 1;
    this.instanceId = `ibcs-sd-${drawerInstanceCounter}`;
    ensureDrawerStylesInjected();

    // Floating trigger pill (bottom-right, clear of IBCS top-right legend).
    this.triggerBtn = htmlEl('button', {
      attrs: {
        'type': 'button',
        'class': 'ibcs-cfg-trigger',
        'data-ibcs-style-trigger': 'true',
        'aria-label': 'Configure chart style',
        'aria-expanded': 'false',
        'title': 'Chart style & configuration options',
      },
    });
    this.triggerBtn.appendChild(createTuneIconSvg(14));
    this.triggerBtn.appendChild(htmlEl('span', {text: 'Style'}));
    this.triggerBtn.addEventListener('click', (ev: MouseEvent) => {
      ev.stopPropagation();
      ev.preventDefault();
      this.setOpen(!this.isOpen);
    });

    // Translucent backdrop (click outside to close while keeping chart vivid).
    this.backdrop = htmlEl('div', {
      attrs: {
        'class': 'ibcs-cfg-backdrop',
        'aria-hidden': 'true',
      },
    });
    this.backdrop.addEventListener('click', (ev: MouseEvent) => {
      ev.stopPropagation();
      this.setOpen(false);
    });

    // Slide-over Style drawer.
    this.drawer = htmlEl('div', {
      attrs: {
        'class': 'ibcs-cfg-drawer',
        'role': 'dialog',
        'aria-label': 'IBCS Chart Style Configuration',
        'data-ibcs-style-drawer': 'true',
      },
    });
    this.drawer.addEventListener('click', (ev: MouseEvent) => {
      ev.stopPropagation();
    });

    // Header row.
    const header = htmlEl('div', {attrs: {'class': 'ibcs-cfg-header'}});
    const titleWrap = htmlEl('div', {attrs: {'class': 'ibcs-cfg-title-wrap'}});
    const titleRow = htmlEl('div', {attrs: {'class': 'ibcs-cfg-title-row'}});
    titleRow.appendChild(createTuneIconSvg(15));
    titleRow.appendChild(htmlEl('span', {text: 'Style'}));
    this.subtitleEl = htmlEl('div', {attrs: {'class': 'ibcs-cfg-subtitle'}});
    titleWrap.appendChild(titleRow);
    titleWrap.appendChild(this.subtitleEl);

    const closeBtn = htmlEl('button', {
      attrs: {
        'type': 'button',
        'class': 'ibcs-cfg-icon-btn',
        'aria-label': 'Close style panel',
        'title': 'Close (Esc)',
      },
      text: '×',
    });
    closeBtn.addEventListener('click', (ev: MouseEvent) => {
      ev.stopPropagation();
      this.setOpen(false);
    });
    header.appendChild(titleWrap);
    header.appendChild(closeBtn);

    // Section tabs.
    this.tabsBar = htmlEl('div', {
      attrs: {'class': 'ibcs-cfg-tabs', 'role': 'tablist'},
    });

    // Scrollable control grid.
    this.bodyEl = htmlEl('div', {attrs: {'class': 'ibcs-cfg-body'}});

    // Selectable LookML fallback popover (hidden unless toggled / clipboard blocked).
    this.lookmlPopover = htmlEl('div', {
      attrs: {'class': 'ibcs-cfg-lookml-box'},
    });
    const popHead = htmlEl('div', {attrs: {'class': 'ibcs-cfg-lookml-head'}});
    popHead.appendChild(htmlEl('span', {text: 'LookML Dashboard Options'}));
    const popClose = htmlEl('button', {
      attrs: {'type': 'button', 'class': 'ibcs-cfg-link-btn'},
      text: 'Hide',
    });
    popClose.addEventListener('click', () => {
      this.lookmlPopover.classList.remove('is-visible');
    });
    popHead.appendChild(popClose);
    this.lookmlTextarea = htmlEl('textarea', {
      attrs: {
        'class': 'ibcs-cfg-lookml-text',
        'readonly': 'true',
        'rows': '5',
        'spellcheck': 'false',
        'aria-label': 'LookML configuration snippet',
      },
    });
    this.lookmlPopover.appendChild(popHead);
    this.lookmlPopover.appendChild(this.lookmlTextarea);

    // Footer bar.
    const footer = htmlEl('div', {attrs: {'class': 'ibcs-cfg-footer'}});
    this.statusEl = htmlEl('span', {
      attrs: {'class': 'ibcs-cfg-status'},
      text: '',
    });
    const actions = htmlEl('div', {attrs: {'class': 'ibcs-cfg-actions'}});
    const copyBtn = htmlEl('button', {
      attrs: {
        'type': 'button',
        'class': 'ibcs-cfg-btn',
        'data-ibcs-action': 'copy-lookml',
        'title': 'Copy non-default options as LookML YAML',
      },
      text: 'Copy LookML',
    });
    copyBtn.addEventListener('click', () => {
      this.handleCopyLookMl();
    });
    this.resetBtn = htmlEl('button', {
      attrs: {
        'type': 'button',
        'class': 'ibcs-cfg-btn ibcs-cfg-btn--subtle',
        'data-ibcs-action': 'reset',
        'title': 'Reset every option of this chart to its default',
      },
      text: 'Reset',
    });
    this.resetBtn.addEventListener('click', () => {
      this.handleResetClick();
    });
    actions.appendChild(copyBtn);
    actions.appendChild(this.resetBtn);
    footer.appendChild(this.statusEl);
    footer.appendChild(actions);

    this.drawer.appendChild(header);
    this.drawer.appendChild(this.tabsBar);
    this.drawer.appendChild(this.bodyEl);
    this.drawer.appendChild(this.lookmlPopover);
    this.drawer.appendChild(footer);

    // Slim strip reserved above the chart for the Style button when the IBCS
    // title header (which normally makes room for it) is switched off.
    this.spacer = htmlEl('div', {
      attrs: {'class': 'ibcs-cfg-spacer', 'data-ibcs-style-spacer': 'true'},
    });
    this.host.insertBefore(this.spacer, this.host.firstChild);
    this.host.appendChild(this.triggerBtn);
    this.host.appendChild(this.backdrop);
    this.host.appendChild(this.drawer);

    this.keydownHandler = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && this.isOpen) {
        ev.stopPropagation();
        this.setOpen(false);
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('keydown', this.keydownHandler);
    }
  }

  /** Synchronizes drawer visibility, schema tabs, and current option values. */
  sync(state: StyleDrawerSyncState): void {
    this.lastState = state;
    this.subtitleEl.textContent = state.chartLabel;

    // Looker PDF / image rendering never shows any configuration chrome. A
    // user-selected "Hidden" keeps an open panel usable so the choice can
    // still be undone; the button is gone once the panel is closed.
    if (state.isPrint && this.isOpen) {
      this.setOpen(false);
    }
    this.applyTriggerMode();
    this.refreshStatus();

    if (this.isOpen) {
      this.renderDrawerContents();
    }
  }

  /** Opens or closes the slide-over Style panel. */
  setOpen(open: boolean): void {
    const state = this.lastState;
    if (
      open &&
      (state == null || state.isPrint || state.buttonMode === 'hidden')
    ) {
      return;
    }
    this.isOpen = open;
    this.triggerBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    this.backdrop.classList.toggle('is-open', open);
    this.drawer.classList.toggle('is-open', open);
    if (!open) {
      this.lookmlPopover.classList.remove('is-visible');
      this.disarmReset();
    } else {
      this.renderDrawerContents();
    }
    this.refreshStatus();
  }

  /** Returns whether the drawer is currently open. */
  getOpen(): boolean {
    return this.isOpen;
  }

  /** Updates the persistence indicator shown in the drawer footer. */
  setSyncStatus(status: StyleSyncStatus): void {
    this.syncStatus = status;
    this.refreshStatus();
  }

  /** Shows or hides the strip reserved above the chart for the Style button. */
  setTopReserve(reserve: boolean): void {
    this.spacer.style.display = reserve ? 'block' : 'none';
  }

  /** Cleans up global event listeners and timers. */
  destroy(): void {
    if (typeof document !== 'undefined') {
      document.removeEventListener('keydown', this.keydownHandler);
    }
    if (this.statusResetTimer != null) {
      clearTimeout(this.statusResetTimer);
      this.statusResetTimer = null;
    }
    if (this.resetArmTimer != null) {
      clearTimeout(this.resetArmTimer);
      this.resetArmTimer = null;
    }
  }

  private applyTriggerMode(): void {
    const state = this.lastState;
    const mode: ResolvedStyleButtonMode =
      state == null || state.isPrint ? 'hidden' : state.buttonMode;
    this.triggerBtn.classList.toggle(
      'ibcs-cfg-trigger--hidden',
      mode === 'hidden',
    );
    this.triggerBtn.classList.toggle('ibcs-cfg-trigger--hover', mode === 'hover');
    this.host.classList.toggle('ibcs-cfg-has-trigger', mode === 'visible');
    this.host.classList.toggle('ibcs-cfg-hover-trigger', mode === 'hover');
  }

  /**
   * Writes the footer status. The drawer only claims that settings are saved
   * once Looker has returned them; until then it says what it actually knows.
   */
  private refreshStatus(): void {
    if (this.statusResetTimer != null) {
      return; // A transient message (copy / reset) is showing.
    }
    const state = this.lastState;
    let text: string;
    let hint = '';
    let warn = false;
    if (this.syncStatus === 'unconfirmed') {
      text = 'Not confirmed by Looker';
      hint =
        'Looker has not returned these settings. They are previewed here and may not be saved in this view.';
      warn = true;
    } else if (
      this.isOpen &&
      state != null &&
      !state.isPrint &&
      state.buttonMode === 'hidden'
    ) {
      text = 'Button hides when this panel closes';
      hint =
        'To show the Style button again, change "In-Chart Style Button" in classic Explore or in the dashboard LookML.';
      warn = true;
    } else {
      switch (this.syncStatus) {
        case 'local':
          text = 'Preview only';
          hint = 'No Looker host is connected, so changes are not saved.';
          break;
        case 'sent':
          text = 'Sending to Looker…';
          break;
        case 'confirmed':
          text = 'Saved in Looker';
          break;
        case 'idle':
          text = 'Edits apply instantly';
          break;
        default: {
          const exhaustive: never = this.syncStatus;
          text = exhaustive;
        }
      }
    }
    this.statusEl.textContent = text;
    this.statusEl.title = hint;
    this.statusEl.classList.toggle('is-warn', warn);
  }

  private flashStatus(message: string): void {
    if (this.statusResetTimer != null) {
      clearTimeout(this.statusResetTimer);
    }
    this.statusEl.textContent = message;
    this.statusEl.title = '';
    this.statusEl.classList.remove('is-warn');
    this.statusResetTimer = setTimeout(() => {
      this.statusResetTimer = null;
      this.refreshStatus();
    }, 2000);
  }

  private handleChange(
    key: string,
    value: string | number | boolean,
    immediate: boolean,
  ): void {
    this.callbacks.onChange(key, value, immediate);
  }

  /** Reset is destructive, so the first click only arms the button. */
  private handleResetClick(): void {
    if (this.resetArmTimer == null) {
      this.resetBtn.textContent = 'Confirm reset';
      this.resetBtn.classList.add('is-armed');
      this.resetArmTimer = setTimeout(() => {
        this.disarmReset();
      }, 3000);
      return;
    }
    this.disarmReset();
    const state = this.lastState;
    if (state == null) {
      return;
    }
    const patch: LookerVisConfig = {};
    for (const [key, opt] of Object.entries(state.options)) {
      if (opt.default !== undefined) {
        patch[key] = opt.default;
      }
    }
    this.callbacks.onReset(patch);
    this.flashStatus('Reset to defaults');
  }

  private disarmReset(): void {
    if (this.resetArmTimer != null) {
      clearTimeout(this.resetArmTimer);
      this.resetArmTimer = null;
    }
    this.resetBtn.textContent = 'Reset';
    this.resetBtn.classList.remove('is-armed');
  }

  private handleCopyLookMl(): void {
    const state = this.lastState;
    if (state == null) {
      return;
    }
    const snippet = formatConfigAsLookMl(state.config, state.options);
    this.lookmlTextarea.value = snippet;

    const showFallbackBox = () => {
      this.lookmlPopover.classList.add('is-visible');
      this.lookmlTextarea.focus();
      this.lookmlTextarea.select();
      this.flashStatus('Select & copy LookML');
    };

    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard != null &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      navigator.clipboard
        .writeText(snippet)
        .then(() => {
          this.flashStatus('Copied LookML');
        })
        .catch(() => {
          showFallbackBox();
        });
      return;
    }
    showFallbackBox();
  }

  private renderDrawerContents(): void {
    const state = this.lastState;
    if (state == null) {
      return;
    }

    const sections = collectSections(state.options);
    if (sections.length === 0) {
      this.tabsBar.replaceChildren();
      this.bodyEl.replaceChildren(
        htmlEl('div', {
          attrs: {'class': 'ibcs-cfg-empty'},
          text: 'No configurable options for this query.',
        }),
      );
      this.renderedStructureKey = '';
      this.boundControls.clear();
      return;
    }

    if (!sections.includes(this.activeSection)) {
      this.activeSection = sections[0];
    }

    const structureKey = `${state.optionsSignature}::${this.activeSection}`;
    if (structureKey === this.renderedStructureKey) {
      // Structure unchanged: update existing control values in-place so active
      // text/number inputs never lose keyboard focus.
      for (const [key, bound] of this.boundControls.entries()) {
        bound.updateValue(resolveOptionValue(state.config, key, bound.option));
      }
      return;
    }

    this.renderedStructureKey = structureKey;
    this.boundControls.clear();

    // Render section tabs.
    this.tabsBar.replaceChildren();
    for (const sec of sections) {
      const isActive = sec === this.activeSection;
      const tab = htmlEl('button', {
        attrs: {
          'type': 'button',
          'role': 'tab',
          'class': `ibcs-cfg-tab${isActive ? ' is-active' : ''}`,
          'aria-selected': isActive ? 'true' : 'false',
          'data-ibcs-tab': sec,
        },
        text: sec,
      });
      tab.addEventListener('click', () => {
        if (this.activeSection !== sec) {
          this.activeSection = sec;
          this.renderDrawerContents();
        }
      });
      this.tabsBar.appendChild(tab);
    }

    // Render option fields for active section in a 2-column responsive grid.
    this.bodyEl.replaceChildren();
    const grid = htmlEl('div', {attrs: {'class': 'ibcs-cfg-grid'}});

    for (const [key, opt] of Object.entries(state.options)) {
      const sec = opt.section || 'Plot';
      if (sec !== this.activeSection) {
        continue;
      }
      const fieldEl = this.createFieldControl(
        key,
        opt,
        resolveOptionValue(state.config, key, opt),
      );
      grid.appendChild(fieldEl);
    }

    this.bodyEl.appendChild(grid);
  }

  private createFieldControl(
    key: string,
    opt: LookerVisOption,
    initialValue: unknown,
  ): HTMLDivElement {
    const isHalf = opt.display_size === 'half' && opt.type !== 'boolean';
    const field = htmlEl('div', {
      attrs: {
        'class': `ibcs-cfg-field${isHalf ? ' is-half' : ''}`,
        'data-ibcs-option': key,
      },
    });
    const inputId = `${this.instanceId}-${key}`;

    // 1. Boolean -> Material pill toggle switch.
    if (opt.type === 'boolean') {
      const row = htmlEl('label', {
        attrs: {'class': 'ibcs-cfg-toggle-row', 'for': inputId},
      });
      const labelSpan = htmlEl('span', {
        attrs: {'class': 'ibcs-cfg-toggle-label'},
        text: opt.label,
      });
      const switchWrap = htmlEl('span', {attrs: {'class': 'ibcs-cfg-switch'}});
      const checkbox = htmlEl('input', {
        attrs: {
          'type': 'checkbox',
          'id': inputId,
          'class': 'ibcs-cfg-switch-input',
        },
      });
      checkbox.checked = initialValue === true;
      checkbox.addEventListener('change', () => {
        this.handleChange(key, checkbox.checked, true);
      });
      const track = htmlEl('span', {attrs: {'class': 'ibcs-cfg-switch-track'}});
      switchWrap.appendChild(checkbox);
      switchWrap.appendChild(track);
      row.appendChild(labelSpan);
      row.appendChild(switchWrap);
      field.appendChild(row);

      this.boundControls.set(key, {
        option: opt,
        updateValue: (val) => {
          checkbox.checked = val === true;
        },
      });
      return field;
    }

    // Standard label header for non-boolean controls.
    field.appendChild(
      htmlEl('label', {
        attrs: {'class': 'ibcs-cfg-label', 'for': inputId},
        text: opt.label,
      }),
    );

    // 2. Radio button group (native Looker Style tab look).
    if (opt.display === 'radio' && opt.values != null && opt.values.length > 0) {
      const entries = flattenOptionValues(opt.values);
      const groupName = `${this.instanceId}-radio-${key}`;
      const list = htmlEl('div', {
        attrs: {'class': 'ibcs-cfg-radio-list', 'role': 'radiogroup'},
      });
      const radios: HTMLInputElement[] = [];

      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const radioId = `${inputId}-${i}`;
        const item = htmlEl('label', {
          attrs: {'class': 'ibcs-cfg-radio-item', 'for': radioId},
        });
        const radio = htmlEl('input', {
          attrs: {
            'type': 'radio',
            'id': radioId,
            'name': groupName,
            'value': entry.value,
            'class': 'ibcs-cfg-radio-input',
          },
        });
        radio.checked = String(initialValue ?? '') === entry.value;
        radio.addEventListener('change', () => {
          if (radio.checked) {
            this.handleChange(key, entry.value, true);
          }
        });
        radios.push(radio);
        item.appendChild(radio);
        item.appendChild(
          htmlEl('span', {
            attrs: {'class': 'ibcs-cfg-radio-text'},
            text: entry.label,
          }),
        );
        list.appendChild(item);
      }
      field.appendChild(list);

      this.boundControls.set(key, {
        option: opt,
        updateValue: (val) => {
          const str = String(val ?? '');
          for (const r of radios) {
            r.checked = r.value === str;
          }
        },
      });
      return field;
    }

    // 3. Select dropdown.
    if (
      (opt.display === 'select' || (opt.values != null && opt.values.length > 0)) &&
      opt.values != null
    ) {
      const entries = flattenOptionValues(opt.values);
      const select = htmlEl('select', {
        attrs: {'id': inputId, 'class': 'ibcs-cfg-select'},
      });
      for (const entry of entries) {
        const optEl = htmlEl('option', {
          attrs: {'value': entry.value},
          text: entry.label,
        });
        select.appendChild(optEl);
      }
      select.value = String(initialValue ?? '');
      select.addEventListener('change', () => {
        this.handleChange(key, select.value, true);
      });
      field.appendChild(select);

      this.boundControls.set(key, {
        option: opt,
        updateValue: (val) => {
          if (document.activeElement !== select) {
            select.value = String(val ?? '');
          }
        },
      });
      return field;
    }

    // 4. Color picker + hex text input pair.
    if (opt.display === 'color') {
      const colorRow = htmlEl('div', {attrs: {'class': 'ibcs-cfg-color-row'}});
      const normalizedHex = normalizeHexColor(
        initialValue,
        typeof opt.default === 'string' ? opt.default : '#1B8A5A',
      );
      const picker = htmlEl('input', {
        attrs: {
          'type': 'color',
          'id': inputId,
          'class': 'ibcs-cfg-color-swatch',
          'value': normalizedHex,
        },
      });
      const hexInput = htmlEl('input', {
        attrs: {
          'type': 'text',
          'class': 'ibcs-cfg-input ibcs-cfg-color-hex',
          'value': normalizedHex,
          'maxlength': '7',
          'spellcheck': 'false',
          'aria-label': `${opt.label} hex code`,
        },
      });
      picker.addEventListener('input', () => {
        const hex = picker.value.toUpperCase();
        hexInput.value = hex;
        this.handleChange(key, hex, true);
      });
      hexInput.addEventListener('change', () => {
        const cleaned = hexInput.value.trim();
        if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(cleaned)) {
          const full = expandShortHex(cleaned).toUpperCase();
          picker.value = full;
          hexInput.value = full;
          this.handleChange(key, full, true);
        }
      });
      colorRow.appendChild(picker);
      colorRow.appendChild(hexInput);
      field.appendChild(colorRow);

      this.boundControls.set(key, {
        option: opt,
        updateValue: (val) => {
          const hex = normalizeHexColor(
            val,
            typeof opt.default === 'string' ? opt.default : '#1B8A5A',
          );
          if (document.activeElement !== picker) {
            picker.value = hex;
          }
          if (document.activeElement !== hexInput) {
            hexInput.value = hex;
          }
        },
      });
      return field;
    }

    // 5. Numeric input.
    if (opt.type === 'number' || opt.display === 'number' || opt.display === 'range') {
      const attrs: Record<string, string> = {
        'type': 'number',
        'id': inputId,
        'class': 'ibcs-cfg-input',
      };
      if (opt.placeholder != null) {
        attrs['placeholder'] = opt.placeholder;
      }
      if (opt.min != null) {
        attrs['min'] = String(opt.min);
      }
      if (opt.max != null) {
        attrs['max'] = String(opt.max);
      }
      if (opt.step != null) {
        attrs['step'] = String(opt.step);
      }
      const numInput = htmlEl('input', {attrs});
      numInput.value =
        initialValue != null && Number.isFinite(Number(initialValue))
          ? String(initialValue)
          : '';
      const emitNumber = (immediate: boolean) => {
        const trimmed = numInput.value.trim();
        if (trimmed.length === 0) {
          const fallback = typeof opt.default === 'number' ? opt.default : 0;
          this.handleChange(key, fallback, immediate);
          return;
        }
        const parsed = Number(trimmed);
        if (Number.isFinite(parsed)) {
          this.handleChange(key, parsed, immediate);
        }
      };
      numInput.addEventListener('input', () => emitNumber(false));
      numInput.addEventListener('change', () => emitNumber(true));
      field.appendChild(numInput);

      this.boundControls.set(key, {
        option: opt,
        updateValue: (val) => {
          if (document.activeElement !== numInput) {
            numInput.value =
              val != null && Number.isFinite(Number(val)) ? String(val) : '';
          }
        },
      });
      return field;
    }

    // 6. Default: text input.
    const textAttrs: Record<string, string> = {
      'type': 'text',
      'id': inputId,
      'class': 'ibcs-cfg-input',
    };
    if (opt.placeholder != null) {
      textAttrs['placeholder'] = opt.placeholder;
    }
    const textInput = htmlEl('input', {attrs: textAttrs});
    textInput.value = typeof initialValue === 'string' ? initialValue : '';
    textInput.addEventListener('input', () => {
      this.handleChange(key, textInput.value, false);
    });
    textInput.addEventListener('change', () => {
      this.handleChange(key, textInput.value, true);
    });
    field.appendChild(textInput);

    this.boundControls.set(key, {
      option: opt,
      updateValue: (val) => {
        if (document.activeElement !== textInput) {
          textInput.value = typeof val === 'string' ? val : '';
        }
      },
    });
    return field;
  }
}

function collectSections(options: LookerVisOptions): readonly string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const opt of Object.values(options)) {
    const sec = opt.section || 'Plot';
    if (!seen.has(sec)) {
      seen.add(sec);
      ordered.push(sec);
    }
  }
  return ordered;
}

function flattenOptionValues(
  values: readonly Readonly<Record<string, string>>[],
): readonly {readonly label: string; readonly value: string}[] {
  const out: {readonly label: string; readonly value: string}[] = [];
  for (const item of values) {
    for (const [label, value] of Object.entries(item)) {
      out.push({label, value});
    }
  }
  return out;
}

function resolveOptionValue(
  config: LookerVisConfig,
  key: string,
  opt: LookerVisOption,
): unknown {
  const raw = config[key];
  if (raw !== undefined && raw !== null) {
    if (opt.display === 'color' && Array.isArray(raw) && raw.length > 0) {
      return raw[0];
    }
    return raw;
  }
  return opt.default;
}

function normalizeHexColor(val: unknown, fallback: string): string {
  const candidate =
    typeof val === 'string'
      ? val.trim()
      : Array.isArray(val) && typeof val[0] === 'string'
        ? val[0].trim()
        : '';
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(candidate)) {
    return expandShortHex(candidate).toUpperCase();
  }
  return expandShortHex(fallback).toUpperCase();
}

function expandShortHex(hex: string): string {
  if (/^#[0-9a-fA-F]{3}$/.test(hex)) {
    return `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`;
  }
  return hex;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  }
  return false;
}

function createTuneIconSvg(size: number): SVGSVGElement {
  const svg = svgEl('svg', {
    'viewBox': '0 0 24 24',
    'width': size,
    'height': size,
    'fill': 'currentColor',
    'aria-hidden': 'true',
    'style': 'flex:0 0 auto;display:block;',
  });
  svg.appendChild(
    svgEl('path', {
      'd': 'M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z',
    }),
  );
  return svg;
}

function ensureDrawerStylesInjected(): void {
  if (
    typeof document === 'undefined' ||
    document.getElementById(STYLE_TAG_ID) != null
  ) {
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_TAG_ID;
  style.textContent = [
    `.ibcs-cfg-trigger{position:absolute;top:5px;right:8px;z-index:30;display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border:1px solid #DADCE0;border-radius:14px;background:rgba(255,255,255,0.94);color:#3C4043;font-family:${IBCS_TYPOGRAPHY.fontFamily};font-size:11px;font-weight:500;line-height:1.2;cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,0.06);opacity:0.9;transition:opacity 140ms ease,border-color 140ms ease,color 140ms ease,box-shadow 140ms ease;}`,
    `.ibcs-cfg-spacer{display:none;flex:0 0 26px;}`,
    `.ibcs-hdr>:first-child{transition:padding-right 140ms ease;}`,
    `.ibcs-cfg-root.ibcs-cfg-has-trigger .ibcs-hdr>:first-child{padding-right:74px;}`,
    `.ibcs-cfg-root.ibcs-cfg-hover-trigger:hover .ibcs-hdr>:first-child,.ibcs-cfg-root.ibcs-cfg-hover-trigger:focus-within .ibcs-hdr>:first-child{padding-right:74px;}`,
    `.ibcs-cfg-trigger:hover,.ibcs-cfg-trigger[aria-expanded="true"]{opacity:1;border-color:#1A73E8;color:#1A73E8;box-shadow:0 2px 6px rgba(26,115,232,0.16);}`,
    `.ibcs-cfg-trigger--hover{opacity:0;pointer-events:none;}`,
    `.ibcs-cfg-root:hover .ibcs-cfg-trigger--hover,.ibcs-cfg-root:focus-within .ibcs-cfg-trigger--hover,.ibcs-cfg-trigger--hover[aria-expanded="true"]{opacity:0.94;pointer-events:auto;}`,
    `.ibcs-cfg-trigger--hidden{display:none!important;}`,
    `.ibcs-cfg-backdrop{position:absolute;inset:0;z-index:35;background:rgba(32,33,36,0.04);display:none;}`,
    `.ibcs-cfg-backdrop.is-open{display:block;}`,
    `.ibcs-cfg-drawer{position:absolute;top:0;right:0;bottom:0;width:min(320px,calc(100% - 16px));z-index:40;display:none;flex-direction:column;background:#FFFFFF;color:#202124;border-left:1px solid #DADCE0;box-shadow:-6px 0 24px rgba(0,0,0,0.12);font-family:${IBCS_TYPOGRAPHY.fontFamily};font-size:12px;box-sizing:border-box;}`,
    `.ibcs-cfg-drawer.is-open{display:flex;}`,
    `.ibcs-cfg-header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px 8px;border-bottom:1px solid #E8EAED;flex:0 0 auto;}`,
    `.ibcs-cfg-title-wrap{min-width:0;flex:1 1 auto;}`,
    `.ibcs-cfg-title-row{display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600;color:#202124;}`,
    `.ibcs-cfg-subtitle{font-size:10.5px;color:#5F6368;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}`,
    `.ibcs-cfg-icon-btn{width:26px;height:26px;border:none;border-radius:50%;background:transparent;color:#5F6368;font-size:18px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;}`,
    `.ibcs-cfg-icon-btn:hover{background:#F1F3F4;color:#202124;}`,
    `.ibcs-cfg-tabs{display:flex;align-items:stretch;border-bottom:1px solid #E8EAED;padding:0 8px;gap:2px;flex:0 0 auto;background:#FFFFFF;}`,
    `.ibcs-cfg-tab{flex:1 1 0;padding:8px 6px;border:none;border-bottom:2px solid transparent;background:transparent;color:#5F6368;font-family:inherit;font-size:12px;font-weight:500;cursor:pointer;text-align:center;transition:color 120ms ease,border-color 120ms ease;}`,
    `.ibcs-cfg-tab:hover{color:#202124;background:#F8F9FA;}`,
    `.ibcs-cfg-tab.is-active{color:#1A73E8;border-bottom-color:#1A73E8;font-weight:600;}`,
    `.ibcs-cfg-body{flex:1 1 auto;min-height:0;overflow-y:auto;padding:12px;}`,
    `.ibcs-cfg-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:10px;row-gap:12px;}`,
    `.ibcs-cfg-field{grid-column:1/-1;display:flex;flex-direction:column;gap:5px;min-width:0;}`,
    `.ibcs-cfg-field.is-half{grid-column:span 1;}`,
    `.ibcs-cfg-label{font-size:11.5px;font-weight:600;color:#3C4043;line-height:1.25;}`,
    `.ibcs-cfg-input,.ibcs-cfg-select{width:100%;box-sizing:border-box;padding:6px 8px;border:1px solid #BDC1C6;border-radius:6px;background:#FFFFFF;color:#202124;font-family:inherit;font-size:12px;line-height:1.3;outline:none;}`,
    `.ibcs-cfg-input:focus,.ibcs-cfg-select:focus{border-color:#1A73E8;box-shadow:0 0 0 2px rgba(26,115,232,0.16);}`,
    `.ibcs-cfg-toggle-row{display:flex;align-items:center;justify-content:space-between;gap:10px;cursor:pointer;padding:2px 0;}`,
    `.ibcs-cfg-toggle-label{font-size:12px;font-weight:500;color:#202124;line-height:1.3;flex:1 1 auto;}`,
    `.ibcs-cfg-switch{position:relative;display:inline-block;width:34px;height:18px;flex:0 0 auto;}`,
    `.ibcs-cfg-switch-input{opacity:0;width:0;height:0;position:absolute;}`,
    `.ibcs-cfg-switch-track{position:absolute;inset:0;border-radius:999px;background:#BDC1C6;transition:background 140ms ease;}`,
    `.ibcs-cfg-switch-track::after{content:'';position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#FFFFFF;box-shadow:0 1px 2px rgba(0,0,0,0.28);transition:transform 140ms ease;}`,
    `.ibcs-cfg-switch-input:checked+.ibcs-cfg-switch-track{background:#1A73E8;}`,
    `.ibcs-cfg-switch-input:checked+.ibcs-cfg-switch-track::after{transform:translateX(16px);}`,
    `.ibcs-cfg-switch-input:focus-visible+.ibcs-cfg-switch-track{box-shadow:0 0 0 2px rgba(26,115,232,0.3);}`,
    `.ibcs-cfg-radio-list{display:flex;flex-direction:column;gap:5px;}`,
    `.ibcs-cfg-radio-item{display:flex;align-items:center;gap:7px;cursor:pointer;font-size:12px;color:#202124;line-height:1.3;}`,
    `.ibcs-cfg-radio-input{accent-color:#1A73E8;margin:0;cursor:pointer;flex:0 0 auto;}`,
    `.ibcs-cfg-radio-text{min-width:0;}`,
    `.ibcs-cfg-color-row{display:flex;align-items:center;gap:6px;}`,
    `.ibcs-cfg-color-swatch{width:28px;height:28px;padding:1px;border:1px solid #BDC1C6;border-radius:6px;background:#FFFFFF;cursor:pointer;flex:0 0 auto;}`,
    `.ibcs-cfg-color-hex{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;}`,
    `.ibcs-cfg-lookml-box{display:none;flex-direction:column;gap:4px;padding:8px 12px;border-top:1px solid #E8EAED;background:#F8F9FA;flex:0 0 auto;}`,
    `.ibcs-cfg-lookml-box.is-visible{display:flex;}`,
    `.ibcs-cfg-lookml-head{display:flex;align-items:center;justify-content:space-between;font-size:11px;font-weight:600;color:#3C4043;}`,
    `.ibcs-cfg-link-btn{border:none;background:transparent;color:#1A73E8;font-size:11px;font-weight:500;cursor:pointer;padding:0;}`,
    `.ibcs-cfg-lookml-text{width:100%;box-sizing:border-box;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;border:1px solid #DADCE0;border-radius:4px;padding:6px;background:#FFFFFF;color:#202124;resize:none;}`,
    `.ibcs-cfg-footer{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;border-top:1px solid #E8EAED;background:#F8F9FA;flex:0 0 auto;}`,
    `.ibcs-cfg-status{flex:1 1 auto;min-width:0;font-size:10.5px;color:#5F6368;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}`,
    `.ibcs-cfg-actions{display:flex;align-items:center;gap:6px;flex:0 0 auto;}`,
    `.ibcs-cfg-btn{padding:4px 9px;border:1px solid #DADCE0;border-radius:6px;background:#FFFFFF;color:#1A73E8;font-family:inherit;font-size:11px;font-weight:500;cursor:pointer;}`,
    `.ibcs-cfg-btn:hover{background:#E8F0FE;border-color:#AECBFA;}`,
    `.ibcs-cfg-btn--subtle{color:#5F6368;}`,
    `.ibcs-cfg-btn--subtle:hover{background:#F1F3F4;border-color:#BDC1C6;color:#202124;}`,
    `.ibcs-cfg-status.is-warn{color:#B3261E;font-weight:600;white-space:normal;line-height:1.25;}`,
    `.ibcs-cfg-btn.is-armed,.ibcs-cfg-btn.is-armed:hover{background:#FCE8E6;border-color:#F28B82;color:#B3261E;}`,
    `.ibcs-cfg-empty{color:#5F6368;font-size:12px;padding:12px 4px;}`,
  ].join('\n');
  document.head.appendChild(style);
}
