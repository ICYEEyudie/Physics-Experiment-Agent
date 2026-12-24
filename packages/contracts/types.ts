export type Scalars = Record<string, number>;
export type Metrics = Record<string, number | null>;
export type Vec3 = [number, number, number];

export interface ExperimentSpec {
  id: string;
  question: string;
  model: { id: string; version: string };
  parameters: Scalars;
  initial: Scalars;
  units: Record<string, string>;
  boundary: string[];
  assumptions: string[];
  solver: { duration: number; step: number };
  goals: string[];
  measurements: string[];
}

export interface Sample { t: number; values: Scalars }
export interface PhysicsEvent { t: number; kind: string; values: Scalars }
export interface SimulationTrace {
  runId: string;
  experimentId: string;
  model: ExperimentSpec['model'];
  samples: Sample[];
  events: PhysicsEvent[];
  summary: Metrics;
  ended: 'duration' | 'contact';
}

export interface Binding {
  at: Vec3;
  terms: Record<string, Vec3>;
  rotation?: { key: string; radial: Vec3; tangent: Vec3 };
}
export type Geometry = { type: 'sphere' | 'box'; size: Vec3 } |
  { type: 'orientedBox'; size: Vec3; rotationZ: number } | {
  type: 'spring' | 'rod'; radius: number; from: Binding; to: Binding;
};
export interface SceneObject {
  id: string;
  label: string;
  color: string;
  position: Binding;
  geometry: Geometry;
}
export interface SceneSpec {
  axes: 'right-handed-y-up';
  metersToWorld: number;
  camera: { target: Vec3; position: Vec3; span: number };
  reference: { kind: 'height'; max: number } | { kind: 'track'; width: number } | { kind: 'plane'; width: number };
  objects: SceneObject[];
  visible: string[];
}

export interface ValidationCheck {
  name: string;
  reference: number | null;
  actual: number | null;
  error: number | null;
  tolerance: number | null;
  status: 'PASS' | 'FAIL' | 'NOT_RUN';
  reason: string;
}
export interface ValidationReport {
  runId: string;
  status: ValidationCheck['status'];
  checks: ValidationCheck[];
}

export interface Run {
  spec: ExperimentSpec;
  trace: SimulationTrace;
  scene: SceneSpec;
  verification: ValidationReport;
}
