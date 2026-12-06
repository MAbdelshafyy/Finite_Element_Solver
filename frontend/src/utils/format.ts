/** Number formatting helpers. Values are stored in SI base units; these only affect display. */

const PREFIXES: [number, string][] = [
  [1e9, 'G'],
  [1e6, 'M'],
  [1e3, 'k'],
  [1, ''],
  [1e-3, 'm'],
  [1e-6, 'µ'],
  [1e-9, 'n'],
];

function trimPrecision(v: number, digits: number): string {
  return String(Number(v.toPrecision(digits)));
}

/**
 * Format a value with an engineering SI prefix, e.g. 2e11 Pa -> "200 GPa", -1.5e-4 m -> "-150 µm".
 * Only use for linear units (N, Pa, m, N/m, N·m, rad) — not for m² or m⁴.
 */
export function formatSI(value: number, unit: string, digits = 4): string {
  if (!Number.isFinite(value)) return `— ${unit}`;
  if (value === 0) return `0 ${unit}`;
  const abs = Math.abs(value);
  for (const [factor, prefix] of PREFIXES) {
    if (abs >= factor * 0.9999995) {
      return `${trimPrecision(value / factor, digits)} ${prefix}${unit}`;
    }
  }
  return `${value.toExponential(digits - 1)} ${unit}`;
}

/** Compact plain number: fixed precision for moderate magnitudes, exponential otherwise. */
export function formatNum(v: number, digits = 4): string {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e5 || a < 1e-3) return v.toExponential(Math.max(0, digits - 1)).replace('e+', 'e');
  return trimPrecision(v, digits);
}
