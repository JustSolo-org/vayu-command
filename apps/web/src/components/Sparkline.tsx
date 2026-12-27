import { useId } from 'react';

interface SparklineProps {
  values: (number | null)[];
  markerIndex?: number | null;
  /** Index from which the line is a forecast (drawn dashed in this colour). */
  forecastColor?: string;
  color?: string;
  width?: number;
  height?: number;
  strokeWidth?: number;
  fill?: boolean;
  ariaLabel?: string;
}

function segments(points: Array<[number, number] | null>): string {
  let d = '';
  let pen = false;
  for (const point of points) {
    if (!point) {
      pen = false;
      continue;
    }
    d += `${pen ? 'L' : 'M'}${point[0].toFixed(2)} ${point[1].toFixed(2)}`;
    pen = true;
  }
  return d;
}

/** Compact observed + forecast trend line. Fixed viewBox keeps strokes and dots round. */
export function Sparkline({
  values,
  markerIndex = null,
  forecastColor = '#FF5A2E',
  color = '#6FD3C1',
  width = 280,
  height = 58,
  strokeWidth = 1.7,
  fill = true,
  ariaLabel,
}: SparklineProps) {
  const gradientId = useId().replace(/:/g, '');
  const padX = 2;
  const padTop = 6;
  const padBottom = 6;
  const numeric = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (numeric.length === 0) {
    return (
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="sparkline"
        role="img"
        aria-label={ariaLabel ?? 'No trend data available'}
      >
        <line
          x1={padX}
          x2={width - padX}
          y1={height / 2}
          y2={height / 2}
          stroke="currentColor"
          strokeOpacity="0.25"
          strokeDasharray="3 4"
        />
      </svg>
    );
  }

  const max = Math.max(...numeric, 30) * 1.08;
  const count = values.length;
  const xFor = (index: number) => padX + (index / Math.max(1, count - 1)) * (width - 2 * padX);
  const yFor = (value: number) =>
    padTop + (1 - Math.min(1, Math.max(0, value / max))) * (height - padTop - padBottom);

  const fullPoints = values.map((value, index) =>
    value === null || !Number.isFinite(value) ? null : ([xFor(index), yFor(value)] as [number, number]),
  );
  const boundary = markerIndex !== null && markerIndex >= 0 && markerIndex < count ? markerIndex : count - 1;
  const observed = fullPoints.map((point, index) => (index <= boundary ? point : null));
  const forecast = fullPoints.map((point, index) => (index >= boundary ? point : null));

  const area =
    observed.length > 0 && observed.some(Boolean)
      ? `${segments(observed)}L${xFor(count - 1).toFixed(2)} ${height - padBottom}L${xFor(0).toFixed(2)} ${height - padBottom}Z`
      : '';

  const markerValue = markerIndex !== null ? values[markerIndex] : null;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="sparkline"
      role="img"
      aria-label={ariaLabel ?? 'Trend sparkline'}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.34" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {fill && area && <path d={area} fill={`url(#${gradientId})`} />}
      <path
        d={segments(observed)}
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d={segments(forecast)}
        fill="none"
        stroke={forecastColor}
        strokeWidth={strokeWidth}
        strokeDasharray="3.5 3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {markerIndex !== null && markerIndex >= 0 && markerIndex < count && (
        <>
          <line
            x1={xFor(markerIndex)}
            x2={xFor(markerIndex)}
            y1={2}
            y2={height - padBottom}
            stroke="currentColor"
            strokeOpacity="0.32"
            strokeWidth="1"
          />
          {typeof markerValue === 'number' && (
            <circle
              cx={xFor(markerIndex)}
              cy={yFor(markerValue)}
              r="3.3"
              fill={color}
              stroke="#0B1B1A"
              strokeWidth="1.5"
            />
          )}
        </>
      )}
    </svg>
  );
}
