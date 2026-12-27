import type { AqiBand, BandId } from './types';

/**
 * CPCB 24-hour PM2.5 bands. The concentration thresholds follow the same
 * cut-points the VAYU engine uses (vayu.snapshot.AQI_BANDS); colours are the
 * atlas's own print-safe palette.
 */
export const AQI_BANDS: AqiBand[] = [
  { id: 'good', label: 'Good', max: 30, color: '#2F7D5B', note: '0–30 µg/m³' },
  { id: 'satisfactory', label: 'Satisfactory', max: 60, color: '#8FA33A', note: '31–60' },
  { id: 'moderate', label: 'Moderate', max: 90, color: '#D9A21B', note: '61–90' },
  { id: 'poor', label: 'Poor', max: 120, color: '#E8742A', note: '91–120' },
  { id: 'very-poor', label: 'Very poor', max: 250, color: '#C63D3D', note: '121–250' },
  { id: 'severe', label: 'Severe', max: null, color: '#7B1E3A', note: 'above 250' },
];

export const AQI_BAND_ORDER: BandId[] = [
  'good',
  'satisfactory',
  'moderate',
  'poor',
  'very-poor',
  'severe',
];

export const BAND_BY_ID = Object.fromEntries(AQI_BANDS.map((b) => [b.id, b])) as Record<
  BandId,
  AqiBand
>;

/** Neutral colour used when an hour has no usable observation. */
export const NO_DATA_COLOR = '#8A8F86';

export function bandForPm25(pm25: number | null | undefined): AqiBand | null {
  if (pm25 == null || !Number.isFinite(pm25)) return null;
  for (const band of AQI_BANDS) {
    if (band.max == null || pm25 <= band.max) return band;
  }
  return AQI_BANDS[AQI_BANDS.length - 1];
}

/**
 * CPCB PM2.5 sub-index (0–500), interpolated linearly inside each breakpoint
 * segment. This is the PM2.5 contributor to the national AQI, not the full
 * multi-pollutant AQI. Values above 350 µg/m³ are capped at 500.
 */
const SUBINDEX_SEGMENTS: Array<[number, number, number, number]> = [
  [0, 30, 0, 50],
  [30, 60, 51, 100], // CPCB's published breakpoints leave 30–31 as a rounding gap; we close it continuously
  [60, 90, 101, 200],
  [90, 120, 201, 300],
  [120, 250, 301, 400],
  [250, 350, 401, 500],
];

export function pm25SubIndex(pm25: number): number {
  const value = Math.max(0, pm25);
  for (const [cLow, cHigh, iLow, iHigh] of SUBINDEX_SEGMENTS) {
    if (value <= cHigh) {
      const t = (value - cLow) / (cHigh - cLow);
      return Math.round(iLow + t * (iHigh - iLow));
    }
  }
  return 500;
}
