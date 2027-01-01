import type { CSSProperties } from 'react';
import type { AtlasData, City, DataOrigin, Mode } from '../data/types';
import { pm25SubIndex } from '../data/aqi';
import {
  POLLUTANT_BY_KEY,
  bandForPollutant,
  formatPollutantValue,
  ratioFor,
  type PollutantKey,
} from '../data/pollutants';
import { PollutantFingerprint } from './PollutantFingerprint';
import {
  compass16,
  compassName,
  formatCoords,
  formatDelta,
  formatIstTime,
  formatValidTime,
} from '../lib/format';
import type { BackTrajectory, TrajectorySummary, UpwindFire } from '../lib/wind';
import { TrendChart } from './TrendChart';

interface FieldCardProps {
  data: AtlasData;
  city: City;
  hourIdx: number;
  nowIdx: number;
  mode: Mode;
  origin: DataOrigin;
  trajectory: BackTrajectory | null;
  trajectorySummary: TrajectorySummary | null;
  trajectoryShown: boolean;
  upwind: UpwindFire[];
  windCalm: boolean;
  upwindAvailable: boolean;
  pollutant: PollutantKey;
  background: number | null;
  sheetOpen: boolean;
  onToggleSheet(): void;
  onToggleTrajectory(): void;
  onFitTrajectory(): void;
  onPollutant(key: PollutantKey): void;
}

function satelliteName(satellite: string): string {
  switch (satellite.toUpperCase()) {
    case 'N20':
      return 'NOAA-20';
    case 'N21':
      return 'NOAA-21';
    case 'SNPP':
      return 'Suomi NPP';
    default:
      return satellite;
  }
}

export function FieldCard({
  data,
  city,
  hourIdx,
  nowIdx,
  mode,
  origin,
  trajectory,
  trajectorySummary,
  trajectoryShown,
  upwind,
  windCalm,
  upwindAvailable,
  pollutant,
  background,
  sheetOpen,
  onToggleSheet,
  onToggleTrajectory,
  onFitTrajectory,
  onPollutant,
}: FieldCardProps) {
  const { meta } = data;
  const { hours } = meta;
  const s = city.series;
  const validIso = hours[hourIdx];
  const offset = hourIdx - nowIdx;
  const def = POLLUTANT_BY_KEY[pollutant];
  const value = s[def.series][hourIdx] ?? null;
  const prev = hourIdx >= 24 ? (s[def.series][hourIdx - 24] ?? null) : null;
  const delta = value != null && prev != null ? value - prev : null;
  const band = bandForPollutant(def, value, background);
  const subIndex = value != null ? pm25SubIndex(value) : null;
  const ratio = ratioFor(def, value, background);
  const temp = s.temp[hourIdx] ?? null;
  const humidity = s.humidity[hourIdx] ?? null;
  const windSpeed = s.windSpeed[hourIdx] ?? null;
  const windDir = s.windDir[hourIdx] ?? null;
  const rain = s.rain[hourIdx] ?? null;

  const units = meta.units;
  const pmUnit = units.pm25 ?? 'µg/m³';
  const isDemo = origin !== 'supabase';
  const phaseLabel = offset > 0 ? 'Forecast hour' : offset === 0 ? 'Now' : 'Observed hour';
  const trajectoryReady = mode !== 'forecast' && trajectory != null && trajectorySummary != null;
  const dialRotation = (windDir ?? 0) + 180;

  return (
    <aside
      className={`field-card ${sheetOpen ? 'is-open' : ''}`}
      aria-label={`Selected city: ${city.name}`}
    >
      <button
        type="button"
        className="field-card__handle"
        onClick={onToggleSheet}
        aria-expanded={sheetOpen}
        aria-controls="field-card-body"
      >
        <span className="field-card__grabber" aria-hidden="true" />
        <span>{sheetOpen ? 'Collapse' : 'More detail'}</span>
      </button>

      <div className="field-card__scroll" id="field-card-body">
        <header className="field-card__head">
          <div>
            <p className="field-card__place">
              {city.state} · {formatCoords(city.lat, city.lon)}
            </p>
            <h2 className="field-card__name">{city.name}</h2>
          </div>
          {band && (
            <span className="band-chip" style={{ '--band': band.color } as CSSProperties}>
              <span className="band-chip__dot" aria-hidden="true" />
              {band.label}
            </span>
          )}
        </header>

        <p className="field-card__when">
          <span>{formatValidTime(validIso)}</span>
          <span className={`phase-tag ${offset > 0 ? 'is-future' : offset < 0 ? 'is-past' : ''}`}>
            {phaseLabel}
          </span>
        </p>

        <div className="metric">
          <div className="metric__main">
            <span className="metric__value">{formatPollutantValue(def, value)}</span>
            <span className="metric__unit">
              {def.unit} {def.label}
              {value != null && def.digits === 0 && value < 100 && (
                <small>{value.toFixed(1)} measured</small>
              )}
            </span>
          </div>
          <div className="metric__side">
            <div className="metric__sub">
              {def.encoding === 'cpcb' ? (
                <>
                  <span className="metric__sub-label">CPCB sub-index</span>
                  <span className="metric__sub-value">{subIndex == null ? '—' : Math.round(subIndex)}</span>
                </>
              ) : def.encoding === 'guideline' ? (
                <>
                  <span className="metric__sub-label">vs health reference</span>
                  <span className="metric__sub-value">{ratio == null ? '—' : `${ratio.toFixed(1)}×`}</span>
                </>
              ) : def.encoding === 'background' ? (
                <>
                  <span className="metric__sub-label">vs world-city background</span>
                  <span className="metric__sub-value">{ratio == null ? '—' : `${ratio.toFixed(2)}×`}</span>
                </>
              ) : (
                <>
                  <span className="metric__sub-label">encoding</span>
                  <span className="metric__sub-value">opacity only</span>
                </>
              )}
            </div>
            <div className="metric__sub">
              <span className="metric__sub-label">vs 24 h earlier</span>
              <span
                className={`metric__sub-value ${delta == null ? '' : delta > 0 ? 'is-up' : delta < 0 ? 'is-down' : ''}`}
              >
                {delta == null
                  ? '—'
                  : `${formatDelta(delta, def.digits > 0 ? def.digits : delta > -10 && delta < 10 ? 1 : 0)} ${def.unit}`}
              </span>
            </div>
          </div>
        </div>

        <PollutantFingerprint
          city={city}
          hourIdx={hourIdx}
          background={background}
          pollutant={pollutant}
          onSelect={onPollutant}
        />

        <p className="block-note block-note--tight">{def.referenceLabel}</p>

        <section className="field-block" aria-label="PM2.5 history and forecast">
          <div className="block-head">
            <h3 className="block-title">PM2.5 · 48 hours back, 72 hours forward</h3>
            <ul className="chart-legend" aria-label="Chart legend">
              <li><span className="legend-swatch legend-swatch--obs" /> Observed</li>
              <li><span className="legend-swatch legend-swatch--fc" /> Forecast</li>
              <li><span className="legend-swatch legend-swatch--band" /> Band</li>
            </ul>
          </div>
          <TrendChart
            hours={hours}
            values={s.pm25}
            low={s.low}
            high={s.high}
            nowIdx={nowIdx}
            cursorIdx={hourIdx}
            unit={pmUnit}
            cityName={city.name}
          />
          <p className="block-note">
            {isDemo
              ? 'Demo forecast band is CAMS guidance with an illustrative widening envelope, not the VAYU model.'
              : 'Band is the 10th–90th percentile of the VAYU-LightGBM quantile model.'}
          </p>
        </section>

        <section className="field-block" aria-label="Wind, back-trajectory and upwind fires">
          <div className="block-head">
            <h3 className="block-title">Where the air came from</h3>
            <span className="wind-readout">
              {windDir == null || windSpeed == null
                ? 'Wind unavailable'
                : windSpeed < 0.5
                  ? 'Nearly calm'
                  : `From ${compassName(windDir)} · ${windSpeed.toFixed(1)} m/s`}
            </span>
          </div>

          <div className="wind-row">
            <svg
              className={`wind-dial ${windSpeed != null && windSpeed < 0.5 ? 'is-calm' : ''}`}
              viewBox="0 0 44 44"
              aria-hidden="true"
            >
              <circle cx="22" cy="22" r="19" fill="none" stroke="currentColor" strokeOpacity="0.18" />
              <circle cx="22" cy="22" r="14.5" fill="none" stroke="currentColor" strokeOpacity="0.09" />
              <text x="22" y="6.4" textAnchor="middle" className="wind-dial__north">N</text>
              <g transform={`rotate(${dialRotation} 22 22)`}>
                <path
                  d="M22 10.5V33.5M15.8 18.2 22 10.5l6.2 7.7"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
              <circle cx="22" cy="22" r="2.1" fill="#F2ECDD" stroke="currentColor" strokeWidth="1.3" />
            </svg>
            <div className="wind-row__text">
              {trajectoryReady && trajectorySummary && trajectory ? (
                <>
                  <p>
                    Air arriving here at {formatIstTime(validIso)} IST traces back 48 hours to roughly{' '}
                    <strong>{Math.round(trajectorySummary.netKm)} km</strong> to the{' '}
                    <strong>{trajectorySummary.compass}</strong> of {city.name}.
                  </p>
                  <p className="wind-row__sub">
                    Path length {Math.round(trajectorySummary.pathKm)} km · {trajectory.path.length} steps from
                    the 10 m wind field.
                  </p>
                </>
              ) : (
                <p>
                  Back-trajectories are drawn for past hours only. Switch to <strong>Origins</strong> to see
                  where arriving air travelled.
                </p>
              )}
            </div>
          </div>

          {trajectoryReady && (
            <div className="block-actions">
              <button
                type="button"
                className={`btn btn--small ${trajectoryShown ? 'btn--active' : ''}`}
                onClick={onToggleTrajectory}
                aria-pressed={trajectoryShown}
              >
                {trajectoryShown ? 'Hide smoke plume' : 'Show smoke plume'}
              </button>
              <button type="button" className="btn btn--small" onClick={onFitTrajectory}>
                Zoom to origin
              </button>
            </div>
          )}

          <div className="upwind">
            <div className="upwind__head">
              <h4 className="upwind__title">Upwind fire detections</h4>
              {upwindAvailable && !windCalm && <span className="upwind__count">{upwind.length} in cone</span>}
            </div>
            {!upwindAvailable ? (
              <p className="block-note">Fire detections are hidden in forecast mode.</p>
            ) : windCalm ? (
              <p className="block-note">
                Wind is too light to define an upwind cone at this hour. Try another hour on the timeline.
              </p>
            ) : upwind.length === 0 ? (
              <p className="block-note">
                No satellite fire detections within 600 km inside the 50° upwind cone in the previous 24 hours.
              </p>
            ) : (
              <ul className="fire-list">
                {upwind.map((item, index) => (
                  <li key={`${item.fire.lat}-${item.fire.lon}-${item.fire.acquiredAt}-${index}`}>
                    <span className="fire-list__dist">
                      <strong>{Math.round(item.distanceKm)} km</strong>
                      <small>{compass16(item.bearing)} of city</small>
                    </span>
                    <span className="fire-list__bar" aria-hidden="true" />
                    <span className="fire-list__meta">
                      <strong>{Math.round(item.fire.frp)} MW</strong>
                      <small>
                        {satelliteName(item.fire.satellite)} · {item.fire.confidence} ·{' '}
                        {formatIstTime(item.fire.acquiredAt)} IST
                      </small>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="block-note block-note--tight">
              Screening estimate from 10 m winds, no chemistry or vertical mixing. Upwind detections are
              consistent with smoke transport, not proof that a fire caused this reading.
            </p>
          </div>
        </section>

        <section className="field-block" aria-label="Conditions at this hour">
          <h3 className="block-title">Conditions at this hour</h3>
          <dl className="conditions">
            <div>
              <dt>Temperature</dt>
              <dd>
                {temp == null ? '—' : temp.toFixed(1)} <small>{units.temp ?? '°C'}</small>
              </dd>
            </div>
            <div>
              <dt>Humidity</dt>
              <dd>
                {humidity == null ? '—' : Math.round(humidity)} <small>{units.humidity ?? '%'}</small>
              </dd>
            </div>
            <div>
              <dt>Wind</dt>
              <dd>
                {windSpeed == null ? '—' : windSpeed.toFixed(1)}{' '}
                <small>
                  {units.windSpeed ?? 'm/s'}
                  {windDir != null && windSpeed != null && windSpeed >= 0.5 ? ` ${compass16(windDir)}` : ''}
                </small>
              </dd>
            </div>
            <div>
              <dt>Rain</dt>
              <dd>
                {rain == null ? '—' : rain.toFixed(1)} <small>{units.rain ?? 'mm'}</small>
              </dd>
            </div>
          </dl>
        </section>

        <footer className="field-card__foot">
          <p>
            <span className={`prov-dot ${isDemo ? 'is-demo' : 'is-live'}`} aria-hidden="true" />
            {isDemo ? 'Demo snapshot' : 'Live from Supabase'} · CAMS air quality · Open-Meteo weather · NASA
            FIRMS fires
          </p>
          {isDemo && (
            <p>
              Snapshot built {formatValidTime(meta.generatedAt)}. Forecast hours use CAMS guidance, not the
              VAYU-LightGBM model.
            </p>
          )}
          {city.validationIssues > 0 && (
            <p>
              {city.validationIssues} hourly {city.validationIssues === 1 ? 'value was' : 'values were'} rejected
              by range checks and left blank rather than filled.
            </p>
          )}
        </footer>
      </div>
    </aside>
  );
}
