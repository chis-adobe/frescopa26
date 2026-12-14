# Living Wage Explorer (`living-wage`)

A visitor enters a coffee origin. The block shows (1) the regional living-wage
benchmark, (2) how much green coffee Fréscopa buys there and the price paid against
the market reference, and (3) the benefits farmers receive there. The same code
runs as an on-page EDS block, an iframe widget, a JS widget, and an LLM tool.

| File | Purpose |
| --- | --- |
| `blocks/living-wage/living-wage.js` | Block `decorate(block, bridge)`, plus the `window.FrescopaLivingWage` API |
| `blocks/living-wage/living-wage.css` | Styles (brand tokens from `styles/brand.css`) |
| `blocks/living-wage/living-wage-data.js` | DOM-free data layer: load structured content, match, tool result. Runs in the browser or in Node 18+ |
| `blocks/living-wage/embed.html` | Standalone iframe page |
| `helix-query.yaml` → `living-wage-origins` | Index that lists the origin entries (`/living-wage-origins-index.json`) |
| `data/get_frescopa_living_wage.tool.json` | OpenAI-style function definition for LLM apps |

No figures are in the code. Authors edit the data as **structured content** in
Document Authoring. The "Approximate — pending verified figure" tag shows for every
origin whose **Verified figure** box is unticked.

## Data: structured content in Document Authoring

Everything lives in the `/living-wage-origins/` folder of `chis-adobe/frescopa`.
The org config maps that folder to the form editor (`editor.path`).

| Entry | Schema | Holds |
| --- | --- | --- |
| `/living-wage-origins/<origin-id>`, e.g. `colombia-huila` | `living-wage-origin` | Country, region, display order, living-wage benchmark (monthly USD, verified, source), what Fréscopa buys (volume, price paid, market reference, premium, farmers, % traced) and the farmer benefits list |
| `/living-wage-origins/settings` | `living-wage-settings` | Benchmark standard and "aligned to" wording, currency, "last updated" date, and the message for locations Fréscopa doesn't source from |

The schemas are in `/.da/forms/schemas/` and are managed in the Schema Editor
(https://da.live/apps/schema).

**Editing**
- To change figures, open the entry, edit the form, then **Preview** and **Publish**.
- To add an origin, create a new document in the folder with the
  `living-wage-origin` schema, then preview and publish it. The entry's file name
  becomes the origin's id, used in `?location=`.
- **Display order** sorts the origin chips, lowest number first.
- If you leave **Premium vs. market** empty, it is calculated from the two prices.

**How the block reads it**
1. `/living-wage-origins-index.json` lists the published entries. It is built from
   `helix-query.yaml` when entries are previewed or published.
2. Each entry is fetched as JSON from the structured content delivery service:
   `https://da-sc.adobeaem.workers.dev/<preview|live>/chis-adobe/frescopa/living-wage-origins/<id>`.
   The service is CORS-enabled.
3. The entries are always read from the `chis-adobe/frescopa` site, whichever host
   serves the code. The same code is also served as `chis-adobe/frescopa26`, the
   repository's own site, which the LLM-app widget preview uses. Code served from
   `*.aem.page` or localhost reads the preview tier; anything else reads live.

The living-wage page and the widget page both use an empty `Living Wage` block, so
the data exists in one place only. An authored block table is still supported as a
fallback when the structured content can't be loaded. Optional rows: a header row
plus one row per origin, `Data source` | URL of a JSON file in the canonical schema,
and `Unknown location message` | text.

## Interaction

- A text field with type-ahead (ARIA 1.2 combobox: arrow keys, Enter, Escape) and a
  chip for each origin. Matching against country, region and id ignores case and
  accents and accepts partial input, so "dak lak", "sid" and "cerrado" all match.
- Only one result shows at a time. Switching origins never reloads the page.
- An unknown location shows the fallback message and the available origins.
- A polite live region announces each result. Submitting the search or picking an
  option moves focus to the result heading.

## Embedding

### LLM app (`aem-embed`): recommended

The widget page `/widgets/living-wage` holds only the block, with no table, so it
reads the structured content entries. Point the LLM app's embed at it:

```html
<aem-embed url="https://main--frescopa--chis-adobe.aem.live/widgets/living-wage"></aem-embed>
```

`aem-embed` passes the LLM-app bridge to `decorate(block, bridge)`. The block then:

- selects the origin from the **tool input** (the call's arguments: MCP `tool-input`,
  or ChatGPT's `window.openai.toolInput` and its `openai:set_globals` updates), or from
  the tool result's `structuredContent`. Any reasonably named parameter works:
  `location`, `Coffee Origin` / `coffeeOrigin` / `coffee_origin`, `origin`, `country`,
  `region` or `query`. A tool input with a single text argument also works. The
  `get_frescopa_living_wage` result (`{ location: { id } }`) is also accepted.
- switches origin on every later tool result (`bridge.onToolResult`).
- reports what the user explores back to the model (`bridge.updateModelContext`)
  and reports its size to the host (`bridge.reportSize`).
- in preview mode (`hostContext.preview`), shows the first origin.

The widget page doesn't use a fragment on purpose. Inside `aem-embed`, a fragment
would load its content from the LLM host's address and wouldn't get the bridge. The
widget page and `/sustainability/living-wage` already share their data through
the structured content entries.

**Don't link to `/widgets/living-wage` from site pages.** `scripts.js` turns any
link containing `/widgets/` into the code-based `widget` block, which would break
that link. Embedding it with `aem-embed` or an iframe is fine.

### iframe

```html
<iframe src="https://main--frescopa--chis-adobe.aem.live/blocks/living-wage/embed.html?location=colombia"
        title="Fréscopa Living Wage Explorer" style="width:100%;border:0" loading="lazy"></iframe>
```

- `?location=` pre-selects an origin. It also works on any page that has the block,
  for example `/sustainability/living-wage?location=ethiopia`.
- The widget posts these messages to the parent window:
  `{ type: 'living-wage:selected', detail }` on each selection, and
  `{ type: 'living-wage:resize', height }` when its height changes, so the host can
  size the iframe.
- The parent can switch the origin:
  `iframe.contentWindow.postMessage({ type: 'living-wage:select', location: 'brazil' }, '*')`.

### JS API (`window.FrescopaLivingWage`)

```html
<div id="lw"></div>
<script type="module">
  import 'https://main--frescopa--chis-adobe.aem.live/blocks/living-wage/living-wage.js';
  const { render, getData, getLocations } = window.FrescopaLivingWage;

  const widget = await render(document.getElementById('lw'), { location: 'colombia' });
  widget.select('Sidama');            // switch origin
  widget.getSelected();               // current record (or null)

  const record = await getData('huila');   // tool-shaped result, no UI
  const origins = await getLocations();    // [{ id, country, region }]

  document.addEventListener('living-wage:selected', (e) => console.log(e.detail));
</script>
```

`render(el, { location, data, dataUrl, org, site, env })`: `data` takes a dataset
object you have already loaded, `dataUrl` points the widget at a JSON file in the
canonical schema, and `org`/`site`/`env` read another site's structured content. The block's CSS
is injected automatically. The fonts and brand tokens come from `styles/styles.css`,
so include that stylesheet as well if the host page doesn't have Fréscopa styles.

The site's headers configuration sends `access-control-allow-origin: *`, so pages,
code and the index can be loaded from other origins (needed inside LLM hosts).

## LLM tool: `get_frescopa_living_wage`

`data/get_frescopa_living_wage.tool.json` holds the function definition. Register
the `function` object as a tool (OpenAI `tools: [{ type: 'function', function }]`;
for Anthropic, use `name`, `description` and `input_schema: parameters`).
`x-frescopa.returns` documents the response shape.

Resolve the call against the same dataset with the shared data layer:

```js
// Node 18+ or browser
import { loadDataset, toToolResult } from 'https://main--frescopa--chis-adobe.aem.live/blocks/living-wage/living-wage-data.js';

async function get_frescopa_living_wage({ location }) {
  // reads the live structured content; pass { env: 'preview' } to read preview
  const dataset = await loadDataset();
  return toToolResult(dataset, location);
}
```

If you copy `living-wage-data.js` into your own server instead of importing it
from the site, it reads `chis-adobe/frescopa` live by default. Pass
`{ org, site, env }` to read another site or tier.

A matching origin returns `{ found: true, location, livingWage, frescopaSourcing,
benefits, lastUpdated, widgetUrl }`. Anything else returns `{ found: false, message,
availableOrigins }`. The LLM can show `widgetUrl` (the iframe page, pre-selected on
that origin) to the user. If `livingWage.verified` is `false`, present the figure as
approximate.
