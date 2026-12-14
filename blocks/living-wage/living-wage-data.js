/**
 * Fréscopa Living Wage — data layer.
 *
 * DOM-free and dependency-free, so the same code serves the on-page block,
 * the embeddable widget (window.FrescopaLivingWage) and the
 * `get_frescopa_living_wage` LLM tool resolver (browser or Node 18+).
 *
 * No figures live in this file. The data is author-editable structured content
 * in Document Authoring: one `living-wage-origin` entry per origin plus one
 * `living-wage-settings` entry, all in /living-wage-origins/. The
 * /living-wage-origins-index.json query index lists the entries; each entry is
 * read as JSON from the structured content delivery service.
 */

/**
 * @typedef {Object} LivingWage
 * @property {number} monthlyUsd Living-wage benchmark, USD per month
 * @property {boolean} verified False while the figure is an approximation
 * @property {string} source Where the benchmark comes from
 */

/**
 * @typedef {Object} FrescopaSourcing
 * @property {number} annualGreenCoffeeKg Green coffee bought per year, kg
 * @property {number} pricePaidUsdPerKg Price Fréscopa pays, USD/kg
 * @property {number} marketReferenceUsdPerKg Market reference price, USD/kg
 * @property {number} premiumPct Premium over the market reference, %
 * @property {number} farmersInProgram Farmers in the living-wage program
 * @property {number} pctTracedToFarm Share of volume traced to farm, %
 */

/**
 * @typedef {Object} LivingWageLocation
 * @property {string} id Stable slug, e.g. "colombia-huila"
 * @property {string} country
 * @property {string} region
 * @property {LivingWage} livingWage
 * @property {FrescopaSourcing} frescopaSourcing
 * @property {string[]} benefits
 */

/**
 * @typedef {Object} LivingWageDataset
 * @property {Object} meta benchmarkStandard, alignedTo, currency, lastUpdated, ...
 * @property {LivingWageLocation[]} locations
 * @property {{unknownLocationMessage: string}} fallback
 */

/** Structured content delivery service (CORS-enabled). */
export const SC_DELIVERY_URL = 'https://da-sc.adobeaem.workers.dev';

/** Where the entries live, and the index that lists them (see helix-query.yaml). */
export const ORIGINS_FOLDER = '/living-wage-origins';
export const ORIGINS_INDEX = '/living-wage-origins-index.json';
export const SETTINGS_PATH = `${ORIGINS_FOLDER}/settings`;

/** Used when the code isn't served from an aem.page / aem.live host (e.g. localhost). */
const DEFAULT_SITE = { org: 'chis-adobe', site: 'frescopa' };

/** Standalone widget page (iframe target), resolved next to the code. */
export const EMBED_URL = new URL('./embed.html', import.meta.url).href;

const DEFAULT_META = {
  benchmarkStandard: 'Anker Methodology / Global Living Wage Coalition (GLWC)',
  alignedTo: 'ILO living-wage definition',
  currency: 'USD',
};

const cache = new Map();

/**
 * Works out which site and tier to read, from where this code is served:
 * `<branch>--<site>--<org>.aem.page` reads preview, `.aem.live` and other hosts read live,
 * localhost reads preview of the default site.
 * @param {{org?: string, site?: string, env?: 'preview'|'live'}} [overrides]
 * @returns {{org: string, site: string, env: string, siteUrl: string}}
 */
export function resolveSource(overrides = {}) {
  const { hostname, origin } = new URL(import.meta.url);
  const eds = hostname.match(/^[a-z0-9-]+--([a-z0-9-]+)--([a-z0-9-]+)\.aem\.(page|live)$/i);
  const local = /^(localhost|127\.0\.0\.1)$/.test(hostname) || !/^https?:/.test(origin);
  const org = overrides.org || (eds ? eds[2] : DEFAULT_SITE.org);
  const site = overrides.site || (eds ? eds[1] : DEFAULT_SITE.site);
  let env = 'live';
  if (eds) env = eds[3] === 'page' ? 'preview' : 'live';
  else if (local) env = 'preview';
  if (overrides.env) ({ env } = overrides);
  // read the index from the same host as the code, unless that host isn't an EDS site
  const siteUrl = eds && !overrides.org && !overrides.site
    ? origin
    : `https://main--${site}--${org}.aem.${env === 'preview' ? 'page' : 'live'}`;
  return {
    org, site, env, siteUrl,
  };
}

async function fetchJson(url) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`${resp.status} ${url}`);
  return resp.json();
}

/**
 * Reads all living-wage structured content entries into the raw dataset shape.
 * @param {{org?: string, site?: string, env?: string}} [overrides]
 * @returns {Promise<Object>} { meta, locations, fallback }
 */
export async function fetchStructuredContent(overrides = {}) {
  const src = resolveSource(overrides);
  const entryUrl = (path) => `${SC_DELIVERY_URL}/${src.env}/${src.org}/${src.site}${path}`;
  const index = await fetchJson(`${src.siteUrl}${ORIGINS_INDEX}`);
  const paths = (index.data || [])
    .map((row) => row.path)
    .filter((path) => path && path.startsWith(`${ORIGINS_FOLDER}/`) && path !== SETTINGS_PATH);

  const [settings, ...entries] = await Promise.all([
    fetchJson(entryUrl(SETTINGS_PATH)).catch(() => null),
    ...paths.map((path) => fetchJson(entryUrl(path))
      .then((doc) => ({ path, doc }))
      .catch(() => null)),
  ]);

  const locations = entries
    .filter((e) => e?.doc?.metadata?.schemaName === 'living-wage-origin' && e.doc.data)
    .map(({ path, doc }) => ({ ...doc.data, id: path.split('/').pop() }))
    .sort((a, b) => (a.displayOrder ?? 9999) - (b.displayOrder ?? 9999)
      || String(a.country).localeCompare(String(b.country)));

  const s = settings?.data || {};
  return {
    meta: {
      ...(s.benchmarkStandard && { benchmarkStandard: s.benchmarkStandard }),
      ...(s.alignedTo && { alignedTo: s.alignedTo }),
      ...(s.currency && { currency: s.currency }),
      ...(s.lastUpdated && { lastUpdated: s.lastUpdated }),
      ...(s.dataStatus && { dataStatus: s.dataStatus }),
    },
    locations,
    ...(s.unknownLocationMessage && {
      fallback: { unknownLocationMessage: s.unknownLocationMessage },
    }),
  };
}

/**
 * Lower-cases and strips accents so "dak lak" matches "Đắk Lắk".
 * @param {string} value
 * @returns {string}
 */
export function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Turns "Colombia" + "Huila (rural coffee zone)" into "colombia-huila".
 * @param {string} country
 * @param {string} region
 * @returns {string}
 */
export function slugify(country, region = '') {
  const regionName = String(region).replace(/\(.*?\)/g, '');
  return normalizeText(`${country} ${regionName}`)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function toNumber(value) {
  if (typeof value === 'number') return value;
  const n = parseFloat(String(value ?? '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function toBoolean(value) {
  if (typeof value === 'boolean') return value;
  return /^(true|yes|y|1|verified)$/i.test(String(value ?? '').trim());
}

/**
 * Coerces one record to the canonical schema (numbers as numbers, etc.).
 * @param {Object} raw
 * @returns {LivingWageLocation|null}
 */
export function normalizeLocation(raw) {
  if (!raw || !raw.country) return null;
  const lw = raw.livingWage || {};
  const fs = raw.frescopaSourcing || {};
  const pricePaid = toNumber(fs.pricePaidUsdPerKg);
  const market = toNumber(fs.marketReferenceUsdPerKg);
  let premiumPct = toNumber(fs.premiumPct);
  if (premiumPct === null && pricePaid && market) {
    premiumPct = Math.round(((pricePaid - market) / market) * 100);
  }
  return {
    id: raw.id || slugify(raw.country, raw.region),
    country: String(raw.country).trim(),
    region: String(raw.region || '').trim(),
    livingWage: {
      monthlyUsd: toNumber(lw.monthlyUsd),
      verified: toBoolean(lw.verified),
      source: String(lw.source || '').trim(),
    },
    frescopaSourcing: {
      annualGreenCoffeeKg: toNumber(fs.annualGreenCoffeeKg),
      pricePaidUsdPerKg: pricePaid,
      marketReferenceUsdPerKg: market,
      premiumPct,
      farmersInProgram: toNumber(fs.farmersInProgram),
      pctTracedToFarm: toNumber(fs.pctTracedToFarm),
    },
    benefits: (Array.isArray(raw.benefits) ? raw.benefits : [])
      .map((b) => String(b).trim())
      .filter(Boolean),
  };
}

/**
 * Default "unknown location" copy, built from the available origins.
 * @param {LivingWageLocation[]} locations
 * @returns {string}
 */
export function defaultFallbackMessage(locations) {
  const names = [...new Set(locations.map((l) => l.country))];
  const list = names.length > 1
    ? `${names.slice(0, -1).join(', ')}, or ${names[names.length - 1]}`
    : names.join('');
  return `We don't source coffee from that location yet. Try one of our origins: ${list}.`;
}

/**
 * Validates and normalizes a whole dataset.
 * @param {Object} raw
 * @returns {LivingWageDataset|null} null when it holds no usable locations
 */
export function normalizeDataset(raw) {
  const locations = (raw?.locations || []).map(normalizeLocation).filter(Boolean);
  if (!locations.length) return null;
  return {
    meta: { ...DEFAULT_META, ...(raw.meta || {}) },
    locations,
    fallback: {
      unknownLocationMessage: raw.fallback?.unknownLocationMessage
        || defaultFallbackMessage(locations),
    },
  };
}

/**
 * Loads and normalizes the dataset (cached per source).
 * By default reads the structured content entries; pass `dataUrl` to read a JSON
 * file in the canonical schema ({ meta, locations, fallback }) instead.
 * @param {{dataUrl?: string, org?: string, site?: string, env?: string}} [options]
 * @returns {Promise<LivingWageDataset|null>} null if unavailable or empty
 */
export async function loadDataset(options = {}) {
  const key = JSON.stringify(options);
  if (!cache.has(key)) {
    cache.set(key, (async () => {
      try {
        const raw = options.dataUrl
          ? await fetchJson(options.dataUrl)
          : await fetchStructuredContent(options);
        return normalizeDataset(raw);
      } catch (e) {
        return null;
      }
    })());
  }
  return cache.get(key);
}

/**
 * All origins matching a query: case- and accent-insensitive, partial match
 * on country, region or id. Best matches first.
 * @param {LivingWageDataset} dataset
 * @param {string} query
 * @returns {LivingWageLocation[]}
 */
export function findLocations(dataset, query) {
  const q = normalizeText(query);
  if (!dataset || !q) return [];
  const scored = dataset.locations.map((loc) => {
    const fields = [loc.id, loc.country, loc.region.replace(/\(.*?\)/g, '')].map(normalizeText);
    let score = 0;
    if (fields.some((f) => f === q)) score = 3;
    else if (fields.some((f) => f.startsWith(q))) score = 2;
    else if (fields.some((f) => f.includes(q))
      || fields.some((f) => f.length > 2 && q.includes(f))) score = 1;
    return { loc, score };
  });
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((s) => s.loc);
}

/**
 * The single best-matching origin, or null.
 * @param {LivingWageDataset} dataset
 * @param {string} query
 * @returns {LivingWageLocation|null}
 */
export function resolveLocation(dataset, query) {
  return findLocations(dataset, query)[0] || null;
}

/**
 * Response shape of the `get_frescopa_living_wage` tool
 * (see /data/get_frescopa_living_wage.tool.json).
 * @param {LivingWageDataset|null} dataset
 * @param {string} query
 * @returns {Object}
 */
export function toToolResult(dataset, query) {
  if (!dataset) {
    return {
      found: false,
      query,
      message: 'Living-wage data is currently unavailable.',
      availableOrigins: [],
    };
  }
  const availableOrigins = dataset.locations
    .map(({ id, country, region }) => ({ id, country, region }));
  const loc = resolveLocation(dataset, query);
  if (!loc) {
    return {
      found: false, query, message: dataset.fallback.unknownLocationMessage, availableOrigins,
    };
  }
  const { meta } = dataset;
  const fs = loc.frescopaSourcing;
  const widget = new URL(EMBED_URL);
  widget.searchParams.set('location', loc.id);
  return {
    found: true,
    query,
    location: { id: loc.id, country: loc.country, region: loc.region },
    livingWage: {
      monthlyUsd: loc.livingWage.monthlyUsd,
      currency: meta.currency,
      benchmarkStandard: meta.benchmarkStandard,
      alignedTo: meta.alignedTo,
      source: loc.livingWage.source,
      verified: loc.livingWage.verified,
    },
    frescopaSourcing: {
      ...fs,
      annualGreenCoffeeTonnes: fs.annualGreenCoffeeKg === null
        ? null : fs.annualGreenCoffeeKg / 1000,
    },
    benefits: loc.benefits,
    dataStatus: meta.dataStatus || null,
    lastUpdated: meta.lastUpdated || null,
    widgetUrl: widget.href,
  };
}
