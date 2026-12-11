# IBCS Visualizations Suite for Looker (New Explore Edition)

<p align="left">
  <img src="assets/ibcs_icon.png" alt="IBCS Visualizations Suite" width="72" />
</p>

A complete suite of all **7 standard IBCS (International Business Communication Standards)** custom visualizations for Looker (Custom Visualization API v2), enhanced with a **built-in in-canvas Style configuration drawer** designed specifically for Looker's **New Explore Experience (`/explore-next/`)**.

Built with strict TypeScript and pure DOM/SVG primitives with **zero external runtime dependencies**.

> **Why this edition exists:** Looker's **New Explore Experience** (`/explore-next/`) renders custom visualizations, but does not yet show their options in the host `Style` tab. This edition puts a **Style** drawer inside each visualization, so the options can be edited where the chart is. The same options are still registered with Looker, so classic Explore's **Edit** panel keeps working as before.

> **IBCS Compliance Note:** In accordance with IBCS standards, this suite covers all 7 core IBCS visual types and intentionally omits 3D charts, pie charts, donut charts, and dial gauges due to visual inaccuracy and low information density.

Pre-compiled production bundles are included in `viz/`, along with a root `manifest.lkml` and `marketplace.json`, so you can install all seven visualizations directly into Looker with **no build step required**.

---

## Built-In Style Drawer (New Explore Experience)

Every visualization in this suite shares one schema-driven configuration drawer (`packages/ibcs-core/config_drawer.ts`):

- **One click in New Explore:** Click the **`Style`** pill in the top-right corner of the chart to open a slide-over panel; the live chart stays visible beside it. The header legend moves aside for the pill. When the title header is switched off, a slim strip above the chart is reserved for it, so a visible pill does not cover data.
- **The same four tabs as classic Explore:** **`Plot`**, **`Header`**, **`Values`**, and **`Data`** are rendered from the chart's own option schema, including progressive disclosure (header fields disappear when the header is off, color pickers appear for `Custom Colors`, and controls follow the query shape).
- **Live preview, then save through the Looker API:** Edits are applied to the chart at once and sent to Looker with `this.trigger('updateConfig', [patch])` (debounced while typing, never sent from `updateAsync`). The drawer footer reports what happened: **Sending to Looker…**, then **Saved in Looker** once Looker returns the new settings, or **Not confirmed by Looker** if it does not.
- **LookML export and reset:** **Copy LookML** copies the non-default options as dashboard LookML (with a selectable fallback box where the sandboxed iframe blocks the clipboard). **Reset** restores every default and asks for a second click first.
- **PDF and image rendering:** nothing is drawn when Looker renders with `details.print === true`.
- **Dashboards:** The visualization API has no documented flag that says a chart is on a dashboard. With **`In-Chart Style Button: Auto`** the pill is shown on hover only when one of three hints is present: the browser reports a dashboard address as the referrer, dashboard cross-filtering is on, or the tile is under 260 px tall. In every other case it stays visible. For published dashboards, set it to **`Show on Hover Only`** or **`Hidden`** (`inline_style_button: "hidden"` in dashboard LookML). Anyone who can see the pill can open the drawer and change how the tile looks for them.
- **Bringing a hidden button back:** once the button is set to `Hidden` and the panel is closed, it can only be re-enabled from classic Explore's **Edit** panel or by removing `inline_style_button` from the dashboard LookML.

> **Verification status:** The drawer is covered by unit tests and by a local harness that simulates Looker's `updateConfig` round trip. It has not yet been validated against a live Looker instance. If the footer shows **Not confirmed by Looker** on your instance, configure the chart in classic Explore instead; saved settings carry over.

---

## Visualizations Included (All 7 Standard IBCS Types)

| IBCS Visual Type | ID | Default Label | Bundle | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| **Column Charts** | `ibcs_timeseries` | **IBCS Time-Series Variance** | `viz/ibcs_timeseries.js` | Horizontal time-series columns (`AC` solid, `FC`/`rFC` hatched, `PL` hollow, `PY` grey) with synchronized absolute variance (`Δ`) bars, relative variance (`Δ%`) pins + outlier arrowheads, and automatic `AC \| FC` cutoff divider. |
| **Bar Charts** | `ibcs_variance_bar` | **IBCS Structural Variance Bar** | `viz/ibcs_variance_bar.js` | Vertical structural categories with horizontal overlapping scenario bars, aligned `Δ` bars and `Δ%` pins, plus automatic **shared-scale Small Multiples** when a 2nd grouping dimension is selected. |
| **Pin / Lollipop Charts** | `ibcs_pin_chart` | **IBCS Pin / Lollipop Variance** | `viz/ibcs_pin_chart.js` | Dedicated relative (`Δ%`) or absolute (`Δ`) pin/lollipop variance chart with thin stems and green/red pin heads, auto horizontal/vertical orientation, outlier arrowheads, context reference values, and Small Multiples. |
| **Waterfall / Bridge Charts** | `ibcs_waterfall` | **IBCS Waterfall / Bridge** | `viz/ibcs_waterfall.js` | Horizontal or vertical bridge supporting **Variance Bridge** (`Ref → Δ Categories → AC` with Top-N + Other folding) and **P&L / Account Waterfall** (`Gross − Rebates − Discounts = Net`). |
| **Line Charts** | `ibcs_line` | **IBCS Line Chart** | `viz/ibcs_line.js` | Continuous trend chart for 10+ time periods with mandatory IBCS scenario markers on every point (`AC` solid circle, `FC` hollow circle + dashed line, `PY` solid grey circle, `PL` hollow square + dashed line), favorable/unfavorable variance band shading, smart non-overlapping labels, optional axis-break (`≈`), and Small Multiples. |
| **Table-Chart Hybrids (Matrix)** | `ibcs_table` | **IBCS Variance Table** | `viz/ibcs_table.js` | Clean hairline financial table with multi-dimension indented subtotals, configurable Grand Total / Average row, inline SVG comparison bars, inline diverging `Δ` bars, inline `Δ%` pins, and Looker `printSize` PDF expansion. |
| **Tree Charts / Decomposition Trees** | `ibcs_tree` | **IBCS Decomposition Tree** | `viz/ibcs_tree.js` | Mathematical **KPI Formula Trees** (auto-detected DuPont ROA/ROE, P&L deduction trees, or semicolon-separated custom formulas like `ROA = Profit Margin * Asset Turnover`) and interactive multi-level **Dimension Breakdown Trees** with operator badges (`+`, `−`, `×`, `÷`), `%` share of parent, inline IBCS micro-bars, and expand/collapse controls. |

---

## Installing in Looker

### Option 1: Looker Marketplace — Install via Git URL *(Recommended, Instance-Wide)*

1. In Looker, click the **Marketplace** icon (storefront) in the top navigation bar.
2. Select **Manage** → click the **`⋮` (Options)** button → **Install via Git URL**.
3. Enter:
   - **Git Repository URL:** `https://github.com/gavinwlook/IBCS_Looker_Visualizations_New_Explore.git`
   - **Git Commit SHA** (or release tag) from this repository.
4. Click **Install**. Optionally customize the seven visualization labels during setup.
5. All seven IBCS visualizations are immediately available in New Explore and Classic Explore across your Looker instance.

### Option 2: Connect as a Standalone LookML Project *(Public or Private Repo)*

1. In Looker, go to **Develop → Manage LookML Projects → New LookML Project**.
2. Create a **Blank Project** (e.g., `ibcs_looker_visualizations_new_explore`).
3. Configure Git in the Looker IDE to connect to `https://github.com/gavinwlook/IBCS_Looker_Visualizations_New_Explore.git`.
4. Pull from remote, validate LookML, and **Deploy to Production**.
5. Looker registers all seven visualizations from `manifest.lkml` across your entire instance.

### Option 3: Add to an Existing LookML Project *(Self-Contained / Air-Gapped)*

1. Download the seven compiled JS files from `viz/` (`ibcs_timeseries.js`, `ibcs_variance_bar.js`, `ibcs_pin_chart.js`, `ibcs_waterfall.js`, `ibcs_line.js`, `ibcs_table.js`, `ibcs_tree.js`) and upload them into a `viz/` folder in your LookML project.
2. Append the seven `constant:` and `visualization:` blocks from [`manifest.lkml`](manifest.lkml) into your project's `manifest.lkml` (preserving any existing `project_name:`, `application:`, or `constant:` blocks), or replace the `@{VIS_..._LABEL}` placeholders with plain label strings such as `"IBCS Time-Series Variance"`.
3. **Commit Changes & Push → Deploy to Production**. *(Looker requires `manifest.lkml` and local visualization files to be deployed to Production before they appear in the visualization picker.)*

### Option 4: Hosted HTTPS URLs *(Optional — GitHub Pages / GCS / CDN)*

If you enable **GitHub Pages** (or host `viz/ibcs_*.js` on a CDN/GCS bucket serving `application/javascript` over HTTPS), a Looker Admin can register each visualization under **Admin → Platform → Visualizations → Add Visualization** using its hosted HTTPS URL.

> **Note:** Do not use raw `github.com/.../blob/...` URLs directly in Looker's Admin panel, as GitHub serves raw files as `text/plain` rather than `application/javascript`.

---

## Supported LookML Data Shapes

Both common financial modeling shapes work automatically with zero query reshaping:

1. **Pivoted Scenario Dimension *(Recommended)***
   - 1–2 dimensions (or 0 dimensions for KPI Formula Trees) + 1+ measures pivoted by a scenario/version dimension (e.g., `AC`, `rFC`, `FCT`, `PL`, `PY`).
   - Automatically filters Looker row totals (`!pivot.is_total`), prefers rolling forecast (`rFC`) over static forecast (`FCT`), splices null `AC` future periods seamlessly into `FC`, and exposes manual overrides under the **Data** tab.
2. **Measure-per-Scenario (Flat Columns)**
   - 1–2 dimensions + separate scenario measures (e.g., `revenue_ac`, `revenue_fc`, `revenue_pl`, `revenue_py`), with automatic fallback to generic 2-measure comparisons.
3. **KPI Formula Queries (`ibcs_tree`)**
   - 0 dimensions + multiple KPI measures (e.g., `ROA`, `Profit Margin`, `Asset Turnover`, `Net Income`, `Net Revenue`, `Total Assets`) optionally pivoted by scenario. Auto-detects DuPont ROA/ROE and P&L deduction trees, or accepts custom semicolon-separated formulas in the **Plot** tab.

---

## Chart Configuration Options

Each visualization exposes four clean configuration tabs — available both inside the **in-canvas Style drawer** (New Explore) and in Classic Explore's **Edit** panel:

- **Plot:** Chart style & orientation, variance tiers (`Δ`, `Δ%`), comparison baseline (**Prior Year (PY)** vs. **Plan / Budget (PL)**), favorable direction (**Higher is Better** vs. **Lower is Better**), **In-Chart Style Button** visibility (`Auto`, `Always Visible`, `Show on Hover Only`, `Hidden`), sorting, Small Multiples / hierarchy toggles, line shading / axis-break, Waterfall mode, and Tree formula/branch controls.
- **Header:** Toggleable IBCS 3-line header (**Subtitle / Context**, **Chart Title**, **Key Takeaway Message**) with smart auto-generated defaults.
- **Values:** Number scale (`Auto`, `Exact`, `Thousands`, `Millions`, `Billions`), custom unit label override, variance color presets (**Accessible Green / Red**, **IBCS Classic Green / Red**, or **Custom Colors** with color pickers), `% variance` outlier cap, and manual axis maximum for cross-tile scale sync.
- **Data:** Optional manual overrides for auto-detected **Metric to Plot** and **AC / FC / PL / PY** series mappings.

---

## Local Development & Building from Source

The pre-built `viz/ibcs_*.js` bundles are already committed, so end users do not need Node.js. For contributors modifying TypeScript source:

```bash
npm install

# Run unit tests (Vitest + jsdom)
npm test

# Type-check and rebuild all 7 self-contained IIFE bundles into viz/ibcs_*.js
npm run build
```

### Interactive Browser Preview Harness

Open `harness/index.html` through any local static HTTP server (from the repo root) to preview all seven compiled bundles side-by-side and test the in-canvas **Style** drawer with simulated Looker `updateConfig` persistence:

```bash
npx vite --open /harness/index.html
# or
python3 -m http.server 8080
# then open http://localhost:8080/harness/index.html
```

---

## Repository Structure

```text
.
├── manifest.lkml              # Looker project manifest registering all 7 visualizations
├── marketplace.json           # Looker Marketplace "Install via Git URL" metadata
├── viz/                       # Pre-built self-contained Looker API v2 bundles
│   ├── ibcs_timeseries.js
│   ├── ibcs_variance_bar.js
│   ├── ibcs_pin_chart.js
│   ├── ibcs_waterfall.js
│   ├── ibcs_line.js
│   ├── ibcs_table.js
│   └── ibcs_tree.js
├── packages/
│   ├── ibcs-core/             # Shared IBCS tokens, scenario adapter, formatting, options, SVG primitives & in-canvas Style drawer
│   ├── viz-timeseries/        # IBCS Time-Series Variance (Column)
│   ├── viz-variance-bar/      # IBCS Structural Variance Bar & Small Multiples
│   ├── viz-pin/               # IBCS Pin / Lollipop Variance
│   ├── viz-waterfall/         # IBCS Waterfall / Bridge
│   ├── viz-line/              # IBCS Line Chart
│   ├── viz-table/             # IBCS Financial Variance Table (Matrix)
│   └── viz-tree/              # IBCS Decomposition Tree (KPI Formula & Dimension Hierarchy)
├── harness/                   # Local browser preview harness with synthetic fixtures & updateConfig shim
├── assets/ibcs_icon.png       # Marketplace icon
├── scripts/build_vite.mjs     # Multi-entrypoint Vite build script
├── vite.config.ts
├── vitest.config.ts
├── package.json
├── tsconfig.json
└── LICENSE
```

## License

[MIT](LICENSE)
