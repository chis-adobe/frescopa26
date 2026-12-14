/**
 * Fréscopa Living Wage — data layer.
 *
 * DOM-free and dependency-free, so the same code serves the on-page block,
 * the embeddable widget (window.FrescopaLivingWage) and the
 * `get_frescopa_living_wage` LLM tool resolver (browser or Node 18+).
 *
 * No figures live in this file: every value is read from the dataset
 * (/data/living-wage.json) or from the authored block table.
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

/** Dataset location, resolved next to the code so it also works cross-origin. */
export const DEFAULT_DATA_URL = new URL('../../data/living-wage.json', import.meta.url).href;

/** Standalone widget page (iframe target), resolved next to the code. */
export const EMBED_URL = new URL('./embed.html', import.meta.url).href;

const DEFAULT_META = {
  benchmarkStandard: 'Anker Methodology / Global Living Wage Coalition (GLWC)',
  alignedTo: 'ILO living-wage definition',
  currency: 'USD',
};

const cache = new Map();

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
 * Fetches and normalizes the dataset (cached per URL).
 * @param {string} [url]
 * @returns {Promise<LivingWageDataset|null>} null if unavailable or empty
 */
export async function loadDataset(url = DEFAULT_DATA_URL) {
  if (!cache.has(url)) {
    cache.set(url, (async () => {
      try {
        const resp = await fetch(url);
        if (!resp.ok) return null;
        return normalizeDataset(await resp.json());
      } catch (e) {
        return null;
      }
    })());
  }
  return cache.get(url);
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
