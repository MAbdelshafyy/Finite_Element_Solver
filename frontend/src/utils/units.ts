import type { AreaUnit, ForceUnit, LengthUnit, StressUnit } from '../types/ui';
import { formatNum } from './format';

/** Multiply without binary float artifacts such as 0.1 * 1000 = 100.00000000000001. */
export function cleanScale(value: number, factor: number): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  return Number((value * factor).toPrecision(12));
}

export const lengthFactor = (u: LengthUnit): number => (u === 'mm' ? 1000 : 1);
export const stressFactor = (u: StressUnit): number => (u === 'MPa' ? 1e-6 : 1);
export const areaFactor = (u: AreaUnit): number => (u === 'mm2' ? 1e6 : 1);
export const inertiaFactor = (u: AreaUnit): number => (u === 'mm2' ? 1e12 : 1);
export const forceFactor = (u: ForceUnit): number => (u === 'kN' ? 1e-3 : 1);

export const areaLabel = (u: AreaUnit): string => (u === 'mm2' ? 'mm²' : 'm²');
export const inertiaLabel = (u: AreaUnit): string => (u === 'mm2' ? 'mm⁴' : 'm⁴');
export const lineLoadLabel = (u: ForceUnit): string => (u === 'kN' ? 'kN/m' : 'N/m');
export const momentLabel = (u: ForceUnit): string => (u === 'kN' ? 'kN·m' : 'N·m');

export function formatLength(meters: number, u: LengthUnit, digits = 4): string {
  return `${formatNum(cleanScale(meters, lengthFactor(u)), digits)} ${u}`;
}

export function formatForce(newtons: number, u: ForceUnit, digits = 4): string {
  return `${formatNum(cleanScale(newtons, forceFactor(u)), digits)} ${u}`;
}

export function formatLineLoad(npm: number, u: ForceUnit, digits = 4): string {
  return `${formatNum(cleanScale(npm, forceFactor(u)), digits)} ${lineLoadLabel(u)}`;
}

export function formatMoment(nm: number, u: ForceUnit, digits = 4): string {
  return `${formatNum(cleanScale(nm, forceFactor(u)), digits)} ${momentLabel(u)}`;
}

export function formatStress(pa: number, u: StressUnit, digits = 4): string {
  return `${formatNum(cleanScale(pa, stressFactor(u)), digits)} ${u}`;
}
