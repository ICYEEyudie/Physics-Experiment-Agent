import { timeGrid } from '../../../physics-core/numerics.ts';
import { bind, fixed, type Model } from '../../model.ts';
import type { PhysicsEvent, Vec3 } from '../../../contracts/types.ts';
import { verify } from './reference.ts';

const gravity = 9.81;
const travel = 2.4;

export const model: Model = {
  id: 'incline_friction',
  version: '1.0.0',
  title: '斜面上的木块',
  physics: ['uniform gravity', 'static friction', 'kinetic friction', 'constant-acceleration motion'],
  equations: ['N = mg cos θ', 'F∥ = mg sin θ', 'θc = arctan μs', 'μk = 0.75μs',
    'a = 0 if θ ≤ θc, otherwise (F∥ − μkN)/m'],
  fields: [
    { key: 'angle', label: '斜面角度', unit: 'rad', displayUnit: '°', min: 0, max: Math.PI / 3, default: Math.PI / 9 },
    { key: 'roughness', label: '粗糙度 μₛ', unit: '1', min: 0, max: 1.2, default: 0.5 },
  ],
  defaults: { duration: 4, step: 0.01 },
  assumptions: ['每轮固定角度，从静止释放。', '木块质量为 1 kg，g = 9.81 m/s²。摩擦均匀，动摩擦系数为静摩擦系数的 75%。'],
  boundary: ['沿斜面向下为正，木块前缘到达斜面末端（滑行 2.4 m）时结束记录。'],
  limits: ['临界角处从静止释放时保持静止。', '每轮斜面固定在 0° 到 60°，木块始终贴着斜面且不会翻滚。', '终点速度是木块到达末端瞬间的速度。'],
  goals: ['调节角度和粗糙度，从静止释放，比较何时起滑和滑动时的速度。'],
  channels: [
    { key: 'speed', label: '沿斜面速度', unit: 'm/s', group: '速度' },
    { key: 'distance', label: '滑行距离', unit: 'm', group: '距离' },
    { key: 'acceleration', label: '沿斜面加速度', unit: 'm/s²', group: '加速度' },
    { key: 'driveForce', label: '下坡重力分量', unit: 'N', group: '力' },
    { key: 'frictionForce', label: '上坡摩擦力', unit: 'N', group: '力' },
    { key: 'staticLimit', label: '静摩擦力上限', unit: 'N', group: '力' },
  ],
  measurements: [
    { key: 'criticalAngle', label: '临界角', unit: 'rad', displayUnit: '°' },
    { key: 'slipTime', label: '起滑时刻', unit: 's' },
    { key: 'endTime', label: '到达末端时刻', unit: 's' },
    { key: 'peakSpeed', label: '本轮最高速度', unit: 'm/s' },
  ],
  solve(spec) {
    const { angle, roughness } = spec.parameters;
    const driveForce = gravity * Math.sin(angle);
    const staticLimit = roughness * gravity * Math.cos(angle);
    const criticalAngle = Math.atan(roughness);
    const sliding = angle > criticalAngle;
    const frictionForce = sliding ? 0.75 * staticLimit : driveForce;
    const acceleration = driveForce - frictionForce;
    const arrival = acceleration > 0 ? Math.sqrt(2 * travel / acceleration) : Infinity;
    const reached = arrival <= spec.solver.duration;
    const end = reached ? arrival : spec.solver.duration;
    let distance = 0;
    let speed = 0;
    let previous = 0;
    const samples = timeGrid(end, spec.solver.step).map(t => {
      const dt = t - previous;
      const nextSpeed = speed + acceleration * dt;
      distance += 0.5 * (speed + nextSpeed) * dt;
      if (reached && t === end) distance = travel;
      speed = nextSpeed;
      previous = t;
      return { t, values: { speed, distance, acceleration, driveForce, frictionForce, staticLimit } };
    });
    const events: PhysicsEvent[] = [];
    if (sliding) events.push({ t: 0, kind: 'slip', values: { acceleration } });
    if (reached) events.push({ t: end, kind: 'ramp_end', values: { distance, speed } });
    return { samples, events, ended: reached ? 'contact' : 'duration',
      summary: { criticalAngle, slipTime: sliding ? 0 : null, endTime: reached ? end : null, peakSpeed: speed } };
  },
  verify,
  scene(spec) {
    const { angle } = spec.parameters;
    const length = 2.9;
    const thickness = 0.13;
    const blockLength = 0.35;
    const blockHeight = 0.25;
    const foot: Vec3 = [1.55, 0.14, 0];
    const downhill: Vec3 = [Math.cos(angle), -Math.sin(angle), 0];
    const normal: Vec3 = [Math.sin(angle), Math.cos(angle), 0];
    const onRamp = (up: number, above: number): Vec3 => [
      foot[0] - up * downhill[0] + above * normal[0],
      foot[1] - up * downhill[1] + above * normal[1], 0,
    ];
    const stand = onRamp(length - 0.24, -thickness);
    return {
      axes: 'right-handed-y-up', metersToWorld: 1,
      reference: { kind: 'plane', width: 4.1 },
      camera: { target: [0.18, 1.18, 0], position: [1.6, 2.38, 5.2], span: 4.48 },
      objects: [
        { id: 'stand', label: '', color: '#526c69', position: fixed([stand[0], stand[1] / 2, 0]),
          geometry: { type: 'box', size: [0.14, stand[1], 0.78] } },
        { id: 'ramp', label: '', color: '#507d72', position: fixed(onRamp(length / 2, -thickness / 2)),
          geometry: { type: 'orientedBox', size: [length, thickness, 0.92], rotationZ: -angle } },
        { id: 'block', label: '木块', color: '#bf793c',
          position: bind(onRamp(travel + blockLength / 2, blockHeight / 2), 'distance', downhill),
          geometry: { type: 'orientedBox', size: [blockLength, blockHeight, 0.5], rotationZ: -angle } },
      ],
      visible: ['speed', 'acceleration', 'driveForce', 'frictionForce', 'staticLimit'],
    };
  },
};
