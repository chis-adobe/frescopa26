# Living Wage Explorer (`living-wage`)

Shows Fréscopa's living-wage benchmark, sourcing figures and farmer benefits for
one coffee origin at a time. The same block runs on site pages, inside the
LLM-app widget (`scripts/aem-embed.js`) and in a standalone iframe
(`embed.html`).

## Authoring

List the origins to show, one per row, as a link (or path) to each origin
entry. The block shows only those origins, in the order listed. All figures
come from the entries themselves.

| Living Wage |
| ----------- |
| [/living-wage-origins/colombia-huila](/living-wage-origins/colombia-huila) |
| [/living-wage-origins/ethiopia-sidama](/living-wage-origins/ethiopia-sidama) |

Accepted references: a site path or URL (`/living-wage-origins/<id>`,
`https://main--frescopa--chis-adobe.aem.page/living-wage-origins/<id>`), a
Document Authoring link (`https://da.live/form#/chis-adobe/frescopa/living-wage-origins/<id>`
or an `edit#` link), or the bare id (`colombia-huila`). Unpublished or missing
entries are skipped. When the block lists origins, the unknown-location message
names only those origins.

An **empty** block shows every published origin from the index, ordered by
`displayOrder`.

## Data (author-editable, one place only)

The origin figures live in Document Authoring (`chis-adobe/frescopa`) as
structured content, edited in the form editor: one `/living-wage-origins/<id>`
document per origin (schema `/.da/forms/schemas/living-wage-origin`), holding
the country, region, display order, living wage, sourcing and benefits.

The wording shared by every origin is fixed in code, in `META` in
`living-wage-data.js`: the benchmark standard, the ILO alignment, the currency,
the last-updated date and the data status. The unknown-location message is
always built from the origins the block shows.

- The file name is the origin `id` (e.g. `colombia-huila`).
- `displayOrder`: used only by empty blocks (lowest first, then country);
  blocks that list origins use the listed order.
- `premiumPct`: leave empty to calculate it from the price paid and the market reference.
- Tick **Verified figure** once a real GLWC benchmark is entered; this removes
  the "Approximate — pending verified figure" tag.
- To add an origin, create a document in `/living-wage-origins/` with the
  `living-wage-origin` schema, then preview and publish it.

How it's read:

1. A block that lists origins reads just those entries. An empty block reads
   the `living-wage-origins` index (`helix-query.yaml`), which lists the published
   entries at `https://main--frescopa--chis-adobe.aem.<page|live>/living-wage-origins-index.json`.
   The index is built from **published** pages only.
2. Each entry is fetched in parallel from
   `https://da-sc.adobeaem.workers.dev/<preview|live>/chis-adobe/frescopa/living-wage-origins/<id>`.

The data site is pinned in `living-wage-data.js` (`DATA_SITE`). The host serving
the code only picks the tier: `*.aem.page` and localhost read preview, anything
else reads live. This matters in the repoless setup, where the code repo
(`frescopa26`) serves the same code as the content site (`frescopa`).

## Files

| File | Purpose |
| --- | --- |
| `living-wage.js` | Block: UI, `decorate(block, bridge)`, LLM-app bridge wiring |
| `living-wage.css` | Styles, sized with container queries (560px / 860px) |
| `living-wage-data.js` | DOM-free data layer (browser and Node 18+) |
| `embed.html` | Standalone page for iframes |
| `../../data/get_frescopa_living_wage.tool.json` | Tool contract (OpenAI-style function) |

## Data layer API (`living-wage-data.js`)

```js
import { loadDataset, toToolResult, getLivingWage } from './living-wage-data.js';

const dataset = await loadDataset();            // { meta, locations, fallback }
toToolResult(dataset, 'dak lak');               // found / not-found result
await getLivingWage('Sidama', { env: 'live' }); // both in one call
```

Options: `{ org, site, env: 'preview' | 'live', paths, dataUrl, fetch }`.
`paths` lists the origin entries to include (any reference form above, see
`toEntryPath`); without it every origin in the index is included. `dataUrl`
reads one JSON file in the canonical shape `{ meta, locations, fallback }`
instead of the entries.

Matching is case- and accent-insensitive and partial, against country, region
and id: "dak lak", "sid" and "cerrado" all match.

## LLM app (widget)

- Widget page: `/widgets/living-wage` (only a `Living Wage` block listing the
  origins, `noindex`).
  Never link to it from site pages: links containing `/widgets/` become the
  code-based `widget` block.
- `decorate(block, bridge)` reads the requested origin from
  `bridge.toolInput`, `window.openai.toolInput` / `openai:set_globals`
  (`toolInput`, `toolOutput`) and `bridge.toolResult` / `bridge.onToolResult`.
  Parameter names are compared lower-cased with letters only: `location`,
  `coffee_origin` / `coffeeOrigin` / "Coffee Origin", `origin`, `country`,
  `region`, `query`. A tool input with a single text argument also counts;
  results also accept `{ location: { id } }`. Unrelated result fields
  (e.g. `status`) never select an origin, and it only reacts when the value changes.
- Preview mode (`bridge.hostContext.preview`) opens on the first origin:
  `https://main--frescopa26--chis-adobe.aem.page/tools/widget-preview.html?block=living-wage`.
- On a user pick it sends a short summary with `bridge.updateModelContext`, and
  it reports its size with `bridge.reportSize` (ResizeObserver).

## Without a bridge

- `?location=` pre-selects an origin for the first block on the page.
- Each selection dispatches a bubbling `living-wage:selected` CustomEvent
  (`detail` = the tool result).
- `window.FrescopaLivingWage = { render(el, options), getData(options), getLocations(options) }`.
- `embed.html?location=…` posts `{ type: 'living-wage:selected', detail }` and
  `{ type: 'living-wage:resize', height }` to its parent.

## Embedding on another website

```html
<script type="module" src="https://main--frescopa--chis-adobe.aem.live/scripts/aem-embed.js"></script>
<aem-embed url="https://main--frescopa--chis-adobe.aem.live/widgets/living-wage"></aem-embed>
```

This needs the CORS headers config (`access-control-allow-origin: *`) on both
`chis-adobe/frescopa` and `chis-adobe/frescopa26`, followed by a full code sync.
`styles/*.css` declare tokens on `:root, :host` so they apply inside the embed's
shadow DOM, and `scripts/scripts.js` skips `loadPage()` when `aem-embed` sets
`window.hlx.suppressLoadPage`.
