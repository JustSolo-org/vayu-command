const TZ = 'Asia/Kolkata';

const TIME_FMT = new Intl.DateTimeFormat('en-IN', {
  timeZone: TZ,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const DAY_FMT = new Intl.DateTimeFormat('en-IN', {
  timeZone: TZ,
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

const DAY_ONLY_FMT = new Intl.DateTimeFormat('en-IN', {
  timeZone: TZ,
  day: 'numeric',
  month: 'short',
});

const HOUR_FMT = new Intl.DateTimeFormat('en-IN', {
  timeZone: TZ,
  hour: '2-digit',
  hourCycle: 'h23',
});

const WEEKDAY_FMT = new Intl.DateTimeFormat('en-IN', {
  timeZone: TZ,
  weekday: 'short',
});

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function formatIstTime(iso: string): string {
  return TIME_FMT.format(new Date(iso));
}

/** "Sun 27 Dec" in IST. */
export function formatIstDay(iso: string): string {
  return DAY_FMT.format(new Date(iso));
}

export function formatIstDayOnly(iso: string): string {
  return DAY_ONLY_FMT.format(new Date(iso));
}

export function formatIstHour(iso: string): string {
  return HOUR_FMT.format(new Date(iso));
}

export function formatIstWeekday(iso: string): string {
  return WEEKDAY_FMT.format(new Date(iso));
}

/** "Sun 27 Dec, 21:30 IST" */
export function formatValidTime(iso: string): string {
  return `${formatIstDay(iso)}, ${formatIstTime(iso)} IST`;
}

/** "21:30 IST" */
export function formatClock(iso: string): string {
  return `${formatIstTime(iso)} IST`;
}

/** Offset in whole hours from the anchor hour, e.g. "Now", "+18h", "−24h". */
export function formatOffset(offsetHours: number): string {
  if (offsetHours === 0) return 'Now';
  const sign = offsetHours > 0 ? '+' : '−';
  const abs = Math.abs(offsetHours);
  return `${sign}${abs}h`;
}

export function describeOffset(offsetHours: number): string {
  if (offsetHours === 0) return 'observed now';
  if (offsetHours > 0) return `${offsetHours} h forecast`;
  return `${Math.abs(offsetHours)} h ago`;
}

export function roundTo(value: number, digits = 0): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function formatValue(value: number | null | undefined, digits = 0): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return value.toFixed(digits);
}

export function formatPm25(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return value >= 100 ? Math.round(value).toString() : value.toFixed(1);
}

export function formatDelta(delta: number | null | undefined, digits = 0): string {
  if (delta == null || !Number.isFinite(delta)) return '—';
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '±';
  return `${sign}${Math.abs(delta).toFixed(digits)}`;
}

export function formatCoords(lat: number, lon: number): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(2)}° ${ns}, ${Math.abs(lon).toFixed(2)}° ${ew}`;
}

const COMPASS_16 = [
  'N',
  'NNE',
  'NE',
  'ENE',
  'E',
  'ESE',
  'SE',
  'SSE',
  'S',
  'SSW',
  'SW',
  'WSW',
  'W',
  'WNW',
  'NW',
  'NNW',
];

export function compass16(degrees: number): string {
  const normalized = ((degrees % 360) + 360) % 360;
  return COMPASS_16[Math.round(normalized / 22.5) % 16];
}

export function compassName(degrees: number): string {
  const names = [
    'north',
    'north-east',
    'east',
    'south-east',
    'south',
    'south-west',
    'west',
    'north-west',
  ];
  const normalized = ((degrees % 360) + 360) % 360;
  return names[Math.round(normalized / 45) % 8];
}

/** Browser-local keyboard hint without user-agent sniffing beyond the modifier. */
export function searchShortcutLabel(): string {
  const platform = typeof navigator !== 'undefined' ? navigator.platform : '';
  return /Mac|iPhone|iPad|iPod/i.test(platform) ? '⌘K' : 'Ctrl K';
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}
