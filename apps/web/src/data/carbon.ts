// Carbon lens data: OWID CO2 + greenhouse-gas dataset, bundled as static carbon.json.
// Emissions are territorial and annual — never the CO2 in the air at a place today.

export type CarbonMeasure = 'total' | 'perCapita';

export interface CarbonFuelMix {
  coal: number | null;
  oil: number | null;
  gas: number | null;
  cement: number | null;
  flaring: number | null;
  landUseChange: number | null;
}

export interface CarbonSectors {
  electricityAndHeat: number | null;
  transport: number | null;
  industry: number | null;
  agriculture: number | null;
  buildings: number | null;
  landUseChangeAndForestry: number | null;
  waste: number | null;
  fugitive: number | null;
  manufacturingAndConstruction: number | null;
  aviationAndShipping: number | null;
  otherFuelCombustion: number | null;
}

export interface CarbonCountry {
  iso3: string;
  name: string;
  year: number | null;
  population: number | null;
  co2: number | null;
  co2PerCapita: number | null;
  shareGlobalPct: number | null;
  cumulativeCo2: number | null;
  co2ChangeSince1990Pct: number | null;
  gasYear: number | null;
  totalGhg: number | null;
  methane: number | null;
  nitrousOxide: number | null;
  fuelMix: CarbonFuelMix;
  sectorYear: number | null;
  sectors: CarbonSectors;
}

export interface CarbonMeta {
  dataset: string;
  licence: string;
  attribution: string;
  retrievedAt: string;
  generatedAt: string;
  sectorYear: number | null;
  gasYear: number | null;
  units: Record<string, string>;
  sectorNote: string;
  yearNote: string;
}

export interface CarbonWorld {
  co2: number;
  year: number | null;
  sectorYear: number | null;
  sectorTotals: Partial<CarbonSectors>;
}

export interface CarbonData {
  schemaVersion: number;
  meta: CarbonMeta;
  world: CarbonWorld;
  countries: CarbonCountry[];
}

/** Copper → vermilion ramp, low to high. Sequence only; no red/green semantics. */
export const CARBON_RAMP = ['#15514C', '#3E8F7B', '#D9A21B', '#E8742A', '#FF4D1F'] as const;

export const CARBON_MEASURES: Record<
  CarbonMeasure,
  { label: string; legendTitle: string; unit: string; note: string }
> = {
  total: {
    label: 'Total CO₂',
    legendTitle: 'Total CO₂ emissions',
    unit: 'Mt CO₂',
    note: 'Territorial, annual. Ramp caps at the 95th percentile of countries.',
  },
  perCapita: {
    label: 'Per capita',
    legendTitle: 'CO₂ per person',
    unit: 't CO₂ / person',
    note: 'Territorial, annual, divided by population. Ramp caps at the 95th percentile.',
  },
};

export const FUEL_MIX: Array<{ key: keyof CarbonFuelMix; label: string }> = [
  { key: 'coal', label: 'Coal' },
  { key: 'oil', label: 'Oil' },
  { key: 'gas', label: 'Gas' },
  { key: 'cement', label: 'Cement' },
  { key: 'flaring', label: 'Flaring' },
  { key: 'landUseChange', label: 'Land-use change' },
];

export const SECTORS: Array<{ key: keyof CarbonSectors; label: string }> = [
  { key: 'electricityAndHeat', label: 'Electricity & heat' },
  { key: 'transport', label: 'Transport' },
  { key: 'industry', label: 'Industry' },
  { key: 'agriculture', label: 'Agriculture' },
  { key: 'buildings', label: 'Buildings' },
  { key: 'landUseChangeAndForestry', label: 'Land use & forestry' },
  { key: 'waste', label: 'Waste' },
  { key: 'fugitive', label: 'Fugitive' },
  { key: 'manufacturingAndConstruction', label: 'Manufacturing & construction' },
  { key: 'aviationAndShipping', label: 'Aviation & shipping' },
  { key: 'otherFuelCombustion', label: 'Other fuel' },
];

export async function loadCarbon(signal?: AbortSignal): Promise<CarbonData> {
  const base = import.meta.env.BASE_URL;
  const res = await fetch(`${base}data/carbon.json`, { cache: 'no-cache', signal });
  if (!res.ok) throw new Error(`carbon.json: HTTP ${res.status}`);
  const payload = (await res.json()) as CarbonData;
  if (!payload || !Array.isArray(payload.countries)) {
    throw new Error('carbon.json: missing countries');
  }
  return payload;
}

export function carbonMeasureValue(country: CarbonCountry, measure: CarbonMeasure): number | null {
  return measure === 'total' ? country.co2 : country.co2PerCapita;
}

/** 95th percentile of countries with a value — the ramp cap is frozen on the data. */
export function carbonCap(countries: CarbonCountry[], measure: CarbonMeasure): number {
  const values = countries
    .map((country) => carbonMeasureValue(country, measure))
    .filter((value): value is number => value != null && Number.isFinite(value) && value > 0)
    .sort((a, b) => a - b);
  if (!values.length) return 1;
  const index = Math.min(values.length - 1, Math.floor((values.length - 1) * 0.95));
  return values[index];
}

function mixHex(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  const out = pa.map((v, i) => Math.round(v + (pb[i] - v) * t));
  return `#${out.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** Colour on the copper→vermilion ramp, linear in value up to the cap. */
export function carbonColor(value: number | null | undefined, cap: number): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return 'rgba(234,226,207,0.12)';
  const t = Math.min(1, Math.max(0, value / (cap || 1)));
  const scaled = t * (CARBON_RAMP.length - 1);
  const i = Math.min(CARBON_RAMP.length - 2, Math.floor(scaled));
  return mixHex(CARBON_RAMP[i], CARBON_RAMP[i + 1], scaled - i);
}

export function formatCarbon(value: number | null | undefined, measure: CarbonMeasure): string {
  if (value == null || !Number.isFinite(value)) return '—';
  if (measure === 'total') {
    return value >= 1000 ? `${(value / 1000).toFixed(2)} Gt` : `${Math.round(value)} Mt`;
  }
  return `${value.toFixed(1)} t`;
}

export function formatCarbonUnit(value: number | null | undefined, measure: CarbonMeasure): string {
  if (measure === 'total') {
    return value != null && value >= 1000 ? 'CO₂ / yr' : 'CO₂ / yr';
  }
  return 'CO₂ / person / yr';
}

export function countriesByMeasure(
  countries: CarbonCountry[],
  measure: CarbonMeasure,
): CarbonCountry[] {
  return countries
    .filter((country) => {
      const value = carbonMeasureValue(country, measure);
      return value != null && Number.isFinite(value);
    })
    .sort((a, b) => (carbonMeasureValue(b, measure) ?? 0) - (carbonMeasureValue(a, measure) ?? 0));
}

export function findCountry(countries: CarbonCountry[], iso3: string | null): CarbonCountry | null {
  if (!iso3) return null;
  return countries.find((country) => country.iso3 === iso3) ?? null;
}

/** Percentages of a mix (fuel or sector), ignoring negatives and nulls. */
export function shareOfTotal(values: Array<number | null>): number {
  const total = values.reduce<number>((sum, value) => sum + (value != null && value > 0 ? value : 0), 0);
  return total;
}
