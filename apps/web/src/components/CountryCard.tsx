import type { CarbonCountry, CarbonData, CarbonMeasure } from '../data/carbon';
import {
  CARBON_MEASURES,
  FUEL_MIX,
  SECTORS,
  carbonColor,
  carbonMeasureValue,
  carbonCap,
  formatCarbon,
} from '../data/carbon';

interface CountryCardProps {
  country: CarbonCountry | null;
  carbon: CarbonData | null;
  measure: CarbonMeasure;
  sheetOpen: boolean;
  onToggleSheet(): void;
}

function mixRows(
  items: Array<{ key: string; label: string; value: number | null }>,
): { rows: Array<{ key: string; label: string; value: number; share: number }>; max: number } {
  const positive = items.filter(
    (item): item is { key: string; label: string; value: number } =>
      item.value != null && item.value > 0,
  );
  const total = positive.reduce((sum, item) => sum + item.value, 0);
  const max = positive.reduce((m, item) => Math.max(m, item.value), 1);
  const rows = positive
    .map((item) => ({
      key: item.key,
      label: item.label,
      value: item.value,
      share: total > 0 ? item.value / total : 0,
    }))
    .sort((a, b) => b.value - a.value);
  return { rows, max };
}

/** Paper card for the Carbon lens: OWID territorial annual emissions for one country. */
export function CountryCard({ country, carbon, measure, sheetOpen, onToggleSheet }: CountryCardProps) {
  const meta = carbon?.meta;
  const cap = carbon ? carbonCap(carbon.countries, measure) : 1;

  return (
    <aside className="field-card country-card" aria-label="Country carbon card">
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
        {!country || !carbon ? (
          <p className="block-note">
            Select a country on the globe, in the rail list or through search to open its carbon
            card.
          </p>
        ) : (
          <>
            <header className="field-card__head">
              <div>
                <p className="field-card__place">
                  Country · {country.iso3}
                  {country.population != null
                    ? ` · ${(country.population / 1e6).toFixed(0)}M people`
                    : ''}
                </p>
                <h2 className="field-card__name">{country.name}</h2>
              </div>
              <span className="carbon-year" title="Year of the emissions figure">
                {country.year ?? '—'}
              </span>
            </header>

            <p className="field-card__when">
              Territorial annual emissions · {country.year ?? '—'} · not the CO₂ in the air today
            </p>

            <div className="metric">
              <div className="metric__main">
                <span className="metric__value">
                  <span
                    className="carbon-swatch"
                    style={{ background: carbonColor(carbonMeasureValue(country, measure), cap) }}
                    aria-hidden="true"
                  />
                  {formatCarbon(country.co2, 'total')}
                </span>
                <span className="metric__unit">
                  CO₂ / yr <small>{country.year ?? '—'}</small>
                </span>
              </div>
              <div className="metric__side">
                <div className="metric__sub">
                  <span className="metric__sub-label">per person</span>
                  <span className="metric__sub-value">
                    {country.co2PerCapita == null ? '—' : `${country.co2PerCapita.toFixed(1)} t`}
                  </span>
                </div>
                <div className="metric__sub">
                  <span className="metric__sub-label">share of world</span>
                  <span className="metric__sub-value">
                    {country.shareGlobalPct == null ? '—' : `${country.shareGlobalPct.toFixed(1)}%`}
                  </span>
                </div>
                <div className="metric__sub">
                  <span className="metric__sub-label">cumulative since 1750</span>
                  <span className="metric__sub-value">
                    {country.cumulativeCo2 == null
                      ? '—'
                      : `${(country.cumulativeCo2 / 1000).toFixed(1)} Gt`}
                  </span>
                </div>
                <div className="metric__sub">
                  <span className="metric__sub-label">change since 1990</span>
                  <span
                    className={`metric__sub-value ${
                      country.co2ChangeSince1990Pct == null
                        ? ''
                        : country.co2ChangeSince1990Pct > 0
                          ? 'is-up'
                          : 'is-down'
                    }`}
                  >
                    {country.co2ChangeSince1990Pct == null
                      ? '—'
                      : `${country.co2ChangeSince1990Pct > 0 ? '+' : ''}${country.co2ChangeSince1990Pct.toFixed(0)}%`}
                  </span>
                </div>
              </div>
            </div>

            {(() => {
              const fuel = mixRows(
                FUEL_MIX.map((item) => ({
                  key: item.key,
                  label: item.label,
                  value: country.fuelMix[item.key],
                })),
              );
              const sector = mixRows(
                SECTORS.map((item) => ({
                  key: item.key,
                  label: item.label,
                  value: country.sectors[item.key],
                })),
              );
              return (
                <>
                  <section className="field-block" aria-label="Fuel mix, CO2 only">
                    <h3 className="field-block__title">Fuel mix · CO₂ only</h3>
                    <p className="block-note">
                      {country.year ?? '—'} · Mt CO₂ / yr · CO₂ only, never CO₂e
                    </p>
                    {fuel.rows.length ? (
                      <ul className="carbon-mix">
                        {fuel.rows.map((row) => (
                          <li key={row.key} className="carbon-mix__row">
                            <span className="carbon-mix__label">{row.label}</span>
                            <span className="carbon-mix__track" aria-hidden="true">
                              <span
                                className="carbon-mix__fill"
                                style={{
                                  width: `${Math.max(2, (row.value / fuel.max) * 100)}%`,
                                }}
                              />
                            </span>
                            <span className="carbon-mix__value">
                              {Math.round(row.value)} <small>{(row.share * 100).toFixed(0)}%</small>
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="block-note">No fuel mix reported for this country.</p>
                    )}
                    {country.fuelMix.landUseChange != null &&
                    country.fuelMix.landUseChange < 0 ? (
                      <p className="block-note">
                        Land-use change is a net sink of {Math.round(Math.abs(country.fuelMix.landUseChange))} Mt
                        CO₂ and is left out of the bars.
                      </p>
                    ) : null}
                  </section>

                  <section className="field-block" aria-label="Sector split, total greenhouse gases">
                    <h3 className="field-block__title">Sector split · total GHG (CO₂e)</h3>
                    <p className="block-note">
                      {country.sectorYear ?? '—'} · Mt CO₂e / yr · total greenhouse gases, a separate
                      composition from the fuel mix
                    </p>
                    {sector.rows.length ? (
                      <ul className="carbon-mix">
                        {sector.rows.map((row) => (
                          <li key={row.key} className="carbon-mix__row">
                            <span className="carbon-mix__label">{row.label}</span>
                            <span className="carbon-mix__track" aria-hidden="true">
                              <span
                                className="carbon-mix__fill carbon-mix__fill--sector"
                                style={{
                                  width: `${Math.max(2, (row.value / sector.max) * 100)}%`,
                                }}
                              />
                            </span>
                            <span className="carbon-mix__value">
                              {Math.round(row.value)} <small>{(row.share * 100).toFixed(0)}%</small>
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="block-note">No sector split reported for this country.</p>
                    )}
                  </section>
                </>
              );
            })()}

            <footer className="field-card__foot">
              <p>
                Source: {meta?.attribution ?? 'Our World in Data — CO₂ and Greenhouse Gas Emissions'}
                {' · '}
                {meta?.licence ?? 'CC BY 4.0'} · {meta?.dataset ?? 'OWID CO2 dataset'}
              </p>
              <p>
                Emissions are territorial and annual — they are not the CO₂ in the air at a place
                today. {CARBON_MEASURES[measure].legendTitle} shown.
              </p>
            </footer>
          </>
        )}
      </div>
    </aside>
  );
}
