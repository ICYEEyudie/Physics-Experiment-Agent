import type { Quantity } from './actions.ts';

const units: Record<string, [string, number]> = {
  m: ['m', 1], cm: ['m', 0.01], mm: ['m', 0.001], km: ['m', 1000], ft: ['m', 0.3048],
  米: ['m', 1], 厘米: ['m', 0.01], 毫米: ['m', 0.001], 英尺: ['m', 0.3048],
  kg: ['kg', 1], g: ['kg', 0.001], 千克: ['kg', 1], 公斤: ['kg', 1], 克: ['kg', 0.001],
  s: ['s', 1], ms: ['s', 0.001], min: ['s', 60], 秒: ['s', 1], 毫秒: ['s', 0.001], 分钟: ['s', 60],
  'm/s': ['m/s', 1], 'cm/s': ['m/s', 0.01], 'km/h': ['m/s', 1 / 3.6], '米/秒': ['m/s', 1],
  '米每秒': ['m/s', 1], '千米/小时': ['m/s', 1 / 3.6],
  'm/s²': ['m/s²', 1], 'm/s^2': ['m/s²', 1], 'm/s2': ['m/s²', 1], '米/秒²': ['m/s²', 1],
  'n/m': ['N/m', 1], 'kn/m': ['N/m', 1000], '牛/米': ['N/m', 1], '牛顿/米': ['N/m', 1],
  rad: ['rad', 1], deg: ['rad', Math.PI / 180], '°': ['rad', Math.PI / 180], 度: ['rad', Math.PI / 180],
  'rad/s': ['rad/s', 1], 'deg/s': ['rad/s', Math.PI / 180], '°/s': ['rad/s', Math.PI / 180],
  '1': ['1', 1], '%': ['1', 0.01],
};
const aliases: Record<string, string> = {
  meter: 'm', meters: 'm', metre: 'm', metres: 'm', centimeter: 'cm', centimeters: 'cm',
  kilograms: 'kg', kilogram: 'kg', grams: 'g', gram: 'g', seconds: 's', second: 's',
  milliseconds: 'ms', millisecond: 'ms', degrees: 'deg', degree: 'deg', percent: '%',
};
export function convert(quantity: Quantity, expected: string): number {
  const raw = quantity.unit.trim().toLowerCase();
  const token = Object.hasOwn(aliases, raw) ? aliases[raw] : raw;
  const definition = Object.hasOwn(units, token) ? units[token] : undefined;
  if (!definition || definition[0] !== expected) throw new Error(`Expected a unit compatible with ${expected}, received ${quantity.unit}.`);
  const value = quantity.value * definition[1];
  if (!Number.isFinite(value)) throw new Error('Unit conversion produced a non-finite value.');
  return value;
}
