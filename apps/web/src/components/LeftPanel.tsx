import { useMemo } from 'react';
import type { AtlasData, LayerState, Mode } from '../data/types';
import {
  POLLUTANTS,
  POLLUTANT_BY_KEY,
  bandForPollutant,
  formatPollutantValue,
  medianOf,
  pollutantLegend,
  pollutantNationalSeries,
  ratioFor,
  type PollutantKey,
} from '../data/pollutants';
import {
  CARBON_MEASURES,
  CARBON_RAMP,
  carbonCap,
  carbonColor,
  carbonMeasureValue,
  countriesByMeasure,
  formatCarbon,
  type CarbonData,
  type CarbonMeasure,
} from '../data/carbon';
import { formatDelta } from '../lib/format';
import { ArrowDownIcon, ArrowUpIcon, CloseIcon } from './Icons';
import { Sparkline } from './Sparkline';

export type LensKey = 'air' | 'carbon';

const LENS_META: Array<{ key: LensKey | 'fire'; label: string; planned?: boolean }> = [
  { key: 'air', label: 'Air' },
  { key: 'fire', label: 'Fire', planned: true },
  { key: 'carbon', label: 'Carbon' },
];

interface LeftPanelProps {
  data: AtlasData;
  hourIdx: number;
  mode: Mode;
  selectedId: string;
  hoveredId: string | null;
  layers: LayerState;
  trajectoryOn: boolean;
  pollutant: PollutantKey;
  background: number | null;
  mobileOpen: boolean;
  onCloseMobile(): void;
  onSelectCity(id: string): void;
  onHoverCity(id: string | null): void;
  onToggleLayer(key: keyof LayerState): void;
  onPollutant(key: PollutantKey): void;
  lens: LensKey;
  onLens(key: LensKey): void;
  carbon: CarbonData | null;
  carbonMeasure: CarbonMeasure;
  carbonCountry: string | null;
  onCarbonMeasure(measure: CarbonMeasure): void;
  onSelectCountry(iso3: string): void;
}

const LAYER_META: Array<{ key: keyof LayerState; label: string; disabledInForecast?: boolean }> = [
  { key: 'columns', label: 'PM2.5 columns' },
  { key: 'fires', label: 'Fire detections', disabledInForecast: true },
  { key: 'wind', label: 'Wind streamlines' },
  { key: 'trajectory', label: '48 h plume', disabledInForecast: true },
];

function ratioLabel(key: PollutantKey, value: number | null, background: number | null): string {
  const def = POLLUTANT_BY_KEY[key];
  if (value == null) return 'no reading';
  if (def.encoding === 'guideline') {
    const ratio = ratioFor(def, value);
    return ratio == null ? '' : `${ratio.toFixed(1)}× guideline`;
  }
  if (def.encoding === 'background') {
    const ratio = ratioFor(def, value, background);
    return ratio == null ? 'vs bg' : `${ratio.toFixed(2)}× vs bg`;
  }
  return def.encoding === 'opacity' ? 'optical depth' : '';
}

export function LeftPanel({
  data,
  hourIdx,
  mode,
  selectedId,
  hoveredId,
  layers,
  trajectoryOn,
  pollutant,
  background,
  mobileOpen,
  onCloseMobile,
  onSelectCity,
  onHoverCity,
  onToggleLayer,
  onPollutant,
  lens,
  onLens,
  carbon,
  carbonMeasure,
  carbonCountry,
  onCarbonMeasure,
  onSelectCountry,
}: LeftPanelProps) {
  const { cities, meta } = data;
  const def = POLLUTANT_BY_KEY[pollutant];

  const carbonRows = useMemo(
    () => (carbon ? countriesByMeasure(carbon.countries, carbonMeasure).slice(0, 12) : []),
    [carbon, carbonMeasure],
  );
  const carbonCapValue = useMemo(
    () => carbonCap(carbon?.countries ?? [], carbonMeasure),
    [carbon, carbonMeasure],
  );

  const series = useMemo(
    () => pollutantNationalSeries(cities, pollutant, meta.hours.length),
    [cities, pollutant, meta.hours.length],
  );

  const liveMedian = series[hourIdx] ?? null;
  const reporting = cities.filter((city) => city.series[def.series][hourIdx] != null).length;
  const band = bandForPollutant(def, liveMedian, background);

  const medianDelta = useMemo(() => {
    if (hourIdx < 24) return null;
    const prev = series[hourIdx - 24];
    if (prev == null || liveMedian == null) return null;
    return liveMedian - prev;
  }, [hourIdx, series, liveMedian]);

  const pollutantMedians = useMemo(() => {
    const out = {} as Record<PollutantKey, number | null>;
    for (const item of POLLUTANTS) {
      out[item.key] = medianOf(cities.map((city) => city.series[item.series][hourIdx] ?? null));
    }
    return out;
  }, [cities, hourIdx]);

  const rows = useMemo(() => {
    const list = cities.map((city) => {
      const value = city.series[def.series][hourIdx] ?? null;
      const prev = hourIdx >= 24 ? (city.series[def.series][hourIdx - 24] ?? null) : null;
      return {
        city,
        value,
        delta: value != null && prev != null ? value - prev : null,
      };
    });
    list.sort((a, b) => {
      if (a.value == null && b.value == null) return a.city.name.localeCompare(b.city.name);
      if (a.value == null) return 1;
      if (b.value == null) return -1;
      return b.value - a.value || a.city.name.localeCompare(b.city.name);
    });
    return list;
  }, [cities, def.series, hourIdx]);

  const worst = rows[0] ?? null;
  const legend = useMemo(
    () => pollutantLegend(def, cities, hourIdx, background),
    [def, cities, hourIdx, background],
  );
  const deltaDigits = def.digits > 0 ? def.digits : 1;

  return (
    <aside
      className={`left-panel ${mobileOpen ? 'is-open' : ''}`}
      aria-label="National air quality and city watchlist"
    >
      <div className="left-panel__mobile-head">
        <span>National overview &amp; cities</span>
        <button type="button" onClick={onCloseMobile} aria-label="Close cities panel">
          <CloseIcon size={18} />
        </button>
      </div>

      <nav className="lens-nav" aria-label="Lens">
        {LENS_META.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`lens-nav__btn ${lens === item.key ? 'is-active' : ''}`}
            aria-pressed={lens === item.key}
            disabled={item.planned}
            title={item.planned ? 'Fire lens is planned' : undefined}
            onClick={() => {
              if (!item.planned && item.key !== 'fire') onLens(item.key);
            }}
          >
            {item.label}
            {item.planned && <small>planned</small>}
          </button>
        ))}
      </nav>

      {lens === 'air' ? (
        <>
      <section className="national" aria-label={`National ${def.label} now`}>
        <div className="national__head">
          <h2 className="section-title section-title--dark">National pulse</h2>
          <span className="national__stamp">{meta.timezone === 'Asia/Kolkata' ? 'IST' : meta.timezone}</span>
        </div>

        <div className="national__metric">
          <div className="national__figure">
            <span className="national__value">{formatPollutantValue(def, liveMedian)}</span>
            <span className="national__unit">
              {def.unit}
              <small>
                median {def.label} · {reporting} of {cities.length} cities
              </small>
            </span>
          </div>
          {band && (
            <span
              className="national__band"
              style={{ color: band.color === '#2F7D5B' ? '#6CC79A' : band.color }}
            >
              <span className="dot" style={{ background: band.color }} />
              {band.label}
            </span>
          )}
        </div>

        <div className="national__delta">
          {medianDelta != null ? (
            <>
              {medianDelta > 0.5 ? (
                <ArrowUpIcon size={13} />
              ) : medianDelta < -0.5 ? (
                <ArrowDownIcon size={13} />
              ) : null}
              <span>
                {formatDelta(medianDelta, deltaDigits)} {def.unit}
              </span>
              <span className="muted">since 24 h ago</span>
            </>
          ) : (
            <span className="muted">No 24 h comparison at this hour</span>
          )}
          {worst && worst.value != null && (
            <span className="national__worst">
              Highest: {worst.city.name}{' '}
              <strong>{formatPollutantValue(def, worst.value)}</strong>
            </span>
          )}
        </div>

        <div className="national__spark">
          <Sparkline
            values={series}
            markerIndex={hourIdx}
            color="#93DACD"
            forecastColor="#FF6A3D"
            width={276}
            height={56}
            ariaLabel={`National median ${def.label}, 48 hours observed and up to 72 hours ahead`}
          />
          <div className="national__spark-axis" aria-hidden="true">
            <span>−48h</span>
            <span>Now</span>
            <span>+72h</span>
          </div>
        </div>

        <div className="bands">
          <div
            className="bands__bar"
            role="img"
            aria-label={legend.map((b) => `${b.label}: ${b.count} cities`).join(', ')}
          >
            {legend.map((b) => {
              if (!b.count) return null;
              return (
                <span
                  key={b.id}
                  className="bands__seg"
                  style={{ flexGrow: b.count, background: b.color }}
                  title={`${b.label}: ${b.count}`}
                />
              );
            })}
          </div>
          <ul className="bands__legend">
            {legend.map((b) => (
              <li key={b.id}>
                <span className="dot" style={{ background: b.color }} />
                <span className="bands__name">{b.label}</span>
                <span className="bands__range">{b.range}</span>
                <span className="bands__count">{b.count}</span>
              </li>
            ))}
          </ul>
          <p className="bands__note">{def.referenceLabel}</p>
        </div>
      </section>

      <section className="pollutants" aria-label="Air lens pollutant selector">
        <div className="pollutants__head">
          <h2 className="section-title section-title--dark">Air lens</h2>
          <span className="pollutants__note">select a pollutant</span>
        </div>
        <ul className="pollutants__list" role="list">
          {POLLUTANTS.map((item) => {
            const value = pollutantMedians[item.key];
            const itemBand = bandForPollutant(item, value, background);
            const active = item.key === pollutant;
            const caption = ratioLabel(item.key, value, background);
            return (
              <li key={item.key}>
                <button
                  type="button"
                  className={`pollutant-row ${active ? 'is-active' : ''}`}
                  aria-pressed={active}
                  onClick={() => onPollutant(item.key)}
                >
                  <span
                    className="pollutant-row__dot"
                    style={{ background: itemBand?.color ?? '#4A5A57' }}
                    aria-hidden="true"
                  />
                  <span className="pollutant-row__label">{item.label}</span>
                  <span className="pollutant-row__value">
                    {formatPollutantValue(item, value)}
                    <small>{item.unit}</small>
                  </span>
                  {caption && <span className="pollutant-row__caption">{caption}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="watch" aria-label="City watchlist">
        <div className="watch__head">
          <h2 className="section-title section-title--dark">City watchlist</h2>
          <span className="watch__sort">{def.label} · highest first</span>
        </div>
        <ul className="watch__list">
          {rows.map((row, index) => {
            const rowBand = bandForPollutant(def, row.value, background);
            const isSelected = row.city.id === selectedId;
            const isHovered = row.city.id === hoveredId;
            return (
              <li key={row.city.id}>
                <button
                  type="button"
                  className={`watch-row ${isSelected ? 'is-selected' : ''} ${isHovered && !isSelected ? 'is-hovered' : ''}`}
                  onClick={() => onSelectCity(row.city.id)}
                  onMouseEnter={() => onHoverCity(row.city.id)}
                  onMouseLeave={() => onHoverCity(null)}
                  onFocus={() => onHoverCity(row.city.id)}
                  onBlur={() => onHoverCity(null)}
                  aria-pressed={isSelected}
                  aria-label={`${row.city.name}, ${row.city.state}: ${row.value == null ? 'no reading' : `${formatPollutantValue(def, row.value)} ${def.unit} ${def.label}, ${rowBand?.label ?? ''}`}`}
                >
                  <span className="watch-row__rank">{String(index + 1).padStart(2, '0')}</span>
                  <span
                    className="watch-row__bar"
                    style={{ background: rowBand?.color ?? '#4A5A57' }}
                    aria-hidden="true"
                  />
                  <span className="watch-row__name">
                    <strong>{row.city.name}</strong>
                    <small>{row.city.state}</small>
                  </span>
                  <span className="watch-row__figures">
                    <span className="watch-row__value">
                      {row.value == null ? '—' : formatPollutantValue(def, row.value)}
                    </span>
                    {row.delta != null && Math.abs(row.delta) >= 1 ? (
                      <small
                        className={`watch-row__delta ${row.delta > 0 ? 'is-up' : 'is-down'}`}
                        title="Change since 24 hours earlier"
                      >
                        {row.delta > 0 ? '▲' : '▼'} {Math.abs(Math.round(row.delta))}
                      </small>
                    ) : (
                      <small className="watch-row__delta is-flat">24h</small>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
        </>
      ) : (
        <>
          <section className="national" aria-label="Carbon emissions">
            <div className="national__head">
              <h2 className="section-title section-title--dark">Carbon lens</h2>
              <span className="national__stamp">{carbon?.world.year ?? '—'}</span>
            </div>
            <div className="national__metric">
              <div className="national__figure">
                <span className="national__value">
                  {carbon ? (carbon.world.co2 / 1000).toFixed(2) : '—'}
                </span>
                <span className="national__unit">
                  Gt CO₂ / yr
                  <small>
                    world total · {carbon?.world.year ?? '—'} · territorial, annual
                  </small>
                </span>
              </div>
            </div>
            <p className="bands__note">
              Our World in Data CO₂ dataset (CC BY 4.0). Country fills and fountains show the
              selected measure. Emissions are territorial and annual — not the CO₂ in the air at a
              place today.
            </p>
          </section>

          <section className="pollutants" aria-label="Carbon measure">
            <div className="pollutants__head">
              <h2 className="section-title section-title--dark">Measure</h2>
              <span className="pollutants__note">total ↔ per person</span>
            </div>
            <div className="carbon-toggle" role="group" aria-label="Carbon measure">
              {(['total', 'perCapita'] as const).map((measure) => (
                <button
                  key={measure}
                  type="button"
                  className={`carbon-toggle__btn ${carbonMeasure === measure ? 'is-active' : ''}`}
                  aria-pressed={carbonMeasure === measure}
                  onClick={() => onCarbonMeasure(measure)}
                >
                  {CARBON_MEASURES[measure].label}
                </button>
              ))}
            </div>
            <div className="bands">
              <div
                className="bands__bar bands__bar--ramp"
                style={{ background: `linear-gradient(90deg, ${CARBON_RAMP.join(', ')})` }}
                role="img"
                aria-label={`${CARBON_MEASURES[carbonMeasure].legendTitle} colour ramp`}
              />
              <div className="carbon-ramp__axis" aria-hidden="true">
                <span>0</span>
                <span>{formatCarbon(carbonCapValue, carbonMeasure)} · 95th pct cap</span>
              </div>
              <p className="bands__note">{CARBON_MEASURES[carbonMeasure].note}</p>
            </div>
          </section>

          <section className="watch" aria-label="Country emissions">
            <div className="watch__head">
              <h2 className="section-title section-title--dark">Top emitters</h2>
              <span className="watch__sort">{CARBON_MEASURES[carbonMeasure].label} · highest first</span>
            </div>
            <ul className="watch__list">
              {carbonRows.map((country, index) => {
                const value = carbonMeasureValue(country, carbonMeasure);
                const isSelected = country.iso3 === carbonCountry;
                return (
                  <li key={country.iso3}>
                    <button
                      type="button"
                      className={`watch-row ${isSelected ? 'is-selected' : ''}`}
                      onClick={() => onSelectCountry(country.iso3)}
                      aria-pressed={isSelected}
                      aria-label={`${country.name}: ${formatCarbon(value, carbonMeasure)} CO₂, ${country.year ?? ''}`}
                    >
                      <span className="watch-row__rank">{String(index + 1).padStart(2, '0')}</span>
                      <span
                        className="watch-row__bar"
                        style={{ background: carbonColor(value, carbonCapValue) }}
                        aria-hidden="true"
                      />
                      <span className="watch-row__name">
                        <strong>{country.name}</strong>
                        <small>
                          {carbonMeasure === 'total'
                            ? `${country.shareGlobalPct != null ? `${country.shareGlobalPct.toFixed(1)}% of world` : 'share n/a'} · ${country.year ?? ''}`
                            : `${country.year ?? ''}`}
                        </small>
                      </span>
                      <span className="watch-row__figures">
                        <span className="watch-row__value">{formatCarbon(value, carbonMeasure)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      )}

      {lens === 'air' && (
      <section className="layers" aria-label="Map layers">
        <div className="layers__head">
          <h2 className="section-title section-title--dark">Map layers</h2>
          <span className="layers__note">
            {mode === 'forecast'
              ? 'Fires and plume pause in forecast mode.'
              : mode === 'origins'
                ? 'Plume follows the selected city.'
                : 'Turn on the plume to trace arriving air.'}
          </span>
        </div>
        <div className="layers__grid">
          {LAYER_META.map((item) => {
            const disabled = Boolean(item.disabledInForecast) && mode === 'forecast';
            const on = disabled
              ? false
              : item.key === 'trajectory'
                ? trajectoryOn
                : layers[item.key];
            return (
              <button
                key={item.key}
                type="button"
                role="switch"
                aria-checked={on}
                disabled={disabled}
                className={`layer-toggle ${on ? 'is-on' : ''}`}
                onClick={() => onToggleLayer(item.key)}
              >
                <span className="layer-toggle__track" aria-hidden="true">
                  <span className="layer-toggle__knob" />
                </span>
                <span className="layer-toggle__label">{item.label}</span>
              </button>
            );
          })}
        </div>
      </section>
      )}
    </aside>
  );
}
