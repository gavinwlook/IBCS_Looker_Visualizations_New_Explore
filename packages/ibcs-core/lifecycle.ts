/**
 * @fileoverview Shared Looker Custom Visualization API v2 lifecycle wrapper
 * with integrated New Explore in-canvas Style configuration drawer.
 *
 * Handles container setup, persistent Style drawer chrome, optimistic live
 * previews + `updateConfig` persistence, `ResizeObserver`, Google Sans font
 * resolution on Looker origins, error clearing/reporting, dynamic
 * `registerOptions`, native cross-filter & drill-menu click dispatch, PDF
 * `printSize`, and `done()`.
 */

import {
  IbcsStyleDrawer,
  resolveInlineStyleButtonMode,
} from './config_drawer';
import {
  extractQueryFields,
  normalizeIbcsData,
  type IbcsDataPoint,
  type IbcsDataset,
} from './data_adapter';
import type {
  LookerQueryResponse,
  LookerRow,
  LookerVisConfig,
  LookerVisDetails,
  LookerVisOptions,
  LookerVisualizationPlugin,
} from './looker_types';
import {
  buildDynamicScenarioOptions,
  getConfigBoolean,
  type DynamicOptionsFilter,
} from './options_builder';
import {createEmptyStateElement, htmlEl} from './svg_primitives';

/** Context passed into each visualization's `render` callback. */
export interface IbcsRenderContext {
  readonly container: HTMLElement;
  readonly width: number;
  readonly height: number;
  readonly data: readonly LookerRow[];
  readonly queryResponse: LookerQueryResponse;
  readonly dataset: IbcsDataset;
  readonly config: LookerVisConfig;
  readonly details: LookerVisDetails | undefined;
  readonly isPrint: boolean;
  readonly isCrossfilterEnabled: boolean;
  readonly reportPrintHeight: (heightPx: number) => void;
}

/** Configuration for constructing a Looker IBCS visualization plugin. */
export interface CreateIbcsPluginSpec {
  readonly id: string;
  readonly label: string;
  readonly baseOptions: LookerVisOptions;
  readonly filterOptions?: DynamicOptionsFilter;
  readonly minDimensions?: number;
  readonly minMeasures?: number;
  readonly render: (ctx: IbcsRenderContext) => void;
}

interface InternalPluginState {
  wrap?: HTMLDivElement;
  chartHost?: HTMLDivElement;
  drawer?: IbcsStyleDrawer;
  resizeObserver?: ResizeObserver;
  registeredSignature?: string;
  lastHostConfig?: LookerVisConfig;
  localOverrides: LookerVisConfig;
  pendingTriggerPatch: LookerVisConfig;
  pendingTriggerTimer?: ReturnType<typeof setTimeout>;
  /** Values sent with `updateConfig` that Looker has not returned yet. */
  awaitingEcho: Map<string, unknown>;
  /** Values Looker did not return in time; a late answer is still accepted. */
  lateEcho: Map<string, unknown>;
  echoTimer?: ReturnType<typeof setTimeout>;
  lastRenderArgs?: {
    readonly data: readonly LookerRow[];
    readonly queryResponse: LookerQueryResponse;
    readonly hostConfig: LookerVisConfig;
    readonly details: LookerVisDetails | undefined;
  };
}

/**
 * Handles clicks on an IBCS datum: toggles Looker dashboard cross-filtering
 * when enabled, otherwise opens Looker's native drill menu if links exist.
 */
export function handleIbcsPointClick(
  event: Event,
  point: IbcsDataPoint,
  isCrossfilterEnabled: boolean,
): void {
  const utils =
    typeof window !== 'undefined' ? window.LookerCharts?.Utils : undefined;
  if (utils == null) {
    return;
  }
  if (isCrossfilterEnabled && typeof utils.toggleCrossfilter === 'function') {
    event.preventDefault();
    utils.toggleCrossfilter({
      row: point.row,
      pivot: point.primaryPivot,
      event,
    });
    return;
  }
  if (point.links.length > 0 && typeof utils.openDrillMenu === 'function') {
    event.preventDefault();
    utils.openDrillMenu({
      links: [...point.links],
      event,
    });
  }
}

/**
 * Returns whether an IBCS datum should appear dimmed because another item is
 * actively cross-filtered on the Looker dashboard.
 */
export function isPointCrossfilterDimmed(
  point: IbcsDataPoint,
  isCrossfilterEnabled: boolean,
): boolean {
  if (!isCrossfilterEnabled) {
    return false;
  }
  const utils =
    typeof window !== 'undefined' ? window.LookerCharts?.Utils : undefined;
  if (utils == null || typeof utils.getCrossfilterSelection !== 'function') {
    return false;
  }
  // Looker CrossfilterSelection enum: 0 = NONE, 1 = SELECTED, 2 = UNSELECTED.
  return utils.getCrossfilterSelection(point.row, point.primaryPivot) === 2;
}

/** How long to wait for Looker to return settings sent with `updateConfig`. */
const ECHO_TIMEOUT_MS = 4000;

/**
 * Compares two config values the way Looker round-trips them: a number may
 * come back as a string and a color as a one-item array.
 */
function configValuesMatch(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (a == null || b == null) {
    return false;
  }
  return String(a) === String(b);
}

/** Creates a complete Looker API v2 visualization plugin with shared guardrails. */
export function createIbcsPlugin(
  spec: CreateIbcsPluginSpec,
): LookerVisualizationPlugin {
  const state = new WeakMap<LookerVisualizationPlugin, InternalPluginState>();
  const minDimensions = spec.minDimensions ?? 1;
  const minMeasures = spec.minMeasures ?? 1;

  const getState = (
    plugin: LookerVisualizationPlugin,
  ): InternalPluginState => {
    let entry = state.get(plugin);
    if (entry == null) {
      entry = {
        localOverrides: {},
        pendingTriggerPatch: {},
        awaitingEcho: new Map<string, unknown>(),
        lateEcho: new Map<string, unknown>(),
      };
      state.set(plugin, entry);
    }
    return entry;
  };

  /** Sets the final status once nothing is in flight any more. */
  const settleSyncStatus = (st: InternalPluginState): void => {
    if (
      st.awaitingEcho.size > 0 ||
      Object.keys(st.pendingTriggerPatch).length > 0
    ) {
      return;
    }
    if (st.echoTimer != null) {
      clearTimeout(st.echoTimer);
      st.echoTimer = undefined;
    }
    st.drawer?.setSyncStatus(st.lateEcho.size > 0 ? 'unconfirmed' : 'confirmed');
  };

  const flushUpdateConfig = (
    plugin: LookerVisualizationPlugin,
    st: InternalPluginState,
  ): void => {
    if (st.pendingTriggerTimer != null) {
      clearTimeout(st.pendingTriggerTimer);
      st.pendingTriggerTimer = undefined;
    }
    const keys = Object.keys(st.pendingTriggerPatch);
    if (keys.length === 0) {
      return;
    }
    const patch: LookerVisConfig = {...st.pendingTriggerPatch};
    st.pendingTriggerPatch = {};
    if (typeof plugin.trigger !== 'function') {
      st.drawer?.setSyncStatus('local');
      return;
    }
    // Looker calls `updateAsync` again with the merged config once it has
    // accepted an update. Remember what was sent, so the drawer reports
    // "saved" only after Looker has actually returned the new values.
    for (const [key, value] of Object.entries(patch)) {
      // A newer value replaces whatever was still outstanding for this key.
      st.awaitingEcho.delete(key);
      st.lateEcho.delete(key);
      if (!configValuesMatch(st.lastHostConfig?.[key], value)) {
        st.awaitingEcho.set(key, value);
      }
    }
    if (st.echoTimer != null) {
      clearTimeout(st.echoTimer);
      st.echoTimer = undefined;
    }
    if (st.awaitingEcho.size === 0) {
      settleSyncStatus(st);
    } else {
      st.drawer?.setSyncStatus('sent');
      st.echoTimer = setTimeout(() => {
        st.echoTimer = undefined;
        if (st.awaitingEcho.size > 0) {
          // Stop shielding these values from the host, but keep watching for
          // a late answer so the warning can be withdrawn.
          for (const [key, value] of st.awaitingEcho.entries()) {
            st.lateEcho.set(key, value);
          }
          st.awaitingEcho.clear();
          st.drawer?.setSyncStatus('unconfirmed');
        }
      }, ECHO_TIMEOUT_MS);
    }
    plugin.trigger('updateConfig', [patch]);
  };

  const queueUpdateConfig = (
    plugin: LookerVisualizationPlugin,
    st: InternalPluginState,
    patch: LookerVisConfig,
    immediate: boolean,
  ): void => {
    Object.assign(st.pendingTriggerPatch, patch);
    if (immediate) {
      flushUpdateConfig(plugin, st);
      return;
    }
    st.drawer?.setSyncStatus(
      typeof plugin.trigger === 'function' ? 'sent' : 'local',
    );
    if (st.pendingTriggerTimer != null) {
      clearTimeout(st.pendingTriggerTimer);
    }
    st.pendingTriggerTimer = setTimeout(() => {
      flushUpdateConfig(plugin, st);
    }, 320);
  };

  const reconcileLocalOverrides = (
    st: InternalPluginState,
    hostConfig: LookerVisConfig,
  ): void => {
    const prevHost = st.lastHostConfig;

    // 1. Which of the values sent to Looker have come back?
    let confirmedAny = false;
    for (const outstanding of [st.awaitingEcho, st.lateEcho]) {
      for (const [key, sentVal] of Array.from(outstanding.entries())) {
        if (configValuesMatch(hostConfig[key], sentVal)) {
          outstanding.delete(key);
          confirmedAny = true;
        }
      }
    }

    // 2. Drop local previews that Looker now carries itself.
    for (const [key, overrideVal] of Object.entries(st.localOverrides)) {
      if (key in st.pendingTriggerPatch || st.awaitingEcho.has(key)) {
        // A newer local value is still on its way to Looker: a late echo of
        // an older value must not overwrite what the user is typing.
        continue;
      }
      const incoming = hostConfig[key];
      if (configValuesMatch(incoming, overrideVal)) {
        delete st.localOverrides[key];
      } else if (
        prevHost != null &&
        !configValuesMatch(incoming, prevHost[key])
      ) {
        // Host value changed independently (e.g. classic Explore Edit pane).
        delete st.localOverrides[key];
      }
    }
    st.lastHostConfig = {...hostConfig};

    if (confirmedAny) {
      settleSyncStatus(st);
    }
  };

  const computeEffectiveConfig = (
    hostConfig: LookerVisConfig,
    st: InternalPluginState,
  ): LookerVisConfig => ({
    ...hostConfig,
    ...st.localOverrides,
  });

  const renderAndSync = (
    plugin: LookerVisualizationPlugin,
    st: InternalPluginState,
    data: readonly LookerRow[],
    queryResponse: LookerQueryResponse,
    effectiveConfig: LookerVisConfig,
    details: LookerVisDetails | undefined,
  ): void => {
    const chartHost = st.chartHost;
    if (chartHost == null) {
      return;
    }
    const {dimensions, measures} = extractQueryFields(queryResponse);
    const dataset = normalizeIbcsData(data, queryResponse, effectiveConfig);

    // Register dynamic options & progressive disclosure whenever schema changes.
    const dynamic = buildDynamicScenarioOptions(
      spec.baseOptions,
      {
        config: effectiveConfig,
        dataset,
        dimensions,
        measures,
      },
      spec.filterOptions,
    );
    if (st.registeredSignature !== dynamic.signature) {
      st.registeredSignature = dynamic.signature;
      plugin.options = dynamic.options;
      if (typeof plugin.trigger === 'function') {
        plugin.trigger('registerOptions', dynamic.options);
      }
    }

    const isPrint = details?.print === true;
    const isCrossfilterEnabled = details?.crossfilterEnabled === true;

    // Decide where the Style button goes before measuring the chart area:
    // with the title header off, a slim strip above the chart is reserved.
    const buttonMode = resolveInlineStyleButtonMode({
      config: effectiveConfig,
      isPrint,
      isCrossfilterEnabled,
      containerHeight: st.wrap?.clientHeight ?? 0,
    });
    st.drawer?.setTopReserve(
      buttonMode === 'visible' &&
        !getConfigBoolean(effectiveConfig, 'show_ibcs_header', true),
    );

    const width = chartHost.clientWidth || st.wrap?.clientWidth || 640;
    const height = chartHost.clientHeight || st.wrap?.clientHeight || 400;

    chartHost.replaceChildren();
    spec.render({
      container: chartHost,
      width,
      height,
      data,
      queryResponse,
      dataset,
      config: effectiveConfig,
      details,
      isPrint,
      isCrossfilterEnabled,
      reportPrintHeight: (heightPx: number) => {
        if (typeof plugin.trigger === 'function' && heightPx > 0) {
          plugin.trigger('printSize', {heightExpanded: Math.ceil(heightPx)});
        }
      },
    });

    st.drawer?.sync({
      chartLabel: spec.label,
      options: dynamic.options,
      optionsSignature: dynamic.signature,
      config: effectiveConfig,
      buttonMode,
      isPrint,
    });
  };

  const applyUserConfigPatch = (
    plugin: LookerVisualizationPlugin,
    st: InternalPluginState,
    patch: LookerVisConfig,
    immediate: boolean,
  ): void => {
    Object.assign(st.localOverrides, patch);
    const args = st.lastRenderArgs;
    if (args != null) {
      const effectiveConfig = computeEffectiveConfig(args.hostConfig, st);
      renderAndSync(
        plugin,
        st,
        args.data,
        args.queryResponse,
        effectiveConfig,
        args.details,
      );
    }
    queueUpdateConfig(plugin, st, patch, immediate);
  };

  const plugin: LookerVisualizationPlugin = {
    id: spec.id,
    label: spec.label,
    options: {...spec.baseOptions},

    create(element: HTMLElement): void {
      const st = getState(this);
      st.resizeObserver?.disconnect();
      st.drawer?.destroy();
      if (st.pendingTriggerTimer != null) {
        clearTimeout(st.pendingTriggerTimer);
        st.pendingTriggerTimer = undefined;
      }
      if (st.echoTimer != null) {
        clearTimeout(st.echoTimer);
        st.echoTimer = undefined;
      }
      st.awaitingEcho.clear();
      st.lateEcho.clear();
      injectLookerFonts();

      const wrap = htmlEl('div', {
        attrs: {'class': 'ibcs-cfg-root'},
        style: [
          'position:relative',
          'width:100%',
          'height:100%',
          'box-sizing:border-box',
          'overflow:hidden',
          'display:flex',
          'flex-direction:column',
          'background:#FFFFFF',
        ].join(';'),
      });
      const chartHost = htmlEl('div', {
        style: [
          'position:relative',
          'flex:1 1 auto',
          'min-height:0',
          'width:100%',
          'height:100%',
          'box-sizing:border-box',
          'padding:4px 6px',
          'overflow:hidden',
          'display:flex',
          'flex-direction:column',
          'background:#FFFFFF',
        ].join(';'),
      });
      wrap.appendChild(chartHost);

      const drawer = new IbcsStyleDrawer(wrap, {
        onChange: (key, value, immediate) => {
          applyUserConfigPatch(this, st, {[key]: value}, immediate);
        },
        onReset: (patch) => {
          const fullReset: LookerVisConfig = {};
          for (const [k, opt] of Object.entries(spec.baseOptions)) {
            if (opt.default !== undefined) {
              fullReset[k] = opt.default;
            }
          }
          Object.assign(fullReset, patch);
          applyUserConfigPatch(this, st, fullReset, true);
        },
      });

      element.replaceChildren(wrap);
      st.wrap = wrap;
      st.chartHost = chartHost;
      st.drawer = drawer;
      drawer.setSyncStatus(typeof this.trigger === 'function' ? 'idle' : 'local');

      if (typeof ResizeObserver !== 'undefined') {
        let lastW = 0;
        let lastH = 0;
        const ro = new ResizeObserver((entries) => {
          const rect = entries[0]?.contentRect;
          if (rect == null || rect.width <= 0 || rect.height <= 0) {
            return;
          }
          const w = Math.round(rect.width);
          const h = Math.round(rect.height);
          if (w === lastW && h === lastH) {
            return;
          }
          lastW = w;
          lastH = h;
          const args = st.lastRenderArgs;
          if (args != null && st.chartHost != null) {
            const effectiveConfig = computeEffectiveConfig(args.hostConfig, st);
            renderAndSync(
              this,
              st,
              args.data,
              args.queryResponse,
              effectiveConfig,
              args.details,
            );
          }
        });
        ro.observe(chartHost);
        st.resizeObserver = ro;
      }
    },

    updateAsync(
      data: LookerRow[],
      element: HTMLElement,
      config: LookerVisConfig,
      queryResponse: LookerQueryResponse,
      details: LookerVisDetails | undefined,
      done: () => void,
    ): void {
      if (typeof this.clearErrors === 'function') {
        this.clearErrors();
      }
      const st = getState(this);
      if (st.wrap == null || !element.contains(st.wrap)) {
        this.create(element, config);
      }
      const chartHost = st.chartHost;
      if (chartHost == null) {
        done();
        return;
      }

      if (data == null || data.length === 0) {
        st.lastRenderArgs = undefined;
        chartHost.replaceChildren(createEmptyStateElement('No results'));
        st.drawer?.setTopReserve(false);
        st.drawer?.sync({
          chartLabel: spec.label,
          options: {},
          optionsSignature: '',
          config,
          buttonMode: 'hidden',
          isPrint: details?.print === true,
        });
        done();
        return;
      }

      const {dimensions, measures} = extractQueryFields(queryResponse);
      if (dimensions.length < minDimensions || measures.length < minMeasures) {
        st.lastRenderArgs = undefined;
        const reqText =
          minDimensions > 0
            ? `${minDimensions} dimension(s) and ${minMeasures} numeric measure(s)`
            : `${minMeasures} numeric measure(s)`;
        const shortReq =
          minDimensions > 0
            ? `${minDimensions} dimension and ${minMeasures} measure`
            : `${minMeasures} measure`;
        if (typeof this.addError === 'function') {
          this.addError({
            group: 'query_shape',
            title: 'Incompatible Query Shape',
            message: `This IBCS visualization requires at least ${reqText}.`,
          });
        }
        chartHost.replaceChildren(
          createEmptyStateElement(`Select at least ${shortReq}.`),
        );
        st.drawer?.setTopReserve(false);
        st.drawer?.sync({
          chartLabel: spec.label,
          options: {},
          optionsSignature: '',
          config,
          buttonMode: 'hidden',
          isPrint: details?.print === true,
        });
        done();
        return;
      }

      reconcileLocalOverrides(st, config);
      const effectiveConfig = computeEffectiveConfig(config, st);
      st.lastRenderArgs = {data, queryResponse, hostConfig: config, details};

      try {
        renderAndSync(this, st, data, queryResponse, effectiveConfig, details);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (typeof this.addError === 'function') {
          this.addError({
            group: 'render_error',
            title: 'Visualization Render Error',
            message,
          });
        }
        chartHost.replaceChildren(
          createEmptyStateElement('Unable to render chart'),
        );
        done();
        return;
      }

      // Signal PDF/image renderer reliably (even if RAF is throttled off-screen).
      if (details?.print === true) {
        done();
      } else {
        let settled = false;
        const finish = () => {
          if (!settled) {
            settled = true;
            done();
          }
        };
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(finish);
          setTimeout(finish, 100);
        } else {
          finish();
        }
      }
    },
  };

  return plugin;
}

/** Registers a plugin with Looker's global registry when running inside Looker. */
export function registerLookerPlugin(plugin: LookerVisualizationPlugin): void {
  if (
    typeof window !== 'undefined' &&
    window.looker?.plugins?.visualizations?.add != null
  ) {
    window.looker.plugins.visualizations.add(plugin);
  }
}

function injectLookerFonts(): void {
  if (
    typeof document === 'undefined' ||
    document.getElementById('ibcs-looker-native-fonts') != null
  ) {
    return;
  }
  let origin = '';
  try {
    origin = document.referrer
      ? new URL(document.referrer).origin
      : window.location.origin;
  } catch {
    return;
  }
  if (!/^https?:\/\//.test(origin)) {
    return;
  }
  const host = new URL(origin).hostname;
  if (['localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0'].includes(host)) {
    return;
  }

  const styleEl = document.createElement('style');
  styleEl.id = 'ibcs-looker-native-fonts';
  styleEl.textContent = [
    `@font-face{font-family:'Google Sans';font-weight:400;font-style:normal;src:local('Google Sans'),url('${origin}/fonts/vendor/google-sans/GoogleSans-Regular-cb71e97c92.woff') format('woff');}`,
    `@font-face{font-family:'Google Sans';font-weight:500;font-style:normal;src:local('Google Sans Medium'),url('${origin}/fonts/vendor/google-sans/GoogleSans-Medium-36c5aa25bb.woff') format('woff');}`,
  ].join('');
  document.head.appendChild(styleEl);
}
