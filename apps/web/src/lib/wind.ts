import type { City, Fire } from '../data/types';

export interface WindField {
  u: Float32Array;
  v: Float32Array;
}

export interface WindSample {
  u: number;
  v: number;
  speed: number;
  dirFrom: number;
}

export interface Streamline {
  seed: [number, number];
  path: [number, number][];
  timestamps: number[];
}

export interface BackTrajectory {
  /** Oldest point first, destination (city) last. [lon, lat] for TripsLayer. */
  path: [number, number][];
  /** Hours since the start of the back-run: 0 (oldest) … durationHours (city). */
  timestamps: number[];
  origin: [number, number];
  hours: number;
  pathKm: number;
  netKm: number;
  endHour: number;
}

const KM_PER_DEG = 111.32;

/** Meteorological convention: direction is where the wind comes FROM. Returns [u east, v north] in m/s. */
export function windUV(speedMs: number, dirFromDeg: number): [number, number] {
  const rad = (dirFromDeg * Math.PI) / 180;
  return [-speedMs * Math.sin(rad), -speedMs * Math.cos(rad)];
}

export function uvToSpeedDir(u: number, v: number): { speed: number; dirFrom: number } {
  const speed = Math.hypot(u, v);
  // Wind blows toward (u, v); it comes from the opposite direction.
  const dirFrom = ((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360;
  return { speed, dirFrom };
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371.0088;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Initial bearing from point 1 to point 2, clockwise from true north. */
export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180;
  const phi1 = lat1 * toRad;
  const phi2 = lat2 * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Smallest absolute angle between two bearings, 0–180 degrees. */
export function angularDifference(a: number, b: number): number {
  const diff = (((a - b) % 360) + 540) % 360 - 180;
  return Math.abs(diff);
}

function clampHour(hour: number, maxHour: number): number {
  return Math.min(maxHour, Math.max(0, hour));
}

/**
 * A coarse, offline wind field assembled from the 40 city profiles. Each hour
 * is a set of vectors; arbitrary points are sampled with inverse-distance
 * weighting (smoothed inverse-square). This is deliberately simple and fast:
 * it is a screening tool, not a meteorological model.
 */
export class WindFieldSet {
  private readonly lats: Float32Array;
  private readonly lons: Float32Array;
  private readonly count: number;
  private readonly maxHour: number;
  private readonly speeds: Float32Array[];
  private readonly dirsRad: Float32Array[];
  private readonly cache = new Map<number, WindField>();

  constructor(cities: City[]) {
    this.count = cities.length;
    this.lats = new Float32Array(this.count);
    this.lons = new Float32Array(this.count);
    this.maxHour = Math.max(0, (cities[0]?.series.pm25.length ?? 1) - 1);
    this.speeds = [];
    this.dirsRad = [];
    cities.forEach((city, i) => {
      this.lats[i] = city.lat;
      this.lons[i] = city.lon;
      const speed = new Float32Array(this.maxHour + 1);
      const dir = new Float32Array(this.maxHour + 1);
      for (let h = 0; h <= this.maxHour; h += 1) {
        speed[h] = city.series.windSpeed[h] ?? 0;
        dir[h] = ((city.series.windDir[h] ?? 0) * Math.PI) / 180;
      }
      this.speeds.push(speed);
      this.dirsRad.push(dir);
    });
  }

  private hourField(hourIndex: number): WindField {
    const cached = this.cache.get(hourIndex);
    if (cached) return cached;
    const u = new Float32Array(this.count);
    const v = new Float32Array(this.count);
    for (let j = 0; j < this.count; j += 1) {
      const s = this.speeds[j][hourIndex];
      const rad = this.dirsRad[j][hourIndex];
      u[j] = -s * Math.sin(rad);
      v[j] = -s * Math.cos(rad);
    }
    const field = { u, v };
    this.cache.set(hourIndex, field);
    return field;
  }

  /** Wind vectors for a possibly fractional hour index (linear in time). */
  fieldAt(hourFloat: number): WindField {
    const h = clampHour(hourFloat, this.maxHour);
    const lo = Math.floor(h);
    const hi = Math.min(this.maxHour, lo + 1);
    const t = h - lo;
    const a = this.hourField(lo);
    if (t === 0 || hi === lo) return a;
    const b = this.hourField(hi);
    const u = new Float32Array(this.count);
    const v = new Float32Array(this.count);
    for (let j = 0; j < this.count; j += 1) {
      u[j] = a.u[j] + (b.u[j] - a.u[j]) * t;
      v[j] = a.v[j] + (b.v[j] - a.v[j]) * t;
    }
    return { u, v };
  }

  /** Inverse-distance-weighted sample of the wind at a point and hour. */
  sample(lat: number, lon: number, hourFloat: number): WindSample {
    const field = this.fieldAt(hourFloat);
    const kx = Math.cos((lat * Math.PI) / 180) * KM_PER_DEG;
    let sumU = 0;
    let sumV = 0;
    let sumW = 0;
    for (let j = 0; j < this.count; j += 1) {
      const dy = (lat - this.lats[j]) * KM_PER_DEG;
      const dx = (lon - this.lons[j]) * kx;
      const w = 1 / (dx * dx + dy * dy + 36);
      sumU += field.u[j] * w;
      sumV += field.v[j] * w;
      sumW += w;
    }
    const u = sumU / sumW;
    const v = sumV / sumW;
    const { speed, dirFrom } = uvToSpeedDir(u, v);
    return { u, v, speed, dirFrom };
  }
}

export interface StreamlineOptions {
  steps?: number;
  stepHours?: number;
  steering?: number;
}

/**
 * Forward streamlines from fixed seeds, used purely for the animated wind
 * layer. Each path uses a midpoint sample so it curves with the field.
 */
export function buildStreamlines(
  fields: WindFieldSet,
  seeds: [number, number][],
  hourFloat: number,
  options: StreamlineOptions = {},
): Streamline[] {
  const steps = options.steps ?? 7;
  const stepHours = options.stepHours ?? 1.6;
  const steering = options.steering ?? 1.0;
  const lines: Streamline[] = [];
  for (const seed of seeds) {
    let lat = seed[0];
    let lon = seed[1];
    const path: [number, number][] = [[lon, lat]];
    const timestamps: number[] = [0];
    for (let k = 0; k < steps - 1; k += 1) {
      const first = fields.sample(lat, lon, hourFloat);
      const halfLat = lat + (first.v * steering * 3.6 * stepHours * 0.5) / KM_PER_DEG;
      const halfLon =
        lon +
        (first.u * steering * 3.6 * stepHours * 0.5) /
          (KM_PER_DEG * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
      const mid = fields.sample(halfLat, halfLon, hourFloat);
      lat += (mid.v * steering * 3.6 * stepHours) / KM_PER_DEG;
      lon +=
        (mid.u * steering * 3.6 * stepHours) /
        (KM_PER_DEG * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
      path.push([lon, lat]);
      timestamps.push(k + 1);
    }
    lines.push({ seed, path, timestamps });
  }
  return lines;
}

export interface TrajectoryOptions {
  hours?: number;
  stepMinutes?: number;
  steering?: number;
}

/**
 * Kinematic 48-hour back-trajectory from a city, stepping backwards in time
 * through the interpolated city wind field. `steering` (default 0.6) reduces
 * the 10 m wind to a rough boundary-layer transport speed; there is no
 * chemistry, vertical mixing, or terrain term.
 */
export function backTrajectory(
  fields: WindFieldSet,
  cityLat: number,
  cityLon: number,
  endHour: number,
  options: TrajectoryOptions = {},
): BackTrajectory {
  const hours = options.hours ?? 48;
  const dtH = (options.stepMinutes ?? 30) / 60;
  const steering = options.steering ?? 0.6;
  const steps = Math.round(hours / dtH);
  const backward: Array<{ lat: number; lon: number; hoursAgo: number }> = [
    { lat: cityLat, lon: cityLon, hoursAgo: 0 },
  ];
  let lat = cityLat;
  let lon = cityLon;
  for (let k = 1; k <= steps; k += 1) {
    const midHoursAgo = (k - 0.5) * dtH;
    const wind = fields.sample(lat, lon, endHour - midHoursAgo);
    const latStep = (wind.v * steering * 3.6 * dtH) / KM_PER_DEG;
    const lonStep =
      (wind.u * steering * 3.6 * dtH) /
      (KM_PER_DEG * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
    // Move against the wind: positive wind vector points where air is going.
    lat -= latStep;
    lon -= lonStep;
    lon = Math.min(179, Math.max(-179, lon));
    backward.push({ lat, lon, hoursAgo: k * dtH });
  }
  const chronological = [...backward].reverse();
  const path: [number, number][] = chronological.map((p) => [p.lon, p.lat]);
  const timestamps: number[] = chronological.map((p) => hours - p.hoursAgo);
  let pathKm = 0;
  for (let i = 1; i < chronological.length; i += 1) {
    pathKm += haversineKm(
      chronological[i - 1].lat,
      chronological[i - 1].lon,
      chronological[i].lat,
      chronological[i].lon,
    );
  }
  const origin = chronological[0];
  return {
    path,
    timestamps,
    origin: [origin.lat, origin.lon],
    hours,
    pathKm,
    netKm: haversineKm(cityLat, cityLon, origin.lat, origin.lon),
    endHour,
  };
}

export interface TrajectorySummary {
  netKm: number;
  compass: string;
  compassDeg: number;
  pathKm: number;
  hours: number;
}

export function summariseTrajectory(
  cityLat: number,
  cityLon: number,
  trajectory: BackTrajectory,
  compassName: (deg: number) => string,
): TrajectorySummary {
  const [originLat, originLon] = trajectory.origin;
  // Direction from the city back toward where the air came from.
  const towardsOrigin = bearingDeg(cityLat, cityLon, originLat, originLon);
  return {
    netKm: trajectory.netKm,
    compass: compassName(towardsOrigin),
    compassDeg: towardsOrigin,
    pathKm: trajectory.pathKm,
    hours: trajectory.hours,
  };
}

export interface UpwindFire {
  fire: Fire;
  distanceKm: number;
  bearing: number;
}

/** Fires inside a cone pointing into the wind (i.e. upwind of the city). */
export function upwindFires(
  cityLat: number,
  cityLon: number,
  windDirFrom: number,
  fires: Fire[],
  options: { maxKm?: number; coneDeg?: number } = {},
): UpwindFire[] {
  const maxKm = options.maxKm ?? 600;
  const coneDeg = options.coneDeg ?? 50;
  const hits: UpwindFire[] = [];
  for (const fire of fires) {
    const distanceKm = haversineKm(cityLat, cityLon, fire.lat, fire.lon);
    if (distanceKm > maxKm || distanceKm < 1) continue;
    const bearing = bearingDeg(cityLat, cityLon, fire.lat, fire.lon);
    if (angularDifference(bearing, windDirFrom) <= coneDeg) {
      hits.push({ fire, distanceKm, bearing });
    }
  }
  hits.sort((a, b) => a.distanceKm - b.distanceKm);
  return hits;
}

/** FIRMS detections in the 24 hours ending at the valid time. */
export function firesUpToHour(fires: Fire[], validIso: string, windowHours = 24): Fire[] {
  const end = Date.parse(validIso);
  const start = end - windowHours * 3600 * 1000;
  return fires.filter((fire) => {
    const t = Date.parse(fire.acquiredAt);
    return t <= end && t > start;
  });
}

/** Screen pixels per ground metre in MapLibre's Web Mercator view. */
export function metresPerPixel(lat: number, zoom: number): number {
  return (78271.51696402048 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
}

/**
 * Exponential envelope for deck.gl trips. Given elapsed seconds, returns a
 * currentTime that loops smoothly across [0, maxTime] with a short pause while
 * the last trail leaves the path.
 */
export function loopTime(elapsedSeconds: number, maxTime: number, speed: number, trailLength: number): number {
  const span = maxTime + trailLength;
  if (span <= 0) return 0;
  return (elapsedSeconds * speed) % span;
}
