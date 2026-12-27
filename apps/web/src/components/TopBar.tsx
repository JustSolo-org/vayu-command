import type { DataOrigin, Mode } from '../data/types';
import { searchShortcutLabel } from '../lib/format';
import { InfoIcon, MenuIcon, SearchIcon } from './Icons';

interface TopBarProps {
  mode: Mode;
  origin: DataOrigin;
  citiesOpen: boolean;
  onMode(mode: Mode): void;
  onOpenSearch(): void;
  onOpenAbout(): void;
  onToggleCities(): void;
}

const MODES: Array<{ id: Mode; label: string; hint: string }> = [
  { id: 'atlas', label: 'Atlas', hint: 'now ±24h' },
  { id: 'forecast', label: 'Forecast', hint: 'next 72h' },
  { id: 'origins', label: 'Origins', hint: 'past 48h' },
];

const ORIGIN_COPY: Record<DataOrigin, { label: string; short: string; tone: string }> = {
  demo: { label: 'Demo snapshot', short: 'Demo', tone: 'amber' },
  supabase: { label: 'Live from Supabase', short: 'Live', tone: 'mint' },
  'demo-fallback': { label: 'Snapshot fallback', short: 'Fallback', tone: 'coral' },
};

export function VayuMark({ size = 26 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      className="brand__mark"
      focusable="false"
    >
      <rect width="32" height="32" rx="7" fill="#123330" />
      <circle cx="21.5" cy="11" r="4.6" fill="#FF5A2E" />
      <path
        d="M5 13.5c3.2-2.6 6-2.6 8.6 0s5.4 2.6 8.9.4"
        fill="none"
        stroke="#F2ECDD"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <path
        d="M5 19c3.2-2.4 6-2.4 8.6 0s5.4 2.4 8.9.2"
        fill="none"
        stroke="#7FD6C2"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <path
        d="M9 24.2c2.4-1.7 4.5-1.7 6.5 0s4 1.7 6.4.2"
        fill="none"
        stroke="#F2ECDD"
        strokeOpacity="0.55"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function TopBar({
  mode,
  origin,
  citiesOpen,
  onMode,
  onOpenSearch,
  onOpenAbout,
  onToggleCities,
}: TopBarProps) {
  const originCopy = ORIGIN_COPY[origin];
  return (
    <header className="topbar">
      <button
        type="button"
        className="topbar__cities"
        onClick={onToggleCities}
        aria-label={citiesOpen ? 'Close cities panel' : 'Open cities panel'}
        aria-expanded={citiesOpen}
      >
        <MenuIcon size={20} />
      </button>

      <div className="brand" aria-label="VAYU, India air and fire atlas">
        <VayuMark size={28} />
        <span className="brand__word">VAYU</span>
        <span className="brand__deva" lang="hi">
          वायु
        </span>
        <span className="brand__tag">India air &amp; fire atlas</span>
      </div>

      <nav className="modes" aria-label="Viewing mode">
        {MODES.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`modes__tab ${mode === item.id ? 'is-active' : ''}`}
            aria-pressed={mode === item.id}
            onClick={() => onMode(item.id)}
          >
            <span className="modes__label">{item.label}</span>
            <span className="modes__hint">{item.hint}</span>
          </button>
        ))}
      </nav>

      <div className="topbar__spacer" />

      <button type="button" className="search-trigger" onClick={onOpenSearch} aria-label="Search cities">
        <SearchIcon size={16} />
        <span className="search-trigger__text">Search cities</span>
        <kbd className="search-trigger__kbd">{searchShortcutLabel()}</kbd>
      </button>

      <button
        type="button"
        className={`origin-badge origin-badge--${originCopy.tone}`}
        onClick={onOpenAbout}
        title="How this data is sourced and what it can and cannot tell you"
      >
        <span className="origin-badge__dot" aria-hidden="true" />
        <span className="origin-badge__long">{originCopy.label}</span>
        <span className="origin-badge__short">{originCopy.short}</span>
      </button>

      <button type="button" className="topbar__about" onClick={onOpenAbout} aria-label="About the data">
        <InfoIcon size={17} />
        <span className="topbar__about-label">Method</span>
      </button>
    </header>
  );
}
