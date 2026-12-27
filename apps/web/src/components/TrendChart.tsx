import { useId, useMemo, useState, type PointerEvent } from 'react';
import { bandForPm25 } from '../data/aqi';
import { clamp, formatIstTime, formatIstWeekday } from '../lib/format';

interface TrendChartProps {
  hours: string[];
  values: (number | null)[];
  low: (number | null)[];
  high: (number | null)[];
  nowIdx: number;
  cursorIdx: number;
  unit: string;
  cityName: string;
}

const W = 320;
const H = 172;
const M = { top: 10, right: 8, bottom: 24, left: 28 };

function linePath(points: Array<[number, number] | null>): string {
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

function niceMax(value: number): number {
  if (value <= 60) return 60;
  if (value <= 100) return 100;
  if (value <= 150) return 150;
  if (value <= 200) return 200;
  if (value <= 300) return 300;
  if (value <= 400) return 400;
  return Math.ceil(value / 100) * 100;
}

/**
 * Observed PM2.5 joins the forecast band at "now". Hover or tap anywhere on the
 * chart to read a specific hour. Keyboard users get the selected-hour summary
 * shown above the chart instead.
 */
export function TrendChart({ hours, values, low, high, nowIdx, cursorIdx, unit, cityName }: TrendChartProps) {
  const gradientId = useId().replace(/:/g, '');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const count = hours.length;

  const geometry = useMemo(() => {
    const finiteHigh = high.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const finiteObs = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const yMax = niceMax(Math.max(60, ...finiteHigh, ...finiteObs) * 1.04);
    const innerW = W - M.left - M.right;
    const innerH = H - M.top - M.bottom;
    const xFor = (i: number) => M.left + (i / Math.max(1, count - 1)) * innerW;
    const yFor = (v: number) => M.top + (1 - clamp(v / yMax, 0, 1.05)) * innerH;

    const observed = values.map((v, i) =>
      i <= nowIdx && typeof v === 'number' && Number.isFinite(v)
        ? ([xFor(i), yFor(v)] as [number, number])
        : null,
    );
    const forecast = values.map((v, i) =>
      i >= nowIdx && typeof v === 'number' && Number.isFinite(v)
        ? ([xFor(i), yFor(v)] as [number, number])
        : null,
    );

    // Confidence band: upper edge left→right, lower edge right→left.
    const upper: Array<[number, number]> = [];
    const lower: Array<[number, number]> = [];
    for (let i = nowIdx; i < count; i += 1) {
      const lo = low[i];
      const hi = high[i];
      if (typeof lo === 'number' && typeof hi === 'number' && Number.isFinite(lo) && Number.isFinite(hi)) {
        upper.push([xFor(i), yFor(hi)]);
        lower.push([xFor(i), yFor(lo)]);
      }
    }
    const band =
      upper.length > 0
        ? `${linePath(upper)}${lower
            .slice()
            .reverse()
            .map(([x, y]) => `L${x.toFixed(2)} ${y.toFixed(2)}`)
            .join('')}Z`
        : '';

    const obsPoints = observed.filter(Boolean) as Array<[number, number]>;
    const observedArea =
      obsPoints.length > 0
        ? `${linePath(observed)}L${obsPoints[obsPoints.length - 1][0].toFixed(2)} ${(H - M.bottom).toFixed(2)}L${obsPoints[0][0].toFixed(2)} ${(H - M.bottom).toFixed(2)}Z`
        : '';

    // Break the forecast median wherever the band breaks (e.g. missing city data).
    const forecastSegments = forecast.slice(nowIdx).map((p, offset) => {
      const i = nowIdx + offset;
      const hasBand =
        typeof low[i] === 'number' && typeof high[i] === 'number' && Number.isFinite(low[i]) && Number.isFinite(high[i]);
      return p && hasBand ? p : null;
    });

    return {
      xFor,
      yFor,
      yMax,
      observedPath: linePath(observed),
      forecastPath: linePath(forecastSegments),
      observedArea,
      band,
      lastForecast: forecast.filter(Boolean).slice(-1)[0] ?? null,
      obsPoints,
    };
  }, [values, low, high, nowIdx, count]);

  const activeIdx = hoverIdx ?? cursorIdx;
  const activeSafe = clamp(activeIdx, 0, Math.max(0, count - 1));
  const activeValue = values[activeSafe];
  const activeLow = low[activeSafe];
  const activeHigh = high[activeSafe];
  const activeIso = hours[activeSafe];
  const activeIsForecast = activeSafe > nowIdx;
  const activeBand = typeof activeValue === 'number' ? bandForPm25(activeValue) : null;

  const handleMove = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    setHoverIdx(Math.round(ratio * (count - 1)));
  };

  const hasAny = values.some((v) => typeof v === 'number') || high.some((v) => typeof v === 'number');

  return (
    <div className="trend">
      <div className="trend__readout" aria-live="off">
        {hasAny && activeIso ? (
          <>
            <span className="trend__readout-time">
              {formatIstWeekday(activeIso)} {formatIstTime(activeIso)}
            </span>
            <span className="trend__readout-tag" data-forecast={activeIsForecast}>
              {activeIsForecast ? 'Forecast' : 'Observed'}
            </span>
            <span className="trend__readout-value">
              {typeof activeValue === 'number' ? (
                <>
                  {Math.round(activeValue)} <small>{unit}</small>
                </>
              ) : (
                'No estimate'
              )}
            </span>
            {activeIsForecast && typeof activeLow === 'number' && typeof activeHigh === 'number' && (
              <span className="trend__readout-band">
                band {Math.round(activeLow)}–{Math.round(activeHigh)}
              </span>
            )}
            {activeBand && !activeIsForecast && (
              <span className="trend__readout-band" style={{ color: activeBand.color === '#D9A21B' ? '#F0C24B' : activeBand.color }}>
                {activeBand.label}
              </span>
            )}
          </>
        ) : (
          <span className="trend__readout-time">No series available for {cityName}</span>
        )}
      </div>

      {hasAny ? (
        <div className="trend__plot">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="trend__svg"
            role="img"
            aria-label={`${cityName} PM2.5 over the last 48 hours and next 72 hours. Use the time slider and city list for non-visual access.`}
            onPointerMove={handleMove}
            onPointerLeave={() => setHoverIdx(null)}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0E4F4A" stopOpacity="0.2" />
                <stop offset="100%" stopColor="#0E4F4A" stopOpacity="0" />
              </linearGradient>
            </defs>

            {/* Grid and y-axis labels */}
            {[0, 0.5, 1].map((t) => {
              const y = M.top + (1 - t) * (H - M.top - M.bottom);
              return (
                <g key={t}>
                  <line
                    x1={M.left}
                    x2={W - M.right}
                    y1={y}
                    y2={y}
                    stroke="#0B1B1A"
                    strokeOpacity={t === 0 ? 0.28 : 0.1}
                    strokeWidth="1"
                    strokeDasharray={t === 0 ? undefined : '2 3'}
                  />
                  <text x={M.left - 5} y={y + 3} textAnchor="end" className="trend__axis">
                    {Math.round(geometry.yMax * t)}
                  </text>
                </g>
              );
            })}

            {/* Now divider */}
            <line
              x1={geometry.xFor(nowIdx)}
              x2={geometry.xFor(nowIdx)}
              y1={M.top - 2}
              y2={H - M.bottom}
              stroke="#0B1B1A"
              strokeOpacity="0.32"
              strokeWidth="1"
            />

            {geometry.band && <path d={geometry.band} fill="#0E4F4A" fillOpacity="0.16" />}
            {geometry.band && <path d={geometry.band} fill="none" stroke="#0E4F4A" strokeOpacity="0.28" strokeWidth="0.8" />}
            {geometry.observedArea && <path d={geometry.observedArea} fill={`url(#${gradientId})`} />}

            {/* Forecast band edges as hairlines */}
            <path
              d={geometry.forecastPath}
              fill="none"
              stroke="#E4572E"
              strokeWidth="1.7"
              strokeDasharray="4 3.5"
              strokeLinecap="round"
            />
            <path
              d={geometry.observedPath}
              fill="none"
              stroke="#0E4F4A"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Timeline cursor */}
            <line
              x1={geometry.xFor(activeSafe)}
              x2={geometry.xFor(activeSafe)}
              y1={M.top}
              y2={H - M.bottom}
              stroke="#E4572E"
              strokeOpacity="0.75"
              strokeWidth="1"
            />
            {typeof activeValue === 'number' && Number.isFinite(activeValue) && (
              <circle
                cx={geometry.xFor(activeSafe)}
                cy={geometry.yFor(activeValue)}
                r="3.4"
                fill={activeIsForecast ? '#E4572E' : '#0E4F4A'}
                stroke="#F4EFE2"
                strokeWidth="1.6"
              />
            )}

            {/* X-axis labels */}
            <text x={M.left} y={H - 6} textAnchor="start" className="trend__axis">
              −48h
            </text>
            <text x={geometry.xFor(nowIdx)} y={H - 6} textAnchor="middle" className="trend__axis trend__axis--strong">
              Now
            </text>
            <text x={W - M.right} y={H - 6} textAnchor="end" className="trend__axis">
              +72h
            </text>
          </svg>
        </div>
      ) : (
        <p className="trend__empty">
          This city has no usable PM2.5 series for the selected snapshot. Other cities in the watchlist remain
          available.
        </p>
      )}
    </div>
  );
}
