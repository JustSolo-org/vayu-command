import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { City } from '../data/types';
import { bandForPm25 } from '../data/aqi';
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
}

export function SearchPalette({
  open,
  cities,
  hourIdx,
  nowIdx,
  selectedId,
  onSelect,
  onClose,
}: SearchPaletteProps) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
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
  }, [cities, hourIdx, query]);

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
      const picked = results[active];
      if (picked) onSelect(picked.city.id);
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
        aria-label="Search cities"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="palette__input-row">
          <SearchIcon size={19} />
          <input
            ref={inputRef}
            type="text"
            className="palette__input"
            placeholder="Search 40 cities by name or state…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={results[active] ? `palette-option-${results[active].city.id}` : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="palette__kbd">esc</kbd>
        </div>

        {results.length > 0 ? (
          <ul className="palette__list" id="palette-results" role="listbox" ref={listRef}>
            {results.map((item, index) => {
              const band = bandForPm25(item.value);
              return (
                <li
                  key={item.city.id}
                  id={`palette-option-${item.city.id}`}
                  role="option"
                  aria-selected={index === active}
                  className={`palette__item ${index === active ? 'is-active' : ''} ${item.city.id === selectedId ? 'is-current' : ''}`}
                  onMouseEnter={() => setActive(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => onSelect(item.city.id)}
                >
                  <span className="palette__band" style={{ background: band?.color ?? '#8A8F86' }} />
                  <span className="palette__name">
                    <strong>{item.city.name}</strong>
                    <small>{item.city.state}</small>
                  </span>
                  <span className="palette__value">
                    {formatPm25(item.value)} <small>µg/m³</small>
                  </span>
                  {item.city.id === selectedId && <span className="palette__here">viewing</span>}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="palette__empty">
            No city or state matches “{query.trim()}”. Try “Delhi”, “Kerala” or clear the search.
          </p>
        )}

        <div className="palette__foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
          <span><kbd>↵</kbd> open city</span>
          <span><kbd>esc</kbd> close</span>
          <span className="palette__foot-note">
            PM2.5 {hourLabel === 'now' ? 'now' : hourLabel} · CPCB bands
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
