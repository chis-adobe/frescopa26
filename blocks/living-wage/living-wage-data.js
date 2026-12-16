/*
 * Fréscopa living-wage data layer.
 *
 * DOM-free: runs in browsers and in Node 18+ (global fetch), so an LLM tool
 * backend can import it and return exactly what the widget shows.
 *
 * Data lives only in Document Authoring as structured content entries:
 *   /living-wage-origins/<id>      one `living-wage-origin` document per origin
 *   /living-wage-origins/settings  one `living-wage-settings` document
 * The entries are listed by the `living-wage-origins` index
 * (/living-wage-origins-index.json) and each one is read as JSON from the
 * structured content delivery service. No figures are kept in code.
 */

/** The site whose Document Authoring holds the entries. Never derived from the code host. */
export const DATA_SITE = Object.freeze({ org: 'chis-adobe', site: 'frescopa' });

export const DELIVERY_BASE = 'https://da-sc.adobeaem.workers.dev';
export const ENTRIES_FOLDER = 'living-wage-origins';
export const SETTINGS_ID = 'settings';
export const INDEX_PATH = '/living-wage-origins-index.json';
export const WIDGET_PATH = '/widgets/living-wage';
export const BRAND = 'Fréscopa';

/**
 * Picks the tier from the host serving the code: *.aem.page and localhost read
 * preview, everything else reads live.
 * @param {string} [hostname]
 * @returns {'preview'|'live'}
 */
export function resolveEnv(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.aem.page')) return 'preview';
  return 'live';
}

function codeHostname() {
  try {
    return new URL(import.meta.url).hostname;
  } catch (e) {
    return '';
  }
}

/**
 * Resolves every URL the data layer reads from.
 * @param {{org?: string, site?: string, env?: 'preview'|'live', hostname?: string}} [options]
 */
export function resolveSource(options = {}) {
  const org = options.org || DATA_SITE.org;
  const site = options.site || DATA_SITE.site;
  const env = options.env === 'preview' || options.env === 'live'
    ? options.env
    : resolveEnv(options.hostname ?? codeHostname());
  const siteHost = `https://main--${site}--${org}.aem.${env === 'preview' ? 'page' : 'live'}`;
  const entryPathUrl = (path) => `${DELIVERY_BASE}/${env}/${org}/${site}${path}`;
  const entryUrl = (id) => entryPathUrl(`/${ENTRIES_FOLDER}/${encodeURIComponent(id)}`);
  return {
    org,
    site,
    env,
    siteHost,
    indexUrl: `${siteHost}${INDEX_PATH}`,
    entryUrl,
    entryPathUrl,
    settingsUrl: entryUrl(SETTINGS_ID),
    widgetPageUrl: `${siteHost}${WIDGET_PATH}`,
  };
}

/* ------------------------------------------------------------------ */
/* Normalization                                                       */
/* ------------------------------------------------------------------ */

const isBlank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

function toNumber(v) {
  if (isBlank(v)) return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.+-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function toBoolean(v) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') return ['true', 'yes', '1', 'on'].includes(v.trim().toLowerCase());
  return v === 1;
}

const toText = (v) => (isBlank(v) ? '' : String(v).trim());

function toList(v) {
  if (Array.isArray(v)) return v.map(toText).filter(Boolean);
  if (isBlank(v)) return [];
  return [toText(v)];
}

/** Unwraps a delivered document (`{ metadata, data }`) to its data. */
function unwrap(json) {
  if (json && typeof json === 'object' && json.data && typeof json.data === 'object' && !Array.isArray(json.data)) {
    return json.data;
  }
  return json || {};
}

/**
 * Premium paid over the market reference, in percent. Uses the authored value
 * when there is one, otherwise calculates it from the two prices.
 */
export function premiumPct(sourcing = {}) {
  const authored = toNumber(sourcing.premiumPct);
  if (authored !== null) return authored;
  const paid = toNumber(sourcing.pricePaidUsdPerKg);
  const market = toNumber(sourcing.marketReferenceUsdPerKg);
  if (paid === null || market === null || market <= 0) return null;
  return Math.round(((paid - market) / market) * 100);
}

/**
 * Normalizes one `living-wage-origin` entry to the canonical location shape.
 * @param {object} json the delivered entry (or its `data`)
 * @param {string} id the entry's file name
 */
export function normalizeLocation(json, id) {
  const d = unwrap(json);
  const lw = d.livingWage || {};
  const src = d.frescopaSourcing || {};
  const sourcing = {
    annualGreenCoffeeKg: toNumber(src.annualGreenCoffeeKg),
    pricePaidUsdPerKg: toNumber(src.pricePaidUsdPerKg),
    marketReferenceUsdPerKg: toNumber(src.marketReferenceUsdPerKg),
    premiumPct: null,
    farmersInProgram: toNumber(src.farmersInProgram),
    pctTracedToFarm: toNumber(src.pctTracedToFarm),
  };
  sourcing.premiumPct = premiumPct(src);
  return {
    id: toText(id || d.id),
    country: toText(d.country),
    region: toText(d.region),
    displayOrder: toNumber(d.displayOrder),
    livingWage: {
      monthlyUsd: toNumber(lw.monthlyUsd),
      verified: toBoolean(lw.verified),
      source: toText(lw.source),
    },
    frescopaSourcing: sourcing,
    benefits: toList(d.benefits),
  };
}

function listCountries(locations) {
  const countries = [...new Set(locations.map((l) => l.country).filter(Boolean))];
  if (countries.length <= 1) return countries.join('');
  if (countries.length === 2) return countries.join(' or ');
  return `${countries.slice(0, -1).join(', ')}, or ${countries[countries.length - 1]}`;
}

/** Builds an unknown-location message from the available countries. */
export function buildFallbackMessage(locations = []) {
  const list = listCountries(locations);
  return list
    ? `We don't source coffee from that location yet. Try one of our origins: ${list}.`
    : "We don't source coffee from that location yet.";
}

/**
 * Turns an authored reference to an origin entry into a site path such as
 * `/living-wage-origins/colombia-huila`. Accepts site URLs (aem.page / aem.live
 * / localhost), relative paths, Document Authoring URLs (da.live edit or form
 * links, admin.da.live source URLs), delivery service URLs, and a bare id.
 * @param {string} ref
 * @returns {string} the path, or '' when the reference isn't usable
 */
export function toEntryPath(ref) {
  let value = String(ref ?? '').trim();
  if (!value) return '';
  let path;
  try {
    const url = new URL(value, 'https://placeholder.invalid');
    const host = url.hostname;
    if (/(^|\.)da\.live$/.test(host) && url.hash.startsWith('#/')) {
      // https://da.live/edit#/org/site/path, https://da.live/form#/org/site/path
      path = url.hash.slice(1).split('/').slice(3).join('/');
    } else if (host === 'admin.da.live') {
      // https://admin.da.live/source/org/site/path.html
      path = url.pathname.split('/').slice(4).join('/');
    } else if (host === new URL(DELIVERY_BASE).hostname) {
      // https://da-sc.adobeaem.workers.dev/<env>/org/site/path
      path = url.pathname.split('/').slice(4).join('/');
    } else if (host === 'placeholder.invalid' && !value.startsWith('/') && !value.includes('/')) {
      // bare id, e.g. "colombia-huila"
      path = `${ENTRIES_FOLDER}/${value}`;
    } else {
      path = url.pathname;
    }
    value = decodeURIComponent(path);
  } catch (e) {
    return '';
  }
  const segments = value.split('/').filter(Boolean);
  if (!segments.length || segments.some((seg) => seg === '..' || seg === '.')) return '';
  segments[segments.length - 1] = segments[segments.length - 1]
    .replace(/(\.plain)?\.(html|json|md)$/i, '');
  return `/${segments.join('/')}`;
}

function sortLocations(locations) {
  return [...locations].sort((a, b) => {
    const ao = a.displayOrder ?? Number.MAX_SAFE_INTEGER;
    const bo = b.displayOrder ?? Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    return a.country.localeCompare(b.country);
  });
}

/**
 * Normalizes a dataset in the canonical shape `{ meta, locations, fallback }`
 * (or entries plus settings) so the rest of the code can rely on it.
 */
export function normalizeDataset({
  meta = {}, locations = [], fallback = {}, keepOrder = false,
} = {}) {
  // normalizeLocation is idempotent, so already-normalized locations pass through
  const normalized = locations
    .filter(Boolean)
    .map((l) => normalizeLocation(l, l.id))
    .filter((l) => l.id && l.country);
  const locs = keepOrder ? normalized : sortLocations(normalized);
  const m = unwrap(meta);
  return {
    meta: {
      brand: toText(m.brand) || BRAND,
      benchmarkStandard: toText(m.benchmarkStandard),
      alignedTo: toText(m.alignedTo),
      currency: toText(m.currency) || 'USD',
      dataStatus: toText(m.dataStatus),
      lastUpdated: toText(m.lastUpdated),
    },
    locations: locs,
    fallback: {
      unknownLocationMessage: toText(fallback.unknownLocationMessage || m.unknownLocationMessage)
        || buildFallbackMessage(locs),
    },
  };
}

/* ------------------------------------------------------------------ */
/* Loading                                                             */
/* ------------------------------------------------------------------ */

async function fetchJson(fetchFn, url) {
  const resp = await fetchFn(url, { headers: { accept: 'application/json' } });
  if (!resp.ok) throw new Error(`${resp.status} ${url}`);
  return resp.json();
}

const idFromPath = (path) => {
  const last = String(path || '').split('/').filter(Boolean).pop() || '';
  return last.replace(/\.[a-z]+$/i, '');
};

const cache = new Map();

/**
 * Loads the dataset: the settings entry plus either the referenced origin
 * entries (`paths`) or every origin in the index, fetched in parallel.
 * @param {{org?: string, site?: string, env?: 'preview'|'live', hostname?: string,
 *   paths?: string[], dataUrl?: string, fetch?: Function, noCache?: boolean}} [options]
 *   `paths` lists the origin entries to include (see toEntryPath), in display
 *   order; without it every published origin in the index is included.
 *   `dataUrl` reads a JSON file in the canonical shape instead of the entries.
 * @returns {Promise<{meta: object, locations: object[], fallback: object}>}
 */
export async function loadDataset(options = {}) {
  // eslint-disable-next-line no-undef
  const fetchFn = options.fetch || globalThis.fetch.bind(globalThis);
  const source = resolveSource(options);
  const paths = [...new Set((options.paths || []).map(toEntryPath).filter(Boolean))]
    .filter((path) => idFromPath(path) !== SETTINGS_ID);
  const key = options.dataUrl
    || `${source.org}/${source.site}/${source.env}${paths.length ? `:${paths.join(',')}` : ''}`;
  if (!options.noCache && cache.has(key)) return cache.get(key);

  const promise = (async () => {
    if (options.dataUrl) {
      return normalizeDataset(await fetchJson(fetchFn, options.dataUrl));
    }
    if (paths.length) {
      const [settings, ...entries] = await Promise.all([
        fetchJson(fetchFn, source.settingsUrl).catch(() => ({})),
        ...paths.map((path) => fetchJson(fetchFn, source.entryPathUrl(path))
          .then((json) => normalizeLocation(json, idFromPath(path)))
          .catch(() => {
            // eslint-disable-next-line no-console
            console.warn(`[living-wage] origin entry not found or not published: ${path}`);
            return null;
          })),
      ]);
      const locations = entries.filter(Boolean);
      if (!locations.length) throw new Error('None of the referenced origin entries could be loaded');
      return normalizeDataset({
        meta: unwrap(settings),
        locations,
        keepOrder: true,
        // the authored message names every origin, so list only the referenced ones
        fallback: { unknownLocationMessage: buildFallbackMessage(locations) },
      });
    }
    const index = await fetchJson(fetchFn, `${source.indexUrl}?limit=1000`);
    const ids = (index.data || [])
      .map((row) => idFromPath(row.path))
      .filter((id) => id && id !== SETTINGS_ID);
    const [settings, ...entries] = await Promise.all([
      fetchJson(fetchFn, source.settingsUrl).catch(() => ({})),
      ...ids.map((id) => fetchJson(fetchFn, source.entryUrl(id))
        .then((json) => normalizeLocation(json, id))
        .catch(() => null)),
    ]);
    const meta = unwrap(settings);
    return normalizeDataset({
      meta,
      locations: entries.filter(Boolean),
      fallback: { unknownLocationMessage: meta.unknownLocationMessage },
    });
  })();

  cache.set(key, promise);
  promise.catch(() => cache.delete(key));
  return promise;
}

/* ------------------------------------------------------------------ */
/* Matching                                                            */
/* ------------------------------------------------------------------ */

/** Lower-cases, strips accents (including Đ/đ) and punctuation. */
export function normalizeText(value) {
  return String(value ?? '')
    .replace(/[Đđ]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** The region without its "(rural coffee zone)" qualifier. */
export const regionName = (region) => String(region || '').replace(/\s*\(.*?\)\s*/g, ' ').trim();

function scoreLocation(location, needle) {
  const fields = [location.id, location.country, regionName(location.region), location.region]
    .map(normalizeText)
    .filter(Boolean);
  if (fields.some((f) => f === needle)) return 100;
  if (fields.some((f) => f.startsWith(needle))) return 80;
  if (fields.some((f) => f.split(' ').some((w) => w.startsWith(needle)))) return 70;
  if (fields.some((f) => f.includes(needle))) return 60;
  const words = new Set(fields.join(' ').split(' '));
  const tokens = needle.split(' ');
  if (tokens.every((t) => [...words].some((w) => w.startsWith(t)))) return 40;
  const core = [normalizeText(location.country), normalizeText(regionName(location.region))]
    .filter((f) => f.length >= 3);
  if (core.some((f) => ` ${needle} `.includes(` ${f} `))) return 30;
  return 0;
}

/**
 * Locations matching a query, best match first. Case- and accent-insensitive,
 * partial, against country, region and id.
 */
export function searchLocations(dataset, query) {
  const needle = normalizeText(query);
  if (!needle || !dataset?.locations) return [];
  return dataset.locations
    .map((location, i) => ({ location, i, score: scoreLocation(location, needle) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((r) => r.location);
}

/** The best matching location, or null. */
export function findLocation(dataset, query) {
  return searchLocations(dataset, query)[0] || null;
}

/* ------------------------------------------------------------------ */
/* Tool result                                                         */
/* ------------------------------------------------------------------ */

/**
 * The tool result for a location (object) or a query (string).
 * @returns {object} found: `{ found, query, location, livingWage, frescopaSourcing,
 *   benefits, dataStatus, lastUpdated, widgetUrl }`;
 *   not found: `{ found: false, message, availableOrigins }`
 */
export function toToolResult(dataset, location, options = {}) {
  const query = typeof location === 'string' ? location : (options.query ?? location?.id ?? '');
  const match = typeof location === 'string' ? findLocation(dataset, location) : location;
  if (!match) {
    return {
      found: false,
      query,
      message: dataset?.fallback?.unknownLocationMessage
        || buildFallbackMessage(dataset?.locations),
      availableOrigins: (dataset?.locations || []).map((l) => ({
        id: l.id,
        country: l.country,
        region: l.region,
      })),
    };
  }
  const { widgetPageUrl } = resolveSource(options);
  const kg = match.frescopaSourcing.annualGreenCoffeeKg;
  return {
    found: true,
    query,
    location: { id: match.id, country: match.country, region: match.region },
    livingWage: {
      ...match.livingWage,
      benchmarkStandard: dataset.meta.benchmarkStandard,
      alignedTo: dataset.meta.alignedTo,
      currency: dataset.meta.currency,
    },
    frescopaSourcing: {
      ...match.frescopaSourcing,
      annualGreenCoffeeTonnes: kg === null ? null : Math.round(kg / 100) / 10,
    },
    benefits: [...match.benefits],
    dataStatus: dataset.meta.dataStatus,
    lastUpdated: dataset.meta.lastUpdated,
    widgetUrl: `${widgetPageUrl}?location=${encodeURIComponent(match.id)}`,
  };
}

/** Resolves a query end to end: loads the data, then returns the tool result. */
export async function getLivingWage(query, options = {}) {
  const dataset = await loadDataset(options);
  return toToolResult(dataset, String(query ?? ''), options);
}
