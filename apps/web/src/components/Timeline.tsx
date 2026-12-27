import type { CSSProperties } from 'react';
import type { Mode } from '../data/types';
import { clamp, describeOffset, formatOffset, formatValidTime } from '../lib/format';
import { PauseIcon, PlayIcon } from './Icons';

interface TimelineProps {
  hours: string[];
  hourIdx: number;
  nowIdx: number;
  rangeStart: number;
  rangeEnd: number;
  mode: Mode;
  playing: boolean;
  onScrub(index: number): void;
  onTogglePlay(): void;
  onJumpNow(): void;
}

const MODE_COPY: Record<Mode, string> = {
  atlas: 'Atlas window · 24 h either side of now',
  forecast: 'Forecast window · the next 72 hours',
  origins: 'Origins window · the past 48 hours',
};

export function Timeline({
  hours,
  hourIdx,
  nowIdx,
  rangeStart,
  rangeEnd,
  mode,
  playing,
  onScrub,
  onTogglePlay,
  onJumpNow,
}: TimelineProps) {
  const span = Math.max(1, rangeEnd - rangeStart);
  const validIso = hours[clamp(hourIdx, 0, hours.length - 1)] ?? hours[0];
  const offset = hourIdx - nowIdx;
  const pct = clamp(((hourIdx - rangeStart) / span) * 100, 0, 100);

  const ticks: Array<{ idx: number; pct: number; major: boolean; label: string }> = [];
  for (let idx = rangeStart; idx <= rangeEnd; idx += 1) {
    const fromStart = idx - rangeStart;
    const fromEnd = rangeEnd - idx;
    if (fromStart % 6 !== 0 && fromEnd !== 0 && idx !== nowIdx) continue;
    const major = idx === nowIdx || idx === rangeStart || idx === rangeEnd || fromStart % 12 === 0;
    ticks.push({
      idx,
      pct: (idx - rangeStart) / span,
      major,
      label: idx === nowIdx ? 'Now' : formatOffset(idx - nowIdx),
    });
  }

  const style = { '--pct': `${pct}%` } as CSSProperties;

  return (
    <section className="timeline" aria-label="Time controls">
      <button
        type="button"
        className="timeline__play"
        onClick={onTogglePlay}
        aria-label={playing ? 'Pause time playback' : 'Play through hours'}
        title={playing ? 'Pause (Space)' : 'Play (Space)'}
      >
        {playing ? <PauseIcon size={17} /> : <PlayIcon size={17} />}
      </button>

      <div className="timeline__body">
        <div className="timeline__top">
          <div className="timeline__when">
            <strong>{formatValidTime(validIso)}</strong>
            <span
              className={`timeline__offset ${offset === 0 ? 'is-now' : offset > 0 ? 'is-future' : 'is-past'}`}
            >
              {formatOffset(offset)}
            </span>
          </div>
          <div className="timeline__meta">
            <span className="timeline__mode">{MODE_COPY[mode]}</span>
            <span className={`phase-tag ${offset > 0 ? 'is-future' : offset < 0 ? 'is-past' : ''}`}>
              {offset > 0 ? 'Forecast hour' : offset < 0 ? 'Observed hour' : 'Current hour'}
            </span>
          </div>
        </div>

        <div className="timeline__rail" style={style}>
          <div className="timeline__ticks" aria-hidden="true">
            {ticks.map((tick) => (
              <span
                key={tick.idx}
                className={`timeline__tick ${tick.major ? 'is-major' : ''} ${tick.idx === nowIdx ? 'is-now' : ''} ${tick.idx === hourIdx ? 'is-current' : ''}`}
                style={{ left: `${tick.pct * 100}%` }}
              >
                <i />
                {tick.major && <em>{tick.label}</em>}
              </span>
            ))}
          </div>
          <input
            type="range"
            className="timeline__range"
            min={rangeStart}
            max={rangeEnd}
            step={1}
            value={clamp(hourIdx, rangeStart, rangeEnd)}
            onChange={(event) => onScrub(Number(event.target.value))}
            aria-label="Hour of day"
            aria-valuetext={`${formatValidTime(validIso)}, ${describeOffset(offset)}`}
          />
        </div>
      </div>

      <button
        type="button"
        className="timeline__now"
        onClick={onJumpNow}
        disabled={hourIdx === nowIdx}
        title="Jump back to the current hour"
      >
        Now
      </button>
    </section>
  );
}
