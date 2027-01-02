import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { City } from '../data/types';
import { bandForPm25 } from '../data/aqi';
import {
  carbonMeasureValue,
  formatCarbon,
  type CarbonCountry,
  type CarbonMeasure,
} from '../data/carbon';
import { formatPm25 } from '../lib/format';
import { SearchIcon } from './Icons';

interface SearchPaletteProps {
  open: boolean;
  cities: City[];
  hourIdx: number;
  nowIdx: number;
  selectedId: string;
  onSelect(id: string): void;
  onClose(): void;
  /** When present, the palette searches world countries instead of cities (Carbon lens). */
  countries?: CarbonCountry[];
  countryMeasure?: CarbonMeasure;
  countryIso?: string | null;
  onSelectCountry?(iso3: string): void;
}

export function SearchPalette({
  open,
  cities,
  hourIdx,
  nowIdx,
  selectedId,
  onSelect,
  onClose,
  countries,
  countryMeasure = 'total',
  countryIso = null,
  onSelectCountry,
}: SearchPaletteProps) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const countryMode = Boolean(countries && countries.length && onSelectCountry);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (countryMode && countries) {
      const base = countries
        .map((country) => ({
          country,
          value: carbonMeasureValue(country, countryMeasure),
        }))
        .sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
      if (!needle) return base;
      return base.filter(
        (item) =>
          item.country.name.toLowerCase().includes(needle) ||
          item.country.iso3.toLowerCase().includes(needle),
      );
    }
    const base = cities
      .map((city) => ({ city, value: city.series.pm25[hourIdx] ?? null }))
      .sort((a, b) => a.city.name.localeCompare(b.city.name));
    if (!needle) return base;
    return base.filter(
      (item) =>
        item.city.name.toLowerCase().includes(needle) ||
        item.city.state.toLowerCase().includes(needle) ||
        item.city.id.includes(needle),
    );
  }, [cities, countries, countryMode, countryMeasure, hourIdx, query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    el?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  if (!open) return null;

  const clampActive = (index: number) => Math.min(Math.max(index, 0), Math.max(0, results.length - 1));

  const optionId = (index: number) => {
    const item = results[index];
    if (!item) return undefined;
    return 'country' in item ? `palette-option-${item.country.iso3}` : `palette-option-${item.city.id}`;
  };

  const pick = (index: number) => {
    const item = results[index];
    if (!item) return;
    if ('country' in item) onSelectCountry?.(item.country.iso3);
    else onSelect(item.city.id);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((i) => clampActive(i + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((i) => clampActive(i - 1));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActive(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActive(Math.max(0, results.length - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      pick(active);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };

  const hourLabel = hourIdx === nowIdx ? 'now' : hoursOffset(hourIdx - nowIdx);

  return (
    <div className="palette-backdrop" onMouseDown={onClose} role="presentation">
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label={countryMode ? 'Search countries' : 'Search cities'}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="palette__input-row">
          <SearchIcon size={19} />
          <input
            ref={inputRef}
            type="text"
            className="palette__input"
            placeholder={
              countryMode ? 'Search countries by name or ISO code…' : 'Search 40 cities by name or state…'
            }
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={optionId(active)}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="palette__kbd">esc</kbd>
        </div>

        {results.length > 0 ? (
          <ul className="palette__list" id="palette-results" role="listbox" ref={listRef}>
            {results.map((item, index) => {
              if ('country' in item) {
                const country = item.country;
                const current = country.iso3 === countryIso;
                return (
                  <li
                    key={country.iso3}
                    id={`palette-option-${country.iso3}`}
                    role="option"
                    aria-selected={index === active}
                    className={`palette__item ${index === active ? 'is-active' : ''} ${current ? 'is-current' : ''}`}
                    onMouseEnter={() => setActive(index)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => onSelectCountry?.(country.iso3)}
                  >
                    <span className="palette__band" style={{ background: '#D9A21B' }} />
                    <span className="palette__name">
                      <strong>{country.name}</strong>
                      <small>
                        {country.iso3} · {country.year ?? '—'}
                      </small>
                    </span>
                    <span className="palette__value">
                      {formatCarbon(item.value, countryMeasure)}{' '}
                      <small>{countryMeasure === 'total' ? 'Mt CO₂' : 't / person'}</small>
                    </span>
                    {current && <span className="palette__here">viewing</span>}
                  </li>
                );
              }
              const city = item.city;
              const band = bandForPm25(item.value);
              return (
                <li
                  key={city.id}
                  id={`palette-option-${city.id}`}
                  role="option"
                  aria-selected={index === active}
                  className={`palette__item ${index === active ? 'is-active' : ''} ${city.id === selectedId ? 'is-current' : ''}`}
                  onMouseEnter={() => setActive(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => onSelect(city.id)}
                >
                  <span className="palette__band" style={{ background: band?.color ?? '#8A8F86' }} />
                  <span className="palette__name">
                    <strong>{city.name}</strong>
                    <small>{city.state}</small>
                  </span>
                  <span className="palette__value">
                    {formatPm25(item.value)} <small>µg/m³</small>
                  </span>
                  {city.id === selectedId && <span className="palette__here">viewing</span>}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="palette__empty">
            {countryMode
              ? `No country matches “${query.trim()}”. Try “India”, “China” or a three-letter ISO code.`
              : `No city or state matches “${query.trim()}”. Try “Delhi”, “Kerala” or clear the search.`}
          </p>
        )}

        <div className="palette__foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
          <span><kbd>↵</kbd> {countryMode ? 'open country' : 'open city'}</span>
          <span><kbd>esc</kbd> close</span>
          <span className="palette__foot-note">
            {countryMode
              ? 'OWID CO₂ · territorial, annual'
              : `PM2.5 ${hourLabel === 'now' ? 'now' : hourLabel} · CPCB bands`}
          </span>
        </div>
      </div>
    </div>
  );
}

function hoursOffset(offset: number): string {
  const sign = offset > 0 ? '+' : '−';
  return `${sign}${Math.abs(offset)} h`;
}
