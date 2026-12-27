import { AQI_BAND_ORDER, bandForPm25 } from '../data/aqi';
import type { BandId, City, NationalSummary } from '../data/types';

export interface LiveNational {
  reporting: number;
  total: number;
  median: number | null;
  mean: number | null;
  max: number | null;
  worstCityId: string | null;
  worstValue: number | null;
  bandCounts: Record<BandId, number>;
}

function emptyCounts(): Record<BandId, number> {
  return { good: 0, satisfactory: 0, moderate: 0, poor: 0, 'very-poor': 0, severe: 0 };
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Live national picture at one hour index, computed from city values. */
export function nationalAtHour(cities: City[], hourIdx: number): LiveNational {
  const values: Array<{ id: string; value: number }> = [];
  const counts = emptyCounts();
  for (const city of cities) {
    const value = city.series.pm25[hourIdx];
    if (value == null || !Number.isFinite(value)) continue;
    values.push({ id: city.id, value });
    const band = bandForPm25(value);
    if (band) counts[band.id] += 1;
  }
  if (values.length === 0) {
    return {
      reporting: 0,
      total: cities.length,
      median: null,
      mean: null,
      max: null,
      worstCityId: null,
      worstValue: null,
      bandCounts: counts,
    };
  }
  const nums = values.map((v) => v.value);
  let worst = values[0];
  for (const item of values) if (item.value > worst.value) worst = item;
  return {
    reporting: values.length,
    total: cities.length,
    median: median(nums),
    mean: nums.reduce((a, b) => a + b, 0) / nums.length,
    max: worst.value,
    worstCityId: worst.id,
    worstValue: worst.value,
    bandCounts: counts,
  };
}

/** Median PM2.5 across reporting cities for every hour in the grid. */
export function medianSeries(cities: City[], hourCount: number): (number | null)[] {
  const series: (number | null)[] = [];
  for (let i = 0; i < hourCount; i += 1) {
    const values: number[] = [];
    for (const city of cities) {
      const v = city.series.pm25[i];
      if (v != null && Number.isFinite(v)) values.push(v);
    }
    series.push(median(values));
  }
  return series;
}

export function buildNationalSeries(cities: City[], nowIdx: number, hourCount: number): NationalSummary {
  const atNow = nationalAtHour(cities, nowIdx);
  const counts = emptyCounts();
  for (const id of AQI_BAND_ORDER) counts[id] = atNow.bandCounts[id];
  return {
    citiesReporting: atNow.reporting,
    citiesTotal: atNow.total,
    medianPm25: atNow.median,
    meanPm25: atNow.mean,
    maxPm25: atNow.max,
    worstCityId: atNow.worstCityId,
    bandCounts: counts,
    medianSeries: medianSeries(cities, hourCount),
  };
}
