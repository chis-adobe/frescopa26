# Living Wage Explorer (`living-wage`)

A visitor enters a coffee origin. The block shows (1) the regional living-wage
benchmark, (2) how much green coffee Fréscopa buys there and the price paid against
the market reference, and (3) the benefits farmers receive there. The same code
runs as an on-page EDS block, an iframe widget, a JS widget, and an LLM tool.

| File | Purpose |
| --- | --- |
| `blocks/living-wage/living-wage.js` | Block `decorate()`, plus the `window.FrescopaLivingWage` API |
| `blocks/living-wage/living-wage.css` | Styles (brand tokens from `styles/brand.css`) |
| `blocks/living-wage/living-wage-data.js` | DOM-free data layer: load, match, tool result. Runs in the browser or in Node 18+ |
| `blocks/living-wage/embed.html` | Standalone iframe page |
| `data/living-wage.json` | Dataset (canonical schema). **Placeholder values today** |
| `data/get_frescopa_living_wage.tool.json` | OpenAI-style function definition for LLM apps |

No figures are hardcoded. Edit `data/living-wage.json` (or the authored table) to
replace the placeholders. The "Approximate — pending verified figure" tag shows for
every origin where `livingWage.verified` is `false`. Set it to `true` once you
publish the exact GLWC benchmark.

## Data source and fallback

1. The block loads `/data/living-wage.json` first. It resolves next to the code, so
   it also works when the widget is embedded on another site.
2. If that file is missing or empty, it uses the **authored block table**.

### Authored table (Document Authoring)

The first row of the table is the block name `Living Wage`. Next comes a header row.
Columns are matched by header text, so their order doesn't matter. After that, add
one row per origin:

| Living Wage | | | | | | | | | | | |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Country | Region | Living wage (USD/month) | Living wage source | Verified | Green coffee (kg/year) | Price paid (USD/kg) | Market reference (USD/kg) | Premium (%) | Farmers in program | Traced to farm (%) | Benefits |
| Colombia | Huila (rural coffee zone) | 365 | GLWC rural Colombia benchmark (approximate — replace with exact report value) | no | 185000 | 5.80 | 4.60 | 26 | 420 | 100 | • bullet list, one benefit per item |

Optional two-cell rows:

- `Data source` | link to a different JSON file with the same schema
- `Unknown location message` | text shown when no origin matches

If you leave `Premium (%)` empty, it is calculated from the price paid and the
market reference price.

The `/sustainability/living-wage` page already includes this table, seeded with all
five origins. To create it in Document Authoring, copy the block from that page.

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
reads `/data/living-wage.json`. Point the LLM app's embed at it:

```html
<aem-embed url="https://main--frescopa--chis-adobe.aem.live/widgets/living-wage"></aem-embed>
```

`aem-embed` passes the LLM-app bridge to `decorate(block, bridge)`. The block then:

- selects the origin from the tool result's `structuredContent`. Return the
  `get_frescopa_living_wage` result (`toToolResult()`) as `structuredContent`; a
  plain `{ "location": "Ethiopia" }` also works.
- switches origin on every later tool result (`bridge.onToolResult`).
- reports what the user explores back to the model (`bridge.updateModelContext`)
  and reports its size to the host (`bridge.reportSize`).
- in preview mode (`hostContext.preview`), shows the first origin.

The widget page doesn't use a fragment on purpose. Inside `aem-embed`, a fragment
would load its content from the LLM host's address and wouldn't get the bridge. The
widget page and `/sustainability/living-wage` already share their data through
`/data/living-wage.json`.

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

`render(el, { location, dataUrl, data })`: `data` takes a dataset object you have
already loaded. `dataUrl` points the widget at a different JSON file. The block's CSS
is injected automatically. The fonts and brand tokens come from `styles/styles.css`,
so include that stylesheet as well if the host page doesn't have Fréscopa styles.

Importing the module from another origin needs CORS on the Fréscopa host. If the
browser blocks the import, use the iframe instead.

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
  const dataset = await loadDataset('https://main--frescopa--chis-adobe.aem.live/data/living-wage.json');
  return toToolResult(dataset, location);
}
```

A matching origin returns `{ found: true, location, livingWage, frescopaSourcing,
benefits, lastUpdated, widgetUrl }`. Anything else returns `{ found: false, message,
availableOrigins }`. The LLM can show `widgetUrl` (the iframe page, pre-selected on
that origin) to the user. If `livingWage.verified` is `false`, present the figure as
approximate.
