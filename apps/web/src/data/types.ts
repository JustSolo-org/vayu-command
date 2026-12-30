export type Mode = 'atlas' | 'forecast' | 'origins';

export type BandId =
  | 'good'
  | 'satisfactory'
  | 'moderate'
  | 'poor'
  | 'very-poor'
  | 'severe';

export type SeriesKey =
  | 'pm25'
  | 'pm10'
  | 'no2'
  | 'so2'
  | 'o3'
  | 'co'
  | 'co2Ppm'
  | 'ch4'
  | 'aod'
  | 'dust'
  | 'temp'
  | 'humidity'
  | 'windSpeed'
  | 'windDir'
  | 'rain'
  | 'low'
  | 'high';

export type CitySeries = Record<SeriesKey, (number | null)[]>;

export interface City {
  id: string;
  name: string;
  state: string;
  country?: string;
  region?: string | null;
  scope?: 'india' | 'world';
  lat: number;
  lon: number;
  series: CitySeries;
  validationIssues: number;
}

export interface Fire {
  lat: number;
  lon: number;
  frp: number;
  confidence: string;
  satellite: string;
  acquiredAt: string;
}

export interface AqiBand {
  id: BandId;
  label: string;
  max: number | null;
  color: string;
  note: string;
}

export interface Source {
  name: string;
  url: string;
  attribution: string;
  retrievedAt: string;
}

export interface Provenance {
  label: string;
  isDemo: boolean;
  hasModelForecasts: boolean;
  airQuality: string;
  weather: string;
  fires: string;
  gasModelled?: string;
  carbon?: string;
  forecastBand: string;
  boundaries: string;
}

export interface Meta {
  product: string;
  mode: string;
  dataSource: string;
  scope?: string;
  carbon?: {
    year: number | null;
    generatedAt: string | null;
    source: string;
    licence: string;
  };
  generatedAt: string;
  now: string;
  nowIndex: number;
  hours: string[];
  hourCount: number;
  pastHours: number;
  futureHours: number;
  timezone: string;
  units: Record<string, string>;
  aqiBands: AqiBand[];
  aqiNote: string;
  provenance: Provenance;
  sources: Source[];
  limitations: string[];
}

export interface NationalSummary {
  citiesReporting: number;
  citiesTotal: number;
  medianPm25: number | null;
  meanPm25: number | null;
  maxPm25: number | null;
  worstCityId: string | null;
  bandCounts: Record<BandId, number>;
  medianSeries: (number | null)[];
}

export interface AtlasData {
  schemaVersion: number;
  meta: Meta;
  windSeeds: [number, number][];
  national: NationalSummary;
  cities: City[];
  fires: Fire[];
}

export interface LayerState {
  columns: boolean;
  fires: boolean;
  wind: boolean;
  trajectory: boolean;
}

export type DataOrigin = 'demo' | 'supabase' | 'demo-fallback';
