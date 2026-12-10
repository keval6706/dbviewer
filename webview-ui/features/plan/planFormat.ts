/** Number formatting for plan figures. Pure. */

export function formatMs(ms: number | null): string {
  if (ms === null) return '–';
  if (ms < 1) return `${ms.toFixed(3)} ms`;
  if (ms < 1000) return `${ms.toFixed(ms < 10 ? 2 : 1)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatCount(n: number | null): string {
  if (n === null) return '–';
  if (Number.isInteger(n)) return n.toLocaleString();
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

export function formatShare(share: number | null): string {
  return share === null ? '' : `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%`;
}

export function formatFactor(factor: number): string {
  return factor >= 100 ? `${Math.round(factor).toLocaleString()}×` : `${factor.toFixed(1)}×`;
}
