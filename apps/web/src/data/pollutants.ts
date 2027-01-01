import type { AqiBand, City, SeriesKey } from './types';
import { AQI_BANDS, bandForPm25 } from './aqi';

/**
 * The nine Air-lens pollutants and their encoding rules. The references are
 * frozen here (WHO 2021 short-term values for the criteria gases, CPCB bands
 * for PM2.5) and printed in the legend wherever they are used. CO2 and CH4
 * are compared with the CAMS world-city median for the selected hour, never
 * with a health reference. AOD is an optical-depth measure, not a surface
 * concentration, and is drawn by opacity only.
 */
export type PollutantKey =
  | 'pm25'
  | 'pm10'
  | 'no2'
  | 'so2'
  | 'o3'
  | 'co'
  | 'co2Ppm'
  | 'ch4'
  | 'aod';

export type PollutantEncoding = 'cpcb' | 'guideline' | 'background' | 'opacity';

export interface PollutantDef {
  key: PollutantKey;
  series: SeriesKey;
  label: string;
  unit: string;
  encoding: PollutantEncoding;
  reference: number | null;
  referenceLabel: string;
  note: string;
  digits: number;
}

export interface LegendBand {
  id: string;
  label: string;
  range: string;
  color: string;
  max: number | null;
}

export const POLLUTANTS: PollutantDef[] = [
  {
    key: 'pm25',
    series: 'pm25',
    label: 'PM2.5',
    unit: 'µg/m³',
    encoding: 'cpcb',
    reference: null,
    referenceLabel: 'CPCB 24 h bands',
    note: 'Fine particles · CPCB 24-hour standing bands',
    digits: 0,
  },
  {
    key: 'pm10',
    series: 'pm10',
    label: 'PM10',
    unit: 'µg/m³',
    encoding: 'guideline',
    reference: 45,
    referenceLabel: 'WHO 2021 · 24 h: 45 µg/m³',
    note: 'Coarse particles · multiple of the WHO 2021 24 h guideline',
    digits: 0,
  },
  {
    key: 'no2',
    series: 'no2',
    label: 'NO₂',
    unit: 'µg/m³',
    encoding: 'guideline',
    reference: 25,
    referenceLabel: 'WHO 2021 · 24 h: 25 µg/m³',
    note: 'Nitrogen dioxide · multiple of the WHO 2021 24 h guideline',
    digits: 0,
  },
  {
    key: 'so2',
    series: 'so2',
    label: 'SO₂',
    unit: 'µg/m³',
    encoding: 'guideline',
    reference: 40,
    referenceLabel: 'WHO 2021 · 24 h: 40 µg/m³',
    note: 'Sulphur dioxide · multiple of the WHO 2021 24 h guideline',
    digits: 0,
  },
  {
    key: 'o3',
    series: 'o3',
    label: 'O₃',
    unit: 'µg/m³',
    encoding: 'guideline',
    reference: 100,
    referenceLabel: 'WHO 2021 · 8 h: 100 µg/m³',
    note: 'Ozone · multiple of the WHO 2021 8 h guideline',
    digits: 0,
  },
  {
    key: 'co',
    series: 'co',
    label: 'CO',
    unit: 'µg/m³',
    encoding: 'guideline',
    reference: 4000,
    referenceLabel: 'WHO 2021 · 24 h: 4,000 µg/m³',
    note: 'Carbon monoxide · multiple of the WHO 2021 24 h guideline',
    digits: 0,
  },
  {
    key: 'co2Ppm',
    series: 'co2Ppm',
    label: 'CO₂',
    unit: 'ppm',
    encoding: 'background',
    reference: null,
    referenceLabel: 'vs CAMS world-city median',
    note: 'Carbon dioxide · compared with the CAMS world-city median, not a health band',
    digits: 0,
  },
  {
    key: 'ch4',
    series: 'ch4',
    label: 'CH₄',
    unit: 'µg/m³',
    encoding: 'background',
    reference: null,
    referenceLabel: 'vs CAMS world-city median',
    note: 'Methane · compared with the CAMS world-city median, not a health band',
    digits: 0,
  },
  {
    key: 'aod',
    series: 'aod',
    label: 'AOD',
    unit: 'unitless',
    encoding: 'opacity',
    reference: null,
    referenceLabel: 'column optical depth — not surface concentration',
    note: 'Aerosol optical depth · opacity only; not a surface concentration',
    digits: 2,
  },
];

export const POLLUTANT_BY_KEY = Object.fromEntries(
  POLLUTANTS.map((def) => [def.key, def]),
) as Record<PollutantKey, PollutantDef>;

/** Six-step sequence applied to the multiple of the printed health reference. */
export const GUIDELINE_BANDS: LegendBand[] = [
  { id: 'within', label: 'Within guideline', range: '≤ 1×', color: '#2F7D5B', max: 1 },
  { id: '1-2', label: '1–2× guideline', range: '1–2×', color: '#8FA33A', max: 2 },
  { id: '2-3', label: '2–3× guideline', range: '2–3×', color: '#D9A21B', max: 3 },
  { id: '3-5', label: '3–5× guideline', range: '3–5×', color: '#E8742A', max: 5 },
  { id: '5-8', label: '5–8× guideline', range: '5–8×', color: '#C63D3D', max: 8 },
  { id: 'over-8', label: '> 8× guideline', range: '> 8×', color: '#7B1E3A', max: null },
];

/** Neutral paper-copper → warm amber ramp for greenhouse gases vs background. */
export const BACKGROUND_BANDS: LegendBand[] = [
  { id: 'near', label: 'At or near background', range: '≤ 1×', color: '#9C8259', max: 1 },
  { id: 'above', label: 'Above background', range: '1–1.15×', color: '#D9A21B', max: 1.15 },
  { id: 'high', label: 'Well above background', range: '1.15–1.35×', color: '#E8742A', max: 1.35 },
  { id: 'far', label: 'Far above background', range: '> 1.35×', color: '#FF4D1F', max: null },
];

/** AOD is drawn as paler motes: opacity follows the column optical depth. */
export const AOD_BANDS: LegendBand[] = [
  { id: 'thin', label: 'Thin', range: '≤ 0.2', color: '#7E8F86', max: 0.2 },
  { id: 'moderate', label: 'Moderate', range: '0.2–0.5', color: '#B5A88E', max: 0.5 },
  { id: 'thick', label: 'Thick', range: '0.5–1.0', color: '#D6B67C', max: 1 },
  { id: 'dense', label: 'Dense', range: '> 1.0', color: '#E8A25C', max: null },
];

const CPCB_RANGE: Record<string, string> = {
  good: '≤ 30',
  satisfactory: '31–60',
  moderate: '61–90',
  poor: '91–120',
  'very-poor': '121–250',
  severe: '> 250',
};

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Value divided by its printed reference (guideline or background); null where none applies. */
export function ratioFor(
  def: PollutantDef,
  value: number | null | undefined,
  background?: number | null,
): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  if (def.encoding === 'guideline') {
    return def.reference != null && def.reference > 0 ? value / def.reference : null;
  }
  if (def.encoding === 'background') {
    return background != null && background > 0 ? value / background : null;
  }
  return null;
}

export function bandForPollutant(
  def: PollutantDef,
  value: number | null | undefined,
  background?: number | null,
): LegendBand | null {
  if (value == null || !Number.isFinite(value)) return null;
  if (def.encoding === 'cpcb') {
    const band: AqiBand | null = bandForPm25(value);
    if (!band) return null;
    return { id: band.id, label: band.label, range: CPCB_RANGE[band.id] ?? band.note, color: band.color, max: band.max };
  }
  if (def.encoding === 'background') {
    if (background == null || background <= 0) return null;
  }
  const list =
    def.encoding === 'guideline'
      ? GUIDELINE_BANDS
      : def.encoding === 'background'
        ? BACKGROUND_BANDS
        : AOD_BANDS;
  const scaled =
    def.encoding === 'guideline'
      ? def.reference != null && def.reference > 0
        ? value / def.reference
        : null
      : def.encoding === 'background'
        ? value / (background as number)
        : value;
  if (scaled == null) return null;
  for (const band of list) {
    if (band.max == null || scaled <= band.max) return band;
  }
  return list[list.length - 1];
}

/** True when the value is above its health reference (or background for CO2/CH4). */
export function isElevated(
  def: PollutantDef,
  value: number | null | undefined,
  background?: number | null,
): boolean {
  if (value == null || !Number.isFinite(value)) return false;
  if (def.encoding === 'cpcb') {
    const band = bandForPm25(value);
    return band != null && ['poor', 'very-poor', 'severe'].includes(band.id);
  }
  if (def.encoding === 'opacity') return false;
  const ratio = ratioFor(def, value, background);
  return ratio != null && ratio > 1;
}

/**
 * 0..1 strength used for plume height, particle count and rise speed.
 * Scales are intentionally conservative: PM2.5 saturates at the CPCB severe
 * threshold (250), criteria gases at 8× the guideline, AOD at 1.2.
 */
export function plumeStrength(
  def: PollutantDef,
  value: number | null | undefined,
  background?: number | null,
): number {
  if (value == null || !Number.isFinite(value) || value <= 0) return 0;
  if (def.encoding === 'cpcb') return clamp01(value / 250);
  if (def.encoding === 'guideline') {
    const ratio = ratioFor(def, value);
    return ratio == null ? 0 : clamp01(ratio / 8);
  }
  if (def.encoding === 'background') {
    const ratio = ratioFor(def, value, background);
    return ratio == null ? 0.15 : clamp01((ratio - 0.85) / 0.5);
  }
  return clamp01(value / 1.2);
}

export function medianOf(values: Array<number | null | undefined>): number | null {
  const clean = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (!clean.length) return null;
  clean.sort((a, b) => a - b);
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

export function cityValue(city: City, key: PollutantKey, hourIdx: number): number | null {
  return city.series[POLLUTANT_BY_KEY[key].series][hourIdx] ?? null;
}

/** CAMS world-city median for the hour: the stated background for CO2 and CH4. */
export function backgroundAtHour(
  cities: City[],
  key: PollutantKey,
  hourIdx: number,
): number | null {
  const world = cities.filter((city) => (city.scope ?? 'india') === 'world');
  const pool = world.length ? world : cities;
  return medianOf(pool.map((city) => city.series[POLLUTANT_BY_KEY[key].series][hourIdx] ?? null));
}

export function pollutantNationalSeries(
  cities: City[],
  key: PollutantKey,
  hoursCount: number,
): Array<number | null> {
  const series = POLLUTANT_BY_KEY[key].series;
  const out: Array<number | null> = new Array(hoursCount).fill(null);
  for (let h = 0; h < hoursCount; h += 1) {
    out[h] = medianOf(cities.map((city) => city.series[series][h] ?? null));
  }
  return out;
}

export interface LegendRow extends LegendBand {
  count: number;
}

/** Encoding legend for the active pollutant, with counts over the Indian cities. */
export function pollutantLegend(
  def: PollutantDef,
  cities: City[],
  hourIdx: number,
  background?: number | null,
): LegendRow[] {
  const india = cities.filter((city) => (city.scope ?? 'india') === 'india');
  if (def.encoding === 'cpcb') {
    return AQI_BANDS.map((band) => {
      const count = india.filter((city) => bandForPm25(city.series.pm25[hourIdx] ?? null)?.id === band.id).length;
      return {
        id: band.id,
        label: band.label,
        range: CPCB_RANGE[band.id] ?? band.note,
        color: band.color,
        max: band.max,
        count,
      };
    });
  }
  const list = def.encoding === 'guideline' ? GUIDELINE_BANDS : def.encoding === 'background' ? BACKGROUND_BANDS : AOD_BANDS;
  const counts: Record<string, number> = {};
  for (const city of india) {
    const band = bandForPollutant(def, city.series[def.series][hourIdx] ?? null, background);
    if (band) counts[band.id] = (counts[band.id] ?? 0) + 1;
  }
  return list.map((band) => ({ ...band, count: counts[band.id] ?? 0 }));
}

export function formatPollutantValue(
  def: PollutantDef,
  value: number | null | undefined,
): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return def.digits > 0 ? value.toFixed(def.digits) : String(Math.round(value));
}

export interface FingerprintItem {
  def: PollutantDef;
  value: number | null;
  ratio: number | null;
  position: number;
  elevated: boolean;
  band: LegendBand | null;
}

/** The nine ticks on the shared rail under the field-card hero value. */
export function fingerprintItems(
  city: City,
  hourIdx: number,
  background: number | null,
): FingerprintItem[] {
  return POLLUTANTS.map((def) => {
    const value = city.series[def.series][hourIdx] ?? null;
    const ratio = ratioFor(def, value, background);
    let position = 0;
    if (value != null && Number.isFinite(value)) {
      if (def.encoding === 'cpcb') position = clamp01(value / 250);
      else if (def.encoding === 'guideline') position = clamp01((ratio ?? 0) / 8);
      else if (def.encoding === 'background') position = clamp01(((ratio ?? 0) - 0.8) / 0.7);
      else position = clamp01(value / 1.2);
    }
    return {
      def,
      value,
      ratio,
      position,
      elevated: isElevated(def, value, background),
      band: bandForPollutant(def, value, background),
    };
  });
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** One sentence with "consistent with" wording for the elevated pollutants. */
export function fingerprintSentence(items: FingerprintItem[]): string {
  const elevated = items.filter((item) => item.elevated);
  if (!elevated.length) return 'No pollutant is above its reference at this hour.';
  const criteria = elevated.filter((item) => item.def.encoding !== 'background');
  const background = elevated.filter((item) => item.def.encoding === 'background');
  if (criteria.length) {
    const base = `${joinNames(criteria.map((item) => item.def.label))} elevated above ${
      criteria.length === 1 ? 'its health reference' : 'their health references'
    }`;
    const tail = background.length
      ? `, and ${joinNames(background.map((item) => item.def.label))} above the world-city background`
      : '';
    return `${base}${tail} — consistent with combustion-heavy sources nearby.`;
  }
  return `${joinNames(background.map((item) => item.def.label))} above the CAMS world-city background for this hour.`;
}
