/**
 * Fréscopa "Living Wage Explorer" block.
 *
 * Dual-mode:
 * 1. On-page EDS block: `decorate(block)` hydrates from the living-wage structured
 *    content entries in Document Authoring, falling back to an authored block table.
 * 2. Embeddable widget: importing this module registers
 *    `window.FrescopaLivingWage` ({ render, getData, getLocations }), and
 *    `?location=<origin>` pre-selects an origin (see embed.html for iframes).
 *
 * Every selection dispatches a bubbling `living-wage:selected` CustomEvent
 * (detail = the structured record) and, inside an iframe, posts the same
 * payload to the parent window.
 */
import {
  loadDataset,
  normalizeDataset,
  findLocations,
  resolveLocation,
  toToolResult,
  slugify,
} from './living-wage-data.js';

const CSS_URL = new URL('./living-wage.css', import.meta.url).href;
const EVENT_NAME = 'living-wage:selected';
let instanceCount = 0;
let urlLocationClaimed = false;

/* ------------------------------------------------------------------ */
/* Authored table → dataset                                            */
/* ------------------------------------------------------------------ */

/** Header label → field. Checked in order, first match wins. */
const COLUMN_MATCHERS = [
  [/source/i, 'source'],
  [/verified/i, 'verified'],
  [/living.?wage/i, 'monthlyUsd'],
  [/country/i, 'country'],
  [/region/i, 'region'],
  [/market/i, 'marketReferenceUsdPerKg'],
  [/price/i, 'pricePaidUsdPerKg'],
  [/premium/i, 'premiumPct'],
  [/farmers/i, 'farmersInProgram'],
  [/traced|traceab/i, 'pctTracedToFarm'],
  [/green|volume|annual|kg/i, 'annualGreenCoffeeKg'],
  [/benefit/i, 'benefits'],
];

/** Column order used when the table has no header row. */
const DEFAULT_COLUMNS = [
  'country', 'region', 'monthlyUsd', 'source', 'verified', 'annualGreenCoffeeKg',
  'pricePaidUsdPerKg', 'marketReferenceUsdPerKg', 'premiumPct', 'farmersInProgram',
  'pctTracedToFarm', 'benefits',
];

const cellText = (cell) => (cell?.textContent || '').replace(/\s+/g, ' ').trim();

function cellList(cell) {
  if (!cell) return [];
  const items = cell.querySelectorAll('li');
  if (items.length) return [...items].map(cellText).filter(Boolean);
  const paras = cell.querySelectorAll('p');
  if (paras.length > 1) return [...paras].map(cellText).filter(Boolean);
  return cell.innerText !== undefined && cell.innerText.includes('\n')
    ? cell.innerText.split('\n').map((s) => s.trim()).filter(Boolean)
    : cellText(cell).split(/\s*;\s*/).filter(Boolean);
}

function mapHeader(label) {
  const match = COLUMN_MATCHERS.find(([re]) => re.test(label));
  return match ? match[1] : null;
}

/**
 * Reads the authored block table.
 * Optional config rows (two cells): "Data source" | link to a JSON file,
 * "Unknown location message" | text. Then a header row, then one row per origin.
 * @param {Element} block
 * @returns {{dataUrl: string|null, dataset: Object|null}}
 */
function readAuthoredTable(block) {
  const config = {};
  const rows = [];
  [...block.children].forEach((row) => {
    const cells = [...row.children];
    const key = cellText(cells[0]).toLowerCase();
    if (cells.length <= 2 && /^(data ?source|json)$/.test(key)) {
      config.dataUrl = cells[1]?.querySelector('a')?.href || cellText(cells[1]);
    } else if (cells.length <= 2 && /(unknown|fallback).*message/.test(key)) {
      config.message = cellText(cells[1]);
    } else if (cells.length >= 3) {
      rows.push(cells);
    }
  });

  let columns = DEFAULT_COLUMNS;
  if (rows.length && rows[0].some((c) => /country/i.test(cellText(c)))) {
    columns = rows.shift().map((c) => mapHeader(cellText(c)));
  }

  const locations = rows.map((cells) => {
    const v = {};
    columns.forEach((field, i) => {
      if (!field || !cells[i]) return;
      v[field] = field === 'benefits' ? cellList(cells[i]) : cellText(cells[i]);
    });
    return {
      id: v.country ? slugify(v.country, v.region) : null,
      country: v.country,
      region: v.region,
      livingWage: { monthlyUsd: v.monthlyUsd, verified: v.verified, source: v.source },
      frescopaSourcing: {
        annualGreenCoffeeKg: v.annualGreenCoffeeKg,
        pricePaidUsdPerKg: v.pricePaidUsdPerKg,
        marketReferenceUsdPerKg: v.marketReferenceUsdPerKg,
        premiumPct: v.premiumPct,
        farmersInProgram: v.farmersInProgram,
        pctTracedToFarm: v.pctTracedToFarm,
      },
      benefits: v.benefits || [],
    };
  });

  const raw = { locations };
  if (config.message) raw.fallback = { unknownLocationMessage: config.message };
  return { dataUrl: config.dataUrl || null, dataset: normalizeDataset(raw) };
}

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */

function money(value, currency, decimals) {
  if (value === null || value === undefined) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency || 'USD',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

const num = (value, digits = 0) => (value === null || value === undefined
  ? '—'
  : new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(value));

const tonnes = (kg) => (kg === null || kg === undefined ? '—' : `${num(kg / 1000, 1)} t`);
const pct = (value) => (value === null || value === undefined ? '—' : `${num(value)}%`);

function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

/* ------------------------------------------------------------------ */
/* DOM helpers                                                         */
/* ------------------------------------------------------------------ */

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (v === null || v === undefined || v === false) return;
    if (k === 'className') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v === true ? '' : v);
  });
  children.flat().filter(Boolean).forEach((c) => node.append(c));
  return node;
}

function shortRegion(region) {
  return region.replace(/\s*\(.*?\)\s*/g, '').trim();
}

/* ------------------------------------------------------------------ */
/* Result rendering                                                    */
/* ------------------------------------------------------------------ */

function buildCard(modifier, index, title, ...content) {
  return el(
    'section',
    { className: `living-wage-card living-wage-card-${modifier}` },
    el(
      'h4',
      { className: 'living-wage-card-title' },
      el('span', { className: 'living-wage-card-index', 'aria-hidden': 'true', text: index }),
      title,
    ),
    ...content,
  );
}

function buildBenchmarkCard(loc, meta) {
  const lw = loc.livingWage;
  return buildCard(
    'benchmark',
    '01',
    'Living wage',
    el(
      'p',
      { className: 'living-wage-figure' },
      el('span', { className: 'living-wage-figure-value', text: money(lw.monthlyUsd, meta.currency, 0) }),
      el('span', { className: 'living-wage-figure-unit', text: 'per month' }),
    ),
    el('p', {
      className: 'living-wage-card-label',
      text: `${meta.benchmarkStandard} benchmark for ${shortRegion(loc.region) || loc.country}, aligned to the ${meta.alignedTo}.`,
    }),
    !lw.verified && el('p', { className: 'living-wage-tag', text: 'Approximate — pending verified figure' }),
    lw.source && el('p', { className: 'living-wage-source' }, el('span', { text: 'Source: ' }), lw.source),
  );
}

function buildSourcingCard(loc, meta) {
  const fs = loc.frescopaSourcing;
  const metric = (label, value) => el('div', {}, el('dt', { text: label }), el('dd', { text: value }));

  let premium = null;
  if (fs.premiumPct !== null) {
    const max = Math.max(fs.pricePaidUsdPerKg || 0, fs.marketReferenceUsdPerKg || 0) || 1;
    const bar = (label, value, modifier) => el(
      'div',
      { className: `living-wage-bar living-wage-bar-${modifier}` },
      el(
        'div',
        { className: 'living-wage-bar-label' },
        el('span', { text: label }),
        el('span', { className: 'living-wage-bar-value', text: `${money(value, meta.currency, 2)}/kg` }),
      ),
      el('div', {
        className: 'living-wage-bar-track',
        style: `--bar: ${Math.round(((value || 0) / max) * 100)}%`,
        'aria-hidden': 'true',
      }, el('span')),
    );
    premium = el(
      'div',
      { className: 'living-wage-premium' },
      el(
        'p',
        { className: 'living-wage-premium-figure' },
        el('span', { className: 'living-wage-premium-value', text: `${fs.premiumPct > 0 ? '+' : ''}${pct(fs.premiumPct)}` }),
        el('span', { className: 'living-wage-premium-label', text: 'above the market reference price' }),
      ),
      bar('Market reference', fs.marketReferenceUsdPerKg, 'market'),
      bar('Fréscopa pays', fs.pricePaidUsdPerKg, 'paid'),
    );
  }

  return buildCard(
    'sourcing',
    '02',
    'What we buy here',
    el(
      'dl',
      { className: 'living-wage-metrics' },
      metric('Green coffee a year', tonnes(fs.annualGreenCoffeeKg)),
      metric('Price we pay', `${money(fs.pricePaidUsdPerKg, meta.currency, 2)}/kg`),
      metric('Farmers in program', num(fs.farmersInProgram)),
      metric('Traced to farm', pct(fs.pctTracedToFarm)),
    ),
    premium,
  );
}

function buildBenefitsCard(loc) {
  return buildCard(
    'benefits',
    '03',
    'Farmer benefits',
    loc.benefits.length
      ? el('ul', { className: 'living-wage-benefits' }, loc.benefits.map((b) => el('li', { text: b })))
      : el('p', { className: 'living-wage-card-label', text: 'Benefit details for this origin are coming soon.' }),
  );
}

function buildResult(loc, dataset, headingId) {
  const { meta } = dataset;
  const region = shortRegion(loc.region);
  return el(
    'article',
    { className: 'living-wage-result', 'aria-labelledby': headingId },
    el(
      'div',
      { className: 'living-wage-result-head' },
      el('p', { className: 'living-wage-eyebrow', text: 'Origin' }),
      el(
        'h3',
        { id: headingId, tabindex: '-1' },
        loc.country,
        region && el('span', { className: 'living-wage-result-region', text: ` · ${region}` }),
      ),
    ),
    el(
      'div',
      { className: 'living-wage-cards' },
      buildBenchmarkCard(loc, meta),
      buildSourcingCard(loc, meta),
      buildBenefitsCard(loc),
    ),
    meta.lastUpdated && el('p', {
      className: 'living-wage-footnote',
      text: `Figures last updated ${formatDate(meta.lastUpdated)}. Benchmarks marked approximate will be replaced with verified figures as they are published.`,
    }),
  );
}

/* ------------------------------------------------------------------ */
/* Explorer UI                                                         */
/* ------------------------------------------------------------------ */

/**
 * Builds the interactive explorer inside `root`.
 * @param {Element} root
 * @param {Object} dataset Normalized dataset
 * @param {{location?: string, bridge?: Object}} [options]
 *   bridge: LLM-app bridge (scripts/llmapps-sdk.js), when embedded via aem-embed
 * @returns {{select: Function, getSelected: Function}}
 */
function mount(root, dataset, options = {}) {
  instanceCount += 1;
  const uid = `living-wage-${instanceCount}`;
  const { locations } = dataset;
  let selected = null;
  let activeIndex = -1;
  let matches = [];

  const input = el('input', {
    id: `${uid}-input`,
    type: 'text',
    role: 'combobox',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-autocomplete': 'list',
    'aria-expanded': 'false',
    'aria-controls': `${uid}-listbox`,
    'aria-describedby': `${uid}-hint`,
    placeholder: `e.g. ${locations.slice(0, 2).map((l) => l.country).join(', ')} or ${shortRegion(locations[locations.length - 1].region) || locations[locations.length - 1].country}`,
  });
  const listbox = el('ul', {
    id: `${uid}-listbox`, role: 'listbox', className: 'living-wage-listbox', 'aria-label': 'Matching origins', hidden: true,
  });
  const form = el(
    'form',
    { className: 'living-wage-search', role: 'search', 'aria-label': 'Find a coffee origin' },
    el('label', { for: input.id, className: 'living-wage-label', text: 'Where is your coffee from?' }),
    el(
      'div',
      { className: 'living-wage-search-row' },
      el('div', { className: 'living-wage-combobox' }, input, listbox),
      el('button', { type: 'submit', className: 'button living-wage-submit', text: 'Explore' }),
    ),
    el('p', { id: `${uid}-hint`, className: 'living-wage-hint', text: 'Type a country or growing region, or pick one of our origins below.' }),
  );

  const chips = locations.map((loc) => el('button', {
    type: 'button', className: 'living-wage-chip', 'aria-pressed': 'false', 'data-id': loc.id, text: loc.country,
  }));
  const chipGroup = el(
    'div',
    { className: 'living-wage-origins', role: 'group', 'aria-label': 'Our coffee origins' },
    chips,
  );

  const status = el('p', {
    className: 'living-wage-status', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true',
  });
  const results = el('div', { className: 'living-wage-results' });

  root.replaceChildren(
    el('div', { className: 'living-wage-controls' }, form, chipGroup),
    status,
    results,
  );

  /* ---- listbox (type-ahead) ---- */
  function closeList() {
    listbox.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    activeIndex = -1;
  }

  function setActive(index) {
    const opts = [...listbox.children];
    if (!opts.length) return;
    activeIndex = (index + opts.length) % opts.length;
    opts.forEach((opt, i) => opt.setAttribute('aria-selected', String(i === activeIndex)));
    input.setAttribute('aria-activedescendant', opts[activeIndex].id);
    opts[activeIndex].scrollIntoView({ block: 'nearest' });
  }

  function openList(query) {
    matches = query ? findLocations(dataset, query) : locations;
    listbox.replaceChildren(...matches.map((loc, i) => el(
      'li',
      {
        id: `${uid}-opt-${i}`, role: 'option', 'aria-selected': 'false', 'data-id': loc.id, className: 'living-wage-option',
      },
      el('span', { className: 'living-wage-option-country', text: loc.country }),
      el('span', { className: 'living-wage-option-region', text: shortRegion(loc.region) }),
    )));
    if (!matches.length) {
      closeList();
      return;
    }
    listbox.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    activeIndex = -1;
    input.removeAttribute('aria-activedescendant');
  }

  /* ---- selection ---- */
  function emit(loc, fromTool) {
    const detail = toToolResult(dataset, loc.id);
    root.dispatchEvent(new CustomEvent(EVENT_NAME, { bubbles: true, composed: true, detail }));
    const { bridge } = options;
    if (bridge) {
      // tell the model what the user is looking at (not for tool-driven selections)
      if (!fromTool && bridge.updateModelContext) {
        Promise.resolve(bridge.updateModelContext(`The user is exploring the Fréscopa living-wage widget. ${status.textContent}`))
          .catch(() => {});
      }
    } else if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: EVENT_NAME, detail }, '*');
    }
  }

  function showUnknown(query) {
    selected = null;
    chips.forEach((c) => c.setAttribute('aria-pressed', 'false'));
    const message = dataset.fallback.unknownLocationMessage;
    const suggestions = locations.map((loc) => el('button', {
      type: 'button', className: 'living-wage-chip', 'data-id': loc.id, text: loc.country,
    }));
    results.replaceChildren(el(
      'div',
      { className: 'living-wage-empty' },
      el('p', { className: 'living-wage-empty-message', text: message }),
      el('div', { className: 'living-wage-origins', role: 'group', 'aria-label': 'Available origins' }, suggestions),
    ));
    status.textContent = query ? `No origin found for “${query}”. ${message}` : message;
  }

  /**
   * Selects an origin by query (country, region or id).
   * @param {string} query
   * @param {{focus?: boolean, fromTool?: boolean}} [opts]
   *   focus: move focus to the result heading; fromTool: selection came from a tool call
   * @returns {Object|null} The selected record, or null when not found
   */
  function select(query, { focus = false, fromTool = false } = {}) {
    const loc = resolveLocation(dataset, query);
    closeList();
    if (!loc) {
      showUnknown(query);
      return null;
    }
    selected = loc;
    input.value = loc.country;
    chips.forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.id === loc.id)));
    const headingId = `${uid}-result`;
    results.replaceChildren(buildResult(loc, dataset, headingId));
    const lw = loc.livingWage;
    const fs = loc.frescopaSourcing;
    status.textContent = `Showing ${loc.country}${shortRegion(loc.region) ? `, ${shortRegion(loc.region)}` : ''}: `
      + `living wage ${money(lw.monthlyUsd, dataset.meta.currency, 0)} a month${lw.verified ? '' : ' (approximate)'}; `
      + `we pay ${money(fs.pricePaidUsdPerKg, dataset.meta.currency, 2)} per kilo, ${pct(fs.premiumPct)} above the market reference.`;
    if (focus) results.querySelector(`#${headingId}`)?.focus({ preventScroll: false });
    emit(loc, fromTool);
    return loc;
  }

  /* ---- events ---- */
  input.addEventListener('input', () => openList(input.value.trim()));
  input.addEventListener('focus', () => { if (!input.value.trim()) openList(''); });
  input.addEventListener('blur', () => setTimeout(closeList, 120));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (listbox.hidden) openList(input.value.trim());
      setActive(activeIndex + (e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Enter' && !listbox.hidden && activeIndex >= 0) {
      e.preventDefault();
      select(matches[activeIndex].id, { focus: true });
    } else if (e.key === 'Escape') {
      if (!listbox.hidden) {
        e.preventDefault();
        closeList();
      } else {
        input.value = '';
      }
    }
  });
  // mousedown keeps focus in the input so blur doesn't close the list first
  listbox.addEventListener('mousedown', (e) => e.preventDefault());
  listbox.addEventListener('click', (e) => {
    const opt = e.target.closest('[role="option"]');
    if (opt) select(opt.dataset.id, { focus: true });
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const query = input.value.trim();
    if (query) select(query, { focus: true });
    else input.focus();
  });
  root.addEventListener('click', (e) => {
    const chip = e.target.closest('.living-wage-chip');
    if (!chip) return;
    // chips in the "unknown" panel disappear on select, so move focus to the result
    select(chip.dataset.id, { focus: !chipGroup.contains(chip) });
  });

  if (options.location) select(options.location);

  return { select, getSelected: () => selected };
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

function ensureStyles() {
  if (document.querySelector(`link[rel="stylesheet"][href="${CSS_URL}"]`)
    || document.querySelector('link[rel="stylesheet"][href$="/blocks/living-wage/living-wage.css"]')) return;
  document.head.append(el('link', { rel: 'stylesheet', href: CSS_URL }));
}

const queryLocation = () => {
  try {
    return new URLSearchParams(window.location.search).get('location');
  } catch (e) {
    return null;
  }
};

function renderUnavailable(root) {
  root.replaceChildren(el('p', {
    className: 'living-wage-empty-message',
    text: 'Living-wage data is currently unavailable. Please try again later.',
  }));
}

/**
 * Mounts the widget into any element (outside a normal EDS page render).
 * @param {Element} target Host element
 * @param {{location?: string, dataUrl?: string, data?: Object, org?: string, site?: string,
 *   env?: string}} [options]
 *   location: origin to pre-select (defaults to ?location=),
 *   dataUrl: read a JSON file in the canonical schema instead of the structured content,
 *   org/site/env: read another site's or tier's structured content,
 *   data: an already-loaded dataset object (canonical schema), skips fetching
 * @returns {Promise<{select: Function, getSelected: Function}|null>}
 */
export async function render(target, options = {}) {
  ensureStyles();
  target.classList.add('living-wage', 'living-wage-embedded');
  const { location, data, ...source } = options;
  const dataset = data ? normalizeDataset(data) : await loadDataset(source);
  if (!dataset) {
    renderUnavailable(target);
    return null;
  }
  return mount(target, dataset, { location: location ?? queryLocation() });
}

/**
 * Structured record for an origin — the `get_frescopa_living_wage` tool result.
 * @param {string} location Country, region or id (partial, case-insensitive)
 * @param {{dataUrl?: string, org?: string, site?: string, env?: string}} [options]
 * @returns {Promise<Object>}
 */
export async function getData(location, options = {}) {
  return toToolResult(await loadDataset(options), location);
}

/**
 * The available origins.
 * @param {{dataUrl?: string, org?: string, site?: string, env?: string}} [options]
 * @returns {Promise<Array<{id: string, country: string, region: string}>>}
 */
export async function getLocations(options = {}) {
  const dataset = await loadDataset(options);
  return (dataset?.locations || []).map(({ id, country, region }) => ({ id, country, region }));
}

if (typeof window !== 'undefined') {
  window.FrescopaLivingWage = {
    version: '1.0.0',
    event: EVENT_NAME,
    render,
    getData,
    getLocations,
  };
}

/** Argument names that can hold the origin, normalized (lower case, letters only). */
const LOCATION_KEYS = ['location', 'coffeeorigin', 'origin', 'country', 'region', 'query', 'place'];

/**
 * Finds the requested origin in tool arguments or a tool result, whatever the parameter is
 * called in the LLM-app action ("Coffee Origin", coffeeOrigin, coffee_origin, location, ...).
 * Also accepts the get_frescopa_living_wage result shape ({ location: { id } }).
 * @param {Object} obj Tool arguments or structuredContent
 * @param {boolean} [loose] Also accept the only text value of the object (tool arguments)
 * @returns {string|null}
 */
function pickLocation(obj, loose = false) {
  if (!obj || typeof obj !== 'object') return null;
  if (obj.location && typeof obj.location === 'object') {
    return obj.location.id || obj.location.country || null;
  }
  const entries = Object.entries(obj)
    .filter(([, v]) => typeof v === 'string' && v.trim())
    .map(([k, v]) => [k.toLowerCase().replace(/[^a-z]/g, ''), v.trim()]);
  const exact = LOCATION_KEYS.map((key) => entries.find(([k]) => k === key)).find(Boolean);
  if (exact) return exact[1];
  const partial = entries.find(([k]) => /origin|location|country|region/.test(k));
  if (partial) return partial[1];
  return loose && entries.length === 1 ? entries[0][1] : null;
}

/**
 * Wires the block to the LLM-app bridge passed by aem-embed.
 * The origin can arrive as the tool's input arguments (widget-only actions: MCP
 * tool-input, or ChatGPT's window.openai.toolInput) or in the tool result.
 * @param {Element} block
 * @param {Object} dataset
 * @param {{select: Function}} widget
 * @param {Object} bridge
 */
function connectBridge(block, dataset, widget, bridge) {
  bridge.applyHostStyles?.();
  let lastQuery = null;
  const apply = (obj, loose) => {
    const query = pickLocation(obj, loose);
    // hosts can repeat the same input (e.g. ChatGPT globals updates): only react to changes
    if (!query || query === lastQuery) return;
    lastQuery = query;
    widget.select(query, { fromTool: true });
  };
  const fromResult = (result) => apply(result?.structuredContent, false);
  const fromInput = (input) => apply(input?.arguments || input, true);

  if (bridge.hostContext?.preview === true) {
    widget.select(dataset.locations[0].id, { fromTool: true });
  } else {
    Promise.resolve(bridge.toolInput).then(fromInput).catch(() => {});
    Promise.resolve(bridge.toolResult).then(fromResult).catch(() => {});
    // ChatGPT exposes the call's arguments directly and updates them via openai:set_globals
    if (window.openai?.toolInput) fromInput(window.openai.toolInput);
    window.addEventListener('openai:set_globals', (e) => {
      const globals = e.detail?.globals || {};
      if (globals.toolInput) fromInput(globals.toolInput);
      if (globals.toolOutput) apply(globals.toolOutput, false);
    });
  }
  bridge.onToolResult?.(fromResult);

  if (bridge.reportSize && 'ResizeObserver' in window) {
    let timer;
    new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => bridge.reportSize(block.offsetWidth, block.offsetHeight), 150);
    }).observe(block);
  }
}

/**
 * Loads and decorates the block.
 * @param {Element} block The block element
 * @param {Object} [bridge] LLM-app bridge, passed when embedded via aem-embed
 */
export default async function decorate(block, bridge) {
  const authored = readAuthoredTable(block);
  block.replaceChildren(el('p', { className: 'living-wage-loading', text: 'Loading origins…' }));

  const dataset = (await loadDataset(authored.dataUrl ? { dataUrl: authored.dataUrl } : {}))
    || authored.dataset;
  if (!dataset) {
    renderUnavailable(block);
    return;
  }

  // only the first explorer on a page follows ?location= (in an LLM app, the tool call decides)
  const useUrl = !urlLocationClaimed && !bridge;
  urlLocationClaimed = true;
  const widget = mount(block, dataset, { location: useUrl ? queryLocation() : null, bridge });
  if (bridge) connectBridge(block, dataset, widget, bridge);
}
