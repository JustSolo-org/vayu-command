import { useMemo } from 'react';
import type { AtlasData, LayerState, Mode } from '../data/types';
import { AQI_BANDS, bandForPm25 } from '../data/aqi';
import type { LiveNational } from '../lib/national';
import { formatDelta, formatPm25 } from '../lib/format';
import { ArrowDownIcon, ArrowUpIcon, CloseIcon } from './Icons';
import { Sparkline } from './Sparkline';

interface LeftPanelProps {
  data: AtlasData;
  hourIdx: number;
  mode: Mode;
  live: LiveNational;
  selectedId: string;
  hoveredId: string | null;
  layers: LayerState;
  trajectoryOn: boolean;
  mobileOpen: boolean;
  onCloseMobile(): void;
  onSelectCity(id: string): void;
  onHoverCity(id: string | null): void;
  onToggleLayer(key: keyof LayerState): void;
}

const BAND_RANGES: Record<string, string> = {
  good: '≤ 30',
  satisfactory: '31–60',
  moderate: '61–90',
  poor: '91–120',
  'very-poor': '121–250',
  severe: '> 250',
};

const LAYER_META: Array<{ key: keyof LayerState; label: string; disabledInForecast?: boolean }> = [
  { key: 'columns', label: 'PM2.5 columns' },
  { key: 'fires', label: 'Fire detections', disabledInForecast: true },
  { key: 'wind', label: 'Wind streamlines' },
  { key: 'trajectory', label: '48 h plume', disabledInForecast: true },
];

export function LeftPanel({
  data,
  hourIdx,
  mode,
  live,
  selectedId,
  hoveredId,
  layers,
  trajectoryOn,
  mobileOpen,
  onCloseMobile,
  onSelectCity,
  onHoverCity,
  onToggleLayer,
}: LeftPanelProps) {
  const { cities, national, meta } = data;
  const band = bandForPm25(live.median);

  const medianDelta = useMemo(() => {
    if (hourIdx < 24) return null;
    const prev = national.medianSeries[hourIdx - 24];
    if (prev == null || live.median == null) return null;
    return live.median - prev;
  }, [hourIdx, national.medianSeries, live.median]);

  const rows = useMemo(() => {
    const list = cities.map((city) => {
      const value = city.series.pm25[hourIdx] ?? null;
      const prev = hourIdx >= 24 ? (city.series.pm25[hourIdx - 24] ?? null) : null;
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
  }, [cities, hourIdx]);

  const worst = live.worstCityId ? cities.find((c) => c.id === live.worstCityId) : null;
  const sortedBands = AQI_BANDS;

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

      <section className="national" aria-label="National air quality now">
        <div className="national__head">
          <h2 className="section-title section-title--dark">National pulse</h2>
          <span className="national__stamp">{meta.timezone === 'Asia/Kolkata' ? 'IST' : meta.timezone}</span>
        </div>

        <div className="national__metric">
          <div className="national__figure">
            <span className="national__value">{formatPm25(live.median)}</span>
            <span className="national__unit">
              µg/m³
              <small>median PM2.5 · {live.reporting} of {live.total} cities</small>
            </span>
          </div>
          {band && (
            <span className="national__band" style={{ color: band.color === '#2F7D5B' ? '#6CC79A' : band.color }}>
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
              <span>{formatDelta(medianDelta, 1)} µg/m³</span>
              <span className="muted">since 24 h ago</span>
            </>
          ) : (
            <span className="muted">No 24 h comparison at this hour</span>
          )}
          {worst && live.max != null && (
            <span className="national__worst">
              Highest: {worst.name} <strong>{formatPm25(live.max)}</strong>
            </span>
          )}
        </div>

        <div className="national__spark">
          <Sparkline
            values={national.medianSeries}
            markerIndex={hourIdx}
            color="#93DACD"
            forecastColor="#FF6A3D"
            width={276}
            height={56}
            ariaLabel="National median PM2.5, 48 hours observed and up to 72 hours ahead"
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
            aria-label={sortedBands
              .map((b) => `${b.label}: ${live.bandCounts[b.id] ?? 0} cities`)
              .join(', ')}
          >
            {sortedBands.map((b) => {
              const count = live.bandCounts[b.id] ?? 0;
              if (!count) return null;
              return (
                <span
                  key={b.id}
                  className="bands__seg"
                  style={{ flexGrow: count, background: b.color }}
                  title={`${b.label}: ${count}`}
                />
              );
            })}
          </div>
          <ul className="bands__legend">
            {sortedBands.map((b) => (
              <li key={b.id}>
                <span className="dot" style={{ background: b.color }} />
                <span className="bands__name">{b.label}</span>
                <span className="bands__range">{BAND_RANGES[b.id]}</span>
                <span className="bands__count">{live.bandCounts[b.id] ?? 0}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="watch" aria-label="City watchlist">
        <div className="watch__head">
          <h2 className="section-title section-title--dark">City watchlist</h2>
          <span className="watch__sort">PM2.5 · highest first</span>
        </div>
        <ul className="watch__list">
          {rows.map((row, index) => {
            const rowBand = bandForPm25(row.value);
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
                  aria-label={`${row.city.name}, ${row.city.state}: ${row.value == null ? 'no reading' : `${Math.round(row.value)} micrograms per cubic metre PM2.5, ${rowBand?.label}`}`}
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
                    <span className="watch-row__value">{row.value == null ? '—' : Math.round(row.value)}</span>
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
    </aside>
  );
}
