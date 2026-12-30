import { AQI_BANDS } from './aqi';
import { WIND_SEEDS } from './windSeeds';
import { buildNationalSeries } from '../lib/national';
import type {
  AtlasData,
  BandId,
  City,
  CitySeries,
  DataOrigin,
  Fire,
  Meta,
  SeriesKey,
} from './types';

export interface LoadedData {
  data: AtlasData;
  origin: DataOrigin;
  warning?: string;
}

const HOUR_MS = 3600 * 1000;
const PAST_HOURS = 48;
const FUTURE_HOURS = 72;
const SERIES_KEYS: SeriesKey[] = [
  'pm25',
  'pm10',
  'no2',
  'so2',
  'o3',
  'co',
  'co2Ppm',
  'ch4',
  'aod',
  'dust',
  'temp',
  'humidity',
  'windSpeed',
  'windDir',
  'rain',
  'low',
  'high',
];
const UNITS: Record<string, string> = {
  pm25: 'µg/m³',
  pm10: 'µg/m³',
  no2: 'µg/m³',
  so2: 'µg/m³',
  o3: 'µg/m³',
  co: 'µg/m³',
  temp: '°C',
  humidity: '%',
  windSpeed: 'm/s',
  windDir: '° from N',
  rain: 'mm',
};

function emptySeries(hourCount: number): CitySeries {
  const series = {} as CitySeries;
  for (const key of SERIES_KEYS) series[key] = new Array<number | null>(hourCount).fill(null);
  return series;
}

function hourFloorMs(ms: number): number {
  return Math.floor(ms / HOUR_MS) * HOUR_MS;
}

/* -------------------------------------------------------------------------- */
/*  Demo snapshot (default)                                                   */
/* -------------------------------------------------------------------------- */

async function loadDemo(): Promise<AtlasData> {
  const url = `${import.meta.env.BASE_URL}data/demo.json`;
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error(`Demo snapshot could not be loaded (HTTP ${response.status}).`);
  }
  const payload = (await response.json()) as AtlasData;
  if (!payload || !Array.isArray(payload.cities) || !Array.isArray(payload.fires) || !payload.meta?.hours) {
    throw new Error('Demo snapshot is malformed.');
  }
  // Snapshot v2 carries world cities for the globe; the India atlas, watchlist and search
  // stay India-only until that view consumes them.
  payload.cities = payload.cities.filter((city) => (city.scope ?? 'india') === 'india');
  // The engine writes the bands too; we keep the UI's palette authoritative.
  payload.meta.aqiBands = AQI_BANDS;
  return payload;
}

/* -------------------------------------------------------------------------- */
/*  Live Supabase adapter (anon key + RLS read-only)                          */
/* -------------------------------------------------------------------------- */

const PAGE_SIZE = 1000;

interface SupabaseConfig {
  url: string;
  key: string;
}

function authHeaders(config: SupabaseConfig): HeadersInit {
  return {
    apikey: config.key,
    Authorization: `Bearer ${config.key}`,
    Accept: 'application/json',
  };
}

interface RestRow {
  [key: string]: string | number | null;
}

async function fetchPaged(
  config: SupabaseConfig,
  table: string,
  params: URLSearchParams,
  signal?: AbortSignal,
): Promise<RestRow[]> {
  const rows: RestRow[] = [];
  let offset = 0;
  // PostgREST caps rows per request (1000 on Supabase); page until a short page.
  for (let page = 0; page < 40; page += 1) {
    const query = new URLSearchParams(params);
    query.set('limit', String(PAGE_SIZE));
    query.set('offset', String(offset));
    const response = await fetch(`${config.url.replace(/\/$/, '')}/rest/v1/${table}?${query.toString()}`, {
      headers: authHeaders(config),
      signal,
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Supabase ${table} query failed (HTTP ${response.status}): ${text.slice(0, 180)}`);
    }
    const batch = (await response.json()) as RestRow[];
    if (!Array.isArray(batch)) throw new Error(`Supabase ${table} returned an unexpected payload.`);
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    offset += batch.length;
  }
  return rows;
}

function num(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function bucketMs(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  const ms = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) ? hourFloorMs(ms) : null;
}

async function loadFromSupabase(config: SupabaseConfig, signal?: AbortSignal): Promise<AtlasData> {
  const nowMs = hourFloorMs(Date.now());
  const hourCount = PAST_HOURS + FUTURE_HOURS + 1;
  const nowIndex = PAST_HOURS;
  const startMs = nowMs - PAST_HOURS * HOUR_MS;
  const hours = Array.from({ length: hourCount }, (_, i) => new Date(startMs + i * HOUR_MS).toISOString());
  const startIso = hours[0];
  const nowIso = hours[nowIndex];
  const endIso = hours[hourCount - 1];

  const citiesQuery = new URLSearchParams({
    select: 'id,name,state,lat,lon',
    order: 'id.asc',
  });
  const obsQuery = new URLSearchParams({
    select: 'city_id,ts,pm25,pm10,no2,so2,o3,co,temp,humidity,wind_speed,wind_dir,rain',
    ts: `gte.${startIso}`,
    order: 'city_id.asc,ts.asc',
  });
  obsQuery.append('ts', `lte.${endIso}`);
  const fcstQuery = new URLSearchParams({
    select: 'city_id,issued_at,target_ts,pm25,low,high,model_version',
    order: 'city_id.asc,target_ts.asc,issued_at.asc',
  });
  fcstQuery.append('target_ts', `gte.${nowIso}`);
  fcstQuery.append('target_ts', `lte.${endIso}`);
  const firesQuery = new URLSearchParams({
    select: 'lat,lon,frp,confidence,satellite,acquired_at',
    order: 'acquired_at.asc,lat.asc,lon.asc',
  });
  firesQuery.append('acquired_at', `gte.${startIso}`);
  firesQuery.append('acquired_at', `lte.${nowIso}`);

  const [cityRows, obsRows, fcstRows, fireRows] = await Promise.all([
    fetchPaged(config, 'cities', citiesQuery, signal),
    fetchPaged(config, 'observations', obsQuery, signal),
    fetchPaged(config, 'forecasts', fcstQuery, signal),
    fetchPaged(config, 'fires', firesQuery, signal),
  ]);

  const hourIndex = new Map<number, number>();
  for (let i = 0; i < hourCount; i += 1) hourIndex.set(startMs + i * HOUR_MS, i);

  const cities: City[] = cityRows
    .filter((row) => typeof row.id === 'string')
    .map((row) => ({
      id: String(row.id),
      name: String(row.name ?? row.id),
      state: String(row.state ?? ''),
      lat: Number(row.lat),
      lon: Number(row.lon),
      series: emptySeries(hourCount),
      validationIssues: 0,
    }));
  const cityById = new Map(cities.map((c) => [c.id, c]));

  const obsColumns: Array<[string, SeriesKey]> = [
    ['pm25', 'pm25'],
    ['pm10', 'pm10'],
    ['no2', 'no2'],
    ['so2', 'so2'],
    ['o3', 'o3'],
    ['co', 'co'],
    ['temp', 'temp'],
    ['humidity', 'humidity'],
    ['wind_speed', 'windSpeed'],
    ['wind_dir', 'windDir'],
    ['rain', 'rain'],
  ];
  for (const row of obsRows) {
    const city = cityById.get(String(row.city_id));
    const idx = bucketMs(row.ts as string | number | null);
    if (!city || idx == null) continue;
    const i = hourIndex.get(idx);
    if (i == null) continue;
    for (const [column, key] of obsColumns) city.series[key][i] = num(row[column]);
  }

  // Keep only the latest issued_at batch for each city.
  const latestIssue = new Map<string, { issuedAt: number; rows: RestRow[] }>();
  for (const row of fcstRows) {
    const cityId = String(row.city_id);
    const issuedAt = bucketMs(row.issued_at as string | number | null);
    if (issuedAt == null) continue;
    const current = latestIssue.get(cityId);
    if (!current || issuedAt > current.issuedAt) {
      latestIssue.set(cityId, { issuedAt, rows: [row] });
    } else if (issuedAt === current.issuedAt) {
      current.rows.push(row);
    }
  }
  let modelVersion: string | null = null;
  for (const [cityId, batch] of latestIssue) {
    const city = cityById.get(cityId);
    if (!city) continue;
    for (const row of batch.rows) {
      const idx = bucketMs(row.target_ts as string | number | null);
      if (idx == null) continue;
      const i = hourIndex.get(idx);
      if (i == null) continue;
      const low = num(row.low);
      const high = num(row.high);
      const median = num(row.pm25);
      city.series.low[i] = low;
      city.series.high[i] = high;
      if (i > nowIndex && median != null && city.series.pm25[i] == null) {
        city.series.pm25[i] = median;
      }
      if (modelVersion == null && typeof row.model_version === 'string') modelVersion = row.model_version;
    }
  }

  const fires: Fire[] = fireRows
    .map((row) => ({
      lat: Number(row.lat),
      lon: Number(row.lon),
      frp: Number(row.frp ?? 0),
      confidence: String(row.confidence ?? 'nominal'),
      satellite: String(row.satellite ?? ''),
      acquiredAt: new Date(String(row.acquired_at)).toISOString(),
    }))
    .filter((f) => Number.isFinite(f.lat) && Number.isFinite(f.lon));

  const hasForecasts = latestIssue.size > 0;
  const generatedAt = new Date().toISOString();
  const national = buildNationalSeries(cities, nowIndex, hourCount);
  const provenance: Meta['provenance'] = {
    label: 'Live · Supabase read-only feed',
    isDemo: false,
    hasModelForecasts: hasForecasts,
    airQuality:
      'Hourly city values from the VAYU observations table, sourced from Open-Meteo (CAMS modelled fields) and optional OpenAQ station readings.',
    weather: 'Open-Meteo forecast fields stored alongside each hourly observation; wind speed in m/s.',
    fires:
      'NASA FIRMS VIIRS detections (low confidence removed) within the South Asia bounding box, last 48 hours.',
    forecastBand: hasForecasts
      ? `VAYU-LightGBM quantile forecast (${modelVersion ?? 'model'}): q50 median with q10–q90 band. Validated against held-out data before deployment.`
      : 'No trained forecast rows are available yet for this window. Future hours stay empty until the model is trained and published.',
    boundaries:
      'India boundary: DataMeet india-soi (Survey of India aligned, CC-BY-SA 4.0 / ODbL). Neighbours: Natural Earth 1:110m (public domain).',
  };
  const meta: Meta = {
    product: 'VAYU — India air & fire atlas',
    mode: 'live-supabase',
    dataSource: 'supabase',
    generatedAt,
    now: nowIso,
    nowIndex,
    hours,
    hourCount,
    pastHours: PAST_HOURS,
    futureHours: FUTURE_HOURS,
    timezone: 'Asia/Kolkata',
    units: UNITS,
    aqiBands: AQI_BANDS,
    aqiNote:
      'CPCB 24-hour PM2.5 concentration bands. The numeric AQI shown is the PM2.5 sub-index only, not the multi-pollutant national AQI.',
    provenance,
    sources: [
      {
        name: 'Open-Meteo Air Quality API',
        url: 'https://open-meteo.com/en/docs/air-quality-api',
        attribution: 'Air quality data by Open-Meteo.com (CAMS), CC BY 4.0',
        retrievedAt: generatedAt,
      },
      {
        name: 'Open-Meteo Weather API',
        url: 'https://open-meteo.com/en/docs',
        attribution: 'Weather data by Open-Meteo.com, CC BY 4.0',
        retrievedAt: generatedAt,
      },
      {
        name: 'NASA FIRMS VIIRS',
        url: 'https://firms.modaps.eosdis.nasa.gov/',
        attribution: 'NASA FIRMS / LANCE / EOSDIS; VIIRS 375 m active fire product',
        retrievedAt: generatedAt,
      },
      {
        name: 'DataMeet Maps',
        url: 'https://github.com/datameet/maps',
        attribution: 'Survey of India aligned boundary, CC-BY-SA 4.0 / ODbL',
        retrievedAt: generatedAt,
      },
      {
        name: 'Supabase',
        url: 'https://supabase.com/',
        attribution: 'Postgres + PostgREST, public read-only anon key under Row Level Security',
        retrievedAt: generatedAt,
      },
    ],
    limitations: [
      'City values are modelled grid estimates unless station readings are explicitly shown. They are not regulatory CPCB monitor values.',
      hasForecasts
        ? 'Forecast bands come from held-out-validated quantile LightGBM models; coverage and MAE by city are published with the model manifest.'
        : 'No trained forecast rows exist for this window; future hours are intentionally blank rather than fabricated.',
      'FIRMS VIIRS detects thermal anomalies (375 m pixels); it misses small fires, sees some industrial flare, and passes overhead only a few times a day.',
      'Back-trajectories are simplified kinematic paths from coarsely interpolated 10 m winds. They are a screening hint, never evidence of blame.',
      'The India boundary follows the Survey of India aligned DataMeet layer. Neighbouring outlines from Natural Earth are context only.',
    ],
  };

  return {
    schemaVersion: 1,
    meta,
    windSeeds: WIND_SEEDS,
    national,
    cities,
    fires,
  };
}

/* -------------------------------------------------------------------------- */
/*  Entry point                                                               */
/* -------------------------------------------------------------------------- */

export async function loadAtlasData(signal?: AbortSignal): Promise<LoadedData> {
  const url = import.meta.env.VITE_SUPABASE_URL?.trim();
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();
  if (url && key) {
    try {
      const data = await loadFromSupabase({ url, key }, signal);
      return { data, origin: 'supabase' };
    } catch (error) {
      console.warn('[VAYU] Live Supabase load failed; falling back to demo snapshot.', error);
      const data = await loadDemo();
      return {
        data,
        origin: 'demo-fallback',
        warning:
          'Live data is unavailable right now, so this is the committed 27 Dec 2026 demo snapshot. ' +
          'Check the Supabase project status and network connection.',
      };
    }
  }
  const data = await loadDemo();
  return { data, origin: 'demo' };
}

export type { BandId };
