/*
 * Living Wage Explorer block.
 *
 * Renders Fréscopa's living-wage benchmark, sourcing figures and farmer
 * benefits for one coffee origin at a time. The figures come from the
 * author-editable structured content entries (see living-wage-data.js).
 *
 * decorate(block, bridge): `bridge` is the LLM-app bridge passed by
 * scripts/aem-embed.js (MCP Apps / ChatGPT). Without a bridge the block is a
 * normal site block and honours ?location= for the first block on the page.
 */

import {
  loadDataset,
  searchLocations,
  findLocation,
  toToolResult,
  regionName,
  premiumPct,
} from './living-wage-data.js';

let instanceCount = 0;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  Object.entries(attrs).forEach(([key, value]) => {
    if (value === undefined || value === null || value === false) return;
    if (key === 'className') node.className = value;
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value === true ? '' : value);
  });
  children.flat().forEach((child) => {
    if (child === null || child === undefined || child === false) return;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  });
  return node;
}

const fmtNumber = (n, opts = {}) => (n === null || n === undefined
  ? '—'
  : new Intl.NumberFormat('en-US', opts).format(n));
const fmtUsd = (n, digits = 0) => fmtNumber(n, {
  style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits,
});
const placeLabel = (loc) => [loc.country, regionName(loc.region)].filter(Boolean).join(' · ');

function prefersReducedMotion() {
  return typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/* ------------------------------------------------------------------ */
/* Reading the requested origin from LLM-app inputs and results        */
/* ------------------------------------------------------------------ */

// Parameter names, compared lower-cased with letters only
// ("coffee_origin", "coffeeOrigin" and "Coffee Origin" all become "coffeeorigin").
const ORIGIN_KEYS = ['location', 'coffeeorigin', 'origin', 'country', 'region', 'query'];
const keyName = (key) => String(key).toLowerCase().replace(/[^a-z]/g, '');

function parseMaybeJson(value) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith('{')) return value;
  try {
    return JSON.parse(trimmed);
  } catch (e) {
    return value;
  }
}

/**
 * Finds the requested origin in a tool input (arguments) or tool result
 * (structuredContent). Only known origin parameters count, so unrelated
 * fields (status, message, ...) never select an origin.
 * @param {*} payload
 * @param {{ singleText?: boolean }} [opts] a tool input with a single text
 *   argument counts as the origin
 * @returns {string} the origin, or ''
 */
export function extractOrigin(payload, opts = {}) {
  const obj = parseMaybeJson(payload);
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '';

  // unwrap common envelopes
  const inner = obj.arguments ?? obj.structuredContent ?? obj.params?.arguments;
  if (inner && typeof inner === 'object') {
    const found = extractOrigin(inner, opts);
    if (found) return found;
  }

  const entries = Object.entries(obj);
  // eslint-disable-next-line no-restricted-syntax
  for (const wanted of ORIGIN_KEYS) {
    const entry = entries.find(([key]) => keyName(key) === wanted);
    if (entry) {
      const [, value] = entry;
      if (typeof value === 'string' && value.trim()) return value.trim();
      if (typeof value === 'number') return String(value);
      if (value && typeof value === 'object' && typeof value.id === 'string' && value.id) return value.id;
    }
  }

  if (opts.singleText) {
    const texts = entries.filter(([key, value]) => typeof value === 'string' && value.trim()
      && !key.startsWith('_'));
    if (entries.length === 1 && texts.length === 1) return texts[0][1].trim();
  }
  return '';
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function benchmarkLabel(meta) {
  const standard = meta.benchmarkStandard || 'Anker Methodology / Global Living Wage Coalition (GLWC)';
  const authored = meta.alignedTo || 'ILO living-wage definition';
  const aligned = /^the\s/i.test(authored) ? authored : `the ${authored}`;
  return `${standard} benchmark, aligned to ${aligned}`;
}

function livingWageCard(loc, meta) {
  const { livingWage } = loc;
  return el(
    'article',
    { className: 'living-wage-card living-wage-card-wage' },
    el('h4', { className: 'living-wage-card-title' }, 'Living wage'),
    el(
      'p',
      { className: 'living-wage-figure' },
      el('span', { className: 'living-wage-figure-value' }, fmtUsd(livingWage.monthlyUsd)),
      el('span', { className: 'living-wage-figure-unit' }, ' per month'),
    ),
    el('p', { className: 'living-wage-benchmark' }, benchmarkLabel(meta)),
    livingWage.verified
      ? null
      : el('p', { className: 'living-wage-tag' }, 'Approximate — pending verified figure'),
    livingWage.source ? el('p', { className: 'living-wage-note' }, `Source: ${livingWage.source}`) : null,
  );
}

function stat(value, label) {
  return el(
    'div',
    { className: 'living-wage-stat' },
    el('dt', {}, label),
    el('dd', {}, value),
  );
}

function bar(label, value, pct, modifier) {
  return el(
    'div',
    { className: `living-wage-bar living-wage-bar-${modifier}` },
    el(
      'div',
      { className: 'living-wage-bar-label' },
      el('span', {}, label),
      el('span', { className: 'living-wage-bar-value' }, value),
    ),
    el(
      'div',
      { className: 'living-wage-bar-track', 'aria-hidden': 'true' },
      el('span', { className: 'living-wage-bar-fill', style: `--bar: ${Math.max(0, Math.min(100, pct))}%` }),
    ),
  );
}

function sourcingCard(loc) {
  const s = loc.frescopaSourcing;
  const tonnes = s.annualGreenCoffeeKg === null ? null : s.annualGreenCoffeeKg / 1000;
  const premium = s.premiumPct ?? premiumPct(s);
  const paid = s.pricePaidUsdPerKg;
  const market = s.marketReferenceUsdPerKg;
  const max = Math.max(paid || 0, market || 0) || 1;

  const comparison = (paid !== null && market !== null)
    ? el(
      'div',
      { className: 'living-wage-compare' },
      el(
        'p',
        { className: 'living-wage-premium' },
        premium === null ? '' : `${premium > 0 ? '+' : ''}${fmtNumber(premium)}% `,
        el('span', {}, 'vs. the market reference price'),
      ),
      bar('Price we pay', `${fmtUsd(paid, 2)}/kg`, (paid / max) * 100, 'paid'),
      bar('Market reference', `${fmtUsd(market, 2)}/kg`, (market / max) * 100, 'market'),
    )
    : null;

  return el(
    'article',
    { className: 'living-wage-card living-wage-card-sourcing' },
    el('h4', { className: 'living-wage-card-title' }, 'What we buy here'),
    el(
      'dl',
      { className: 'living-wage-stats' },
      stat(tonnes === null ? '—' : `${fmtNumber(tonnes, { maximumFractionDigits: 1 })} t`, 'Green coffee per year'),
      stat(paid === null ? '—' : `${fmtUsd(paid, 2)}/kg`, 'Price we pay'),
      stat(fmtNumber(s.farmersInProgram), 'Farmers in the program'),
      stat(s.pctTracedToFarm === null ? '—' : `${fmtNumber(s.pctTracedToFarm)}%`, 'Traced to the farm'),
    ),
    comparison,
  );
}

function benefitsCard(loc) {
  return el(
    'article',
    { className: 'living-wage-card living-wage-card-benefits' },
    el('h4', { className: 'living-wage-card-title' }, 'Farmer benefits'),
    loc.benefits.length
      ? el('ul', { className: 'living-wage-checklist' }, loc.benefits.map((b) => el('li', {}, b)))
      : el('p', { className: 'living-wage-note' }, 'Benefits for this origin are still being documented.'),
  );
}

function footnote(meta, locations) {
  const parts = [];
  if (meta.lastUpdated) parts.push(`Last updated ${meta.lastUpdated}.`);
  if (meta.dataStatus) parts.push(`Data status: ${meta.dataStatus}.`);
  if (locations.some((l) => !l.livingWage.verified)) {
    parts.push('Figures marked approximate are placeholders until replaced with verified benchmark values.');
  }
  return el('p', { className: 'living-wage-footnote' }, parts.join(' '));
}

/* ------------------------------------------------------------------ */
/* Explorer                                                            */
/* ------------------------------------------------------------------ */

/**
 * Builds the explorer UI inside `block`.
 * @param {Element} block
 * @param {object} [options] `{ bridge, paths, org, site, env, dataUrl }`
 * @returns {Promise<{ select: Function, search: Function, dataset: object }>}
 */
export async function render(block, options = {}) {
  const { bridge } = options;
  instanceCount += 1;
  const uid = `living-wage-${instanceCount}`;

  block.classList.add('living-wage');
  block.classList.remove('living-wage-error');
  block.textContent = '';
  const status = el('p', {
    className: 'living-wage-status', role: 'status', 'aria-live': 'polite',
  });
  block.append(status);
  block.setAttribute('aria-busy', 'true');
  status.textContent = 'Loading origins…';

  let dataset;
  try {
    dataset = await loadDataset(options);
  } catch (e) {
    block.removeAttribute('aria-busy');
    status.textContent = 'The living-wage data is unavailable right now. Please try again later.';
    block.classList.add('living-wage-error');
    return { select: () => null, search: () => null, dataset: null };
  }
  block.removeAttribute('aria-busy');
  status.textContent = '';

  const { locations, meta } = dataset;

  /* --- search form ------------------------------------------------- */
  const inputId = `${uid}-input`;
  const listId = `${uid}-list`;
  const hintId = `${uid}-hint`;
  const input = el('input', {
    id: inputId,
    className: 'living-wage-input',
    type: 'text',
    role: 'combobox',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    'aria-autocomplete': 'list',
    'aria-expanded': 'false',
    'aria-controls': listId,
    'aria-describedby': hintId,
    placeholder: 'e.g. Colombia, Sidama, Cerrado',
  });
  const listbox = el('ul', {
    id: listId, className: 'living-wage-options', role: 'listbox', 'aria-label': 'Matching origins', hidden: true,
  });
  const explore = el('button', { type: 'submit', className: 'living-wage-explore' }, 'Explore');
  const form = el(
    'form',
    { className: 'living-wage-form', role: 'search', 'aria-label': 'Explore living-wage data by origin' },
    el('label', { for: inputId, className: 'living-wage-label' }, 'Where is your coffee from?'),
    el(
      'div',
      { className: 'living-wage-field' },
      el('div', { className: 'living-wage-combo' }, input, listbox),
      explore,
    ),
    el('p', { id: hintId, className: 'living-wage-hint' }, 'Type a country or growing region, or pick one of our origins.'),
  );

  const chips = el('div', { className: 'living-wage-chips', role: 'group', 'aria-label': 'Our origins' });
  const chipButtons = new Map();
  locations.forEach((loc) => {
    const chip = el('button', {
      type: 'button', className: 'living-wage-chip', 'aria-pressed': 'false', 'data-id': loc.id,
    }, loc.country);
    chip.title = placeLabel(loc);
    chipButtons.set(loc.id, chip);
    chips.append(chip);
  });

  const result = el('div', { className: 'living-wage-result' });
  block.prepend(form, chips);
  block.append(result, footnote(meta, locations));

  /* --- combobox ---------------------------------------------------- */
  let matches = [];
  let active = -1;

  const closeList = () => {
    listbox.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  };

  const setActive = (index) => {
    const items = [...listbox.children];
    items.forEach((item, i) => item.setAttribute('aria-selected', String(i === index)));
    active = index;
    if (index >= 0 && items[index]) {
      input.setAttribute('aria-activedescendant', items[index].id);
      items[index].scrollIntoView?.({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  };

  const openList = (query) => {
    matches = query.trim() ? searchLocations(dataset, query) : locations;
    listbox.textContent = '';
    if (!matches.length) {
      closeList();
      return;
    }
    matches.forEach((loc, i) => {
      const option = el(
        'li',
        {
          id: `${uid}-opt-${i}`, role: 'option', className: 'living-wage-option', 'aria-selected': 'false',
        },
        el('span', { className: 'living-wage-option-country' }, loc.country),
        el('span', { className: 'living-wage-option-region' }, regionName(loc.region)),
      );
      // mousedown keeps focus in the input
      option.addEventListener('mousedown', (e) => e.preventDefault());
      option.addEventListener('click', () => {
        closeList();
        // eslint-disable-next-line no-use-before-define
        select(loc, { source: 'user', query: input.value });
      });
      listbox.append(option);
    });
    listbox.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    setActive(-1);
  };

  /* --- selection --------------------------------------------------- */
  let current = null;

  const showFallback = (query) => {
    current = null;
    chipButtons.forEach((chip) => chip.setAttribute('aria-pressed', 'false'));
    const headingId = `${uid}-heading`;
    const heading = el('h3', { id: headingId, className: 'living-wage-result-title', tabindex: '-1' }, 'No match for that origin');
    const originButtons = el('ul', { className: 'living-wage-fallback-origins' }, locations.map((loc) => {
      const btn = el('button', { type: 'button', className: 'living-wage-chip' }, placeLabel(loc));
      // eslint-disable-next-line no-use-before-define
      btn.addEventListener('click', () => select(loc, { source: 'user' }));
      return el('li', {}, btn);
    }));
    result.replaceChildren(el(
      'section',
      { className: 'living-wage-fallback', 'aria-labelledby': headingId },
      heading,
      el('p', {}, dataset.fallback.unknownLocationMessage),
      originButtons,
    ));
    status.textContent = `No match for “${query}”. ${dataset.fallback.unknownLocationMessage}`;
    return toToolResult(dataset, String(query || ''), options);
  };

  /**
   * Shows one origin (a location object or a query string).
   * @param {object|string} target
   * @param {{ source?: 'user'|'input'|'result'|'url'|'preview', query?: string,
   *   focus?: boolean }} [opts]
   */
  function select(target, opts = {}) {
    const loc = typeof target === 'string' ? findLocation(dataset, target) : target;
    const query = opts.query ?? (typeof target === 'string' ? target : target?.id);
    const fromUser = opts.source === 'user';
    let toolResult;

    if (!loc) {
      toolResult = showFallback(query);
    } else {
      current = loc;
      input.value = placeLabel(loc);
      chipButtons.forEach((chip, id) => chip.setAttribute('aria-pressed', String(id === loc.id)));
      const headingId = `${uid}-heading`;
      const heading = el('h3', { id: headingId, className: 'living-wage-result-title', tabindex: '-1' }, placeLabel(loc));
      const section = el(
        'section',
        { className: 'living-wage-origin', 'aria-labelledby': headingId, 'data-id': loc.id },
        el('p', { className: 'living-wage-eyebrow' }, 'Origin'),
        heading,
        el(
          'div',
          { className: 'living-wage-cards' },
          livingWageCard(loc, meta),
          sourcingCard(loc),
          benefitsCard(loc),
        ),
      );
      result.replaceChildren(section);
      if (!prefersReducedMotion()) {
        section.classList.add('living-wage-enter');
      }
      status.textContent = `Showing living-wage data for ${placeLabel(loc)}.`;
      toolResult = toToolResult(dataset, loc, { ...options, query });
    }

    if (opts.focus ?? fromUser) {
      result.querySelector('.living-wage-result-title')?.focus({ preventScroll: !fromUser });
    }

    if (bridge && fromUser && loc && typeof bridge.updateModelContext === 'function') {
      const lw = loc.livingWage;
      const s = loc.frescopaSourcing;
      const summary = [
        `The user is viewing Fréscopa's living-wage data for ${placeLabel(loc)}.`,
        `Living-wage benchmark: ${fmtUsd(lw.monthlyUsd)} per month${lw.verified ? '' : ' (approximate, pending a verified figure)'}.`,
        `Fréscopa buys about ${fmtNumber((s.annualGreenCoffeeKg || 0) / 1000, { maximumFractionDigits: 1 })} t of green coffee a year here at ${fmtUsd(s.pricePaidUsdPerKg, 2)}/kg`
          + `${s.premiumPct === null ? '' : ` (${s.premiumPct}% above the market reference)`}, with ${fmtNumber(s.farmersInProgram)} farmers in the program.`,
      ].join(' ');
      Promise.resolve(bridge.updateModelContext(summary)).catch(() => {});
    }

    block.dispatchEvent(new CustomEvent('living-wage:selected', { bubbles: true, detail: toolResult }));
    return toolResult;
  }

  const search = (query, opts = {}) => {
    const q = String(query ?? '').trim();
    if (!q) return null;
    return select(q, { ...opts, query: q });
  };

  /* --- events ------------------------------------------------------ */
  input.addEventListener('input', () => openList(input.value));
  input.addEventListener('focus', () => { if (!input.value) openList(''); });
  input.addEventListener('blur', () => setTimeout(closeList, 120));
  input.addEventListener('keydown', (e) => {
    const open = !listbox.hidden;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) openList(input.value);
      setActive(Math.min(active + 1, matches.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (open) setActive(Math.max(active - 1, 0));
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        closeList();
      } else {
        input.value = '';
      }
    } else if (e.key === 'Enter' && open && active >= 0) {
      e.preventDefault();
      const loc = matches[active];
      closeList();
      select(loc, { source: 'user', query: input.value });
    }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    closeList();
    if (!input.value.trim()) {
      status.textContent = 'Type a country or region first.';
      input.focus();
      return;
    }
    search(input.value, { source: 'user' });
  });
  chipButtons.forEach((chip, id) => {
    chip.addEventListener('click', () => {
      const loc = locations.find((l) => l.id === id);
      select(loc, { source: 'user' });
    });
  });

  return {
    select, search, dataset, get current() { return current; },
  };
}

/* ------------------------------------------------------------------ */
/* LLM-app bridge wiring                                               */
/* ------------------------------------------------------------------ */

export function connectBridge(block, bridge, explorer) {
  let lastRequested = '';
  const request = (value, source) => {
    const origin = String(value || '').trim();
    if (!origin || origin.toLowerCase() === lastRequested.toLowerCase()) return;
    lastRequested = origin;
    explorer.search(origin, { source, focus: false });
  };

  const fromInput = (payload) => request(extractOrigin(payload, { singleText: true }), 'input');
  const fromResult = (payload) => request(extractOrigin(payload), 'result');

  // 1. MCP Apps tool input / result
  Promise.resolve(bridge.toolInput).then(fromInput).catch(() => {});
  Promise.resolve(bridge.toolResult).then(fromResult).catch(() => {});
  if (typeof bridge.onToolResult === 'function') {
    try { bridge.onToolResult(fromResult); } catch (e) { /* host without streaming results */ }
  }

  // 2. ChatGPT: a widget-only action passes its arguments as the tool input
  const openai = window.openai || null;
  if (openai) {
    fromInput(openai.toolInput);
    fromResult(openai.toolOutput);
  }
  window.addEventListener('openai:set_globals', (e) => {
    const globals = e?.detail?.globals || {};
    if ('toolInput' in globals) fromInput(globals.toolInput);
    if ('toolOutput' in globals) fromResult(globals.toolOutput);
  });

  // 3. Preview mode opens on the first origin
  if (bridge.hostContext?.preview && !explorer.current && explorer.dataset?.locations?.length) {
    explorer.select(explorer.dataset.locations[0], { source: 'preview', focus: false });
  }

  // Size reporting (no postMessage to the parent: the bridge owns that channel)
  if (typeof bridge.reportSize === 'function') {
    const report = () => bridge.reportSize(
      Math.ceil(block.offsetWidth),
      Math.ceil(block.offsetHeight),
    );
    report();
    if (typeof ResizeObserver === 'function') {
      let timer;
      new ResizeObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(report, 100);
      }).observe(block);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Block entry point                                                   */
/* ------------------------------------------------------------------ */

/**
 * The origin references authored in the block: one per row (a link, or the
 * path or id as text). Multiple links in a row each count.
 * @param {Element} block
 * @returns {string[]}
 */
export function readOriginRefs(block) {
  const refs = [];
  [...block.children].forEach((row) => {
    const links = [...row.querySelectorAll('a[href]')];
    if (links.length) {
      links.forEach((a) => refs.push(a.getAttribute('href')));
      return;
    }
    const text = row.textContent.trim();
    if (text) text.split(/[\s,]+/).filter(Boolean).forEach((t) => refs.push(t));
  });
  return refs;
}

const api = {
  render: (target, options = {}) => render(target, options),
  getData: (options = {}) => loadDataset(options),
  getLocations: async (options = {}) => (await loadDataset(options)).locations,
};
if (typeof window !== 'undefined') window.FrescopaLivingWage = api;

/**
 * @param {Element} block
 * @param {object} [bridge] LLM-app bridge (from aem-embed)
 */
export default async function decorate(block, bridge) {
  const isFirst = !document.querySelector('.living-wage[data-living-wage-ready]');
  block.dataset.livingWageReady = 'true';

  // authored origin references; an empty block lists every published origin
  const refs = readOriginRefs(block);
  const explorer = await render(block, { bridge, ...(refs.length ? { paths: refs } : {}) });
  if (!explorer.dataset) return;

  if (bridge) {
    connectBridge(block, bridge, explorer);
    return;
  }

  const location = isFirst ? new URLSearchParams(window.location.search).get('location') : null;
  if (location) explorer.search(location, { source: 'url', focus: false });
}
