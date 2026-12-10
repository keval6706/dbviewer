/** Display helpers for the Monitor screens. */

export function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 || value >= 100 ? 0 : 1)} ${units[unit]}`;
}

/** "4.2 s", "3 m 12 s", "2 h 05 m", "3 d 4 h". */
export function formatSeconds(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '';
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)} s`;
  const s = Math.floor(seconds);
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')} m`;
  return `${m} m ${String(s % 60).padStart(2, '0')} s`;
}

export function formatPercent(ratio: number | null): string {
  return ratio === null ? '—' : `${(ratio * 100).toFixed(2)} %`;
}

/** First line of a query, cut to `max` characters, for the table cell. */
export function shortQuery(text: string, max = 120): { text: string; cut: boolean } {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  const long = oneLine.length > max;
  // Multi-line statements also get an expand button, so their original layout can be read.
  return { text: long ? `${oneLine.slice(0, max)}…` : oneLine, cut: long || /\n/.test(text.trim()) };
}

export function timeOf(iso: string): string {
  return iso ? new Date(iso).toLocaleTimeString() : '';
}
