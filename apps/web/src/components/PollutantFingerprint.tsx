import type { CSSProperties } from 'react';
import type { City } from '../data/types';
import {
  fingerprintItems,
  fingerprintSentence,
  formatPollutantValue,
  type PollutantKey,
} from '../data/pollutants';

interface PollutantFingerprintProps {
  city: City;
  hourIdx: number;
  background: number | null;
  pollutant: PollutantKey;
  onSelect(key: PollutantKey): void;
}

/**
 * The pollutant fingerprint: nine ticks on one shared rail. Ticks are placed
 * by multiple of the health reference (or distance from the world-city
 * background for CO2/CH4; optical depth for AOD). Missing pollutants are
 * absent ticks, never zeros.
 */
export function PollutantFingerprint({
  city,
  hourIdx,
  background,
  pollutant,
  onSelect,
}: PollutantFingerprintProps) {
  const items = fingerprintItems(city, hourIdx, background);
  const sentence = fingerprintSentence(items);
  const ariaLabel = items
    .map((item) => {
      if (item.value == null) return `${item.def.label}: no data`;
      const ratio = item.ratio != null ? `, ${item.ratio.toFixed(1)}× reference` : '';
      return `${item.def.label}: ${formatPollutantValue(item.def, item.value)} ${item.def.unit}${ratio}${item.elevated ? ', elevated' : ''}`;
    })
    .join('; ');

  return (
    <section className="fingerprint" aria-label="Pollutant fingerprint">
      <div className="block-head">
        <h3 className="block-title">Pollutant fingerprint</h3>
        <span className="fingerprint__scale">× health reference · or vs background</span>
      </div>
      <div className="fingerprint__rail" role="img" aria-label={ariaLabel}>
        <span className="fingerprint__axis" aria-hidden="true" />
        {items.map((item) =>
          item.value == null ? (
            <span
              key={item.def.key}
              className="fingerprint__missing"
              title={`${item.def.label}: no data at this hour`}
              aria-hidden="true"
            />
          ) : (
            <button
              key={item.def.key}
              type="button"
              className={`fingerprint__tick ${item.elevated ? 'is-elevated' : ''} ${item.def.key === pollutant ? 'is-active' : ''}`}
              style={
                {
                  left: `${item.position * 100}%`,
                  '--band': item.band?.color ?? '#8A8F86',
                } as CSSProperties
              }
              onClick={() => onSelect(item.def.key)}
              title={`${item.def.label}: ${formatPollutantValue(item.def, item.value)} ${item.def.unit}`}
              aria-label={`Select ${item.def.label}`}
            >
              <span className="fingerprint__mark" aria-hidden="true" />
              <span className="fingerprint__name">{item.def.label}</span>
            </button>
          ),
        )}
      </div>
      <p className="fingerprint__line">{sentence}</p>
    </section>
  );
}
