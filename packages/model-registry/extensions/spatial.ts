import type { Binding, SceneObject, Vec3 } from '../../contracts/types.ts';
import { fixed, type Channel, type Field } from '../model.ts';

export const axisNames = ['x', 'y', 'z'] as const;
export const axes: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (v: Vec3, factor: number): Vec3 => [v[0] * factor, v[1] * factor, v[2] * factor];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = (v: Vec3) => Math.hypot(...v);
export const field = (key: string, label: string, unit: string, min: number, max: number, value: number, initial = false): Field =>
  ({ key, label, unit, min, max, default: value, ...(initial ? { initial: true as const } : {}) });
export const channel = (key: string, label: string, unit: string, group: string): Channel => ({ key, label, unit, group });
export const metric = (key: string, label: string, unit: string) => ({ key, label, unit });

export function xyz(origin: Vec3, keys = ['x', 'y', 'z']): Binding {
  return { at: origin, terms: Object.fromEntries(keys.map((key, index) => [key, axes[index]])) };
}
export function sphere(id: string, color: string, radius: number, position: Binding): SceneObject {
  return { id, label: '', color, position, geometry: { type: 'sphere', size: [radius, radius, radius] } };
}
export function beam(id: string, color: string, size: Vec3, center: Vec3): SceneObject {
  return { id, label: '', color, position: fixed(center), geometry: { type: 'box', size } };
}
export function connector(id: string, type: 'spring' | 'rod', from: Binding, to: Binding, radius: number, color: string): SceneObject {
  return { id, label: '', color, position: from, geometry: { type, from, to, radius } };
}
export const red = '#a51c35';
export const gray = '#505050';
