import { materialColor } from './palette.ts';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { trackedObjects } from '../../../packages/model-registry/spatial.ts';
import type { Run, SceneObject, SceneSpec, Vec3 } from '../../../packages/contracts/types.ts';
import { worldPosition } from '../../../packages/model-registry/model.ts';
import { frameAt } from '../../../packages/physics-core/exports.ts';

interface BuiltObject {
  spec: SceneObject;
  mesh: THREE.Mesh;
  shadow?: THREE.Mesh;
}
const ink = '#464646';
const yAxis = new THREE.Vector3(0, 1, 0);
const material = (color: string) => new THREE.MeshStandardMaterial({ color, roughness: 0.47, metalness: 0.04 });

function createObject(spec: SceneObject, scale: number, color: string): BuiltObject {
  const geometry = spec.geometry;
  let shape: THREE.BufferGeometry;
  if (geometry.type === 'sphere') shape = new THREE.SphereGeometry(geometry.size[0] * scale, 40, 28);
  else if (geometry.type === 'box' || geometry.type === 'orientedBox') {
    shape = new THREE.BoxGeometry(...geometry.size.map(value => value * scale) as Vec3);
  }
  else if (geometry.type === 'rod') {
    shape = new THREE.CylinderGeometry(geometry.radius * scale, geometry.radius * scale, 1, 14);
    shape.translate(0, 0.5, 0);
  } else if (geometry.type === 'spring') {
    const points = Array.from({ length: 105 }, (_, i) => {
      const progress = i / 104;
      const radius = geometry.radius * scale * Math.min(1, progress * 35, (1 - progress) * 35);
      return new THREE.Vector3(radius * Math.cos(16 * Math.PI * progress), progress,
        radius * Math.sin(16 * Math.PI * progress));
    });
    shape = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 108, geometry.radius * scale / 6, 7, false);
  } else throw new Error('Unknown geometry.');
  const mesh = new THREE.Mesh(shape, material(materialColor(spec.id, color)));
  if (geometry.type === 'orientedBox') mesh.rotation.z = geometry.rotationZ;
  if (geometry.type === 'box' && spec.label) {
    const [width, height, depth] = geometry.size.map(value => value * scale);
    const wheelShape = new THREE.CylinderGeometry(0.076 * scale, 0.076 * scale, 0.039 * scale, 16);
    const wheelMaterial = material('#252525');
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) {
        const wheel = new THREE.Mesh(wheelShape, wheelMaterial);
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(end * width * 0.32, -height * 0.77, side * depth * 0.49);
        mesh.add(wheel);
      }
    }
  }
  const shadow = geometry.type === 'sphere' ?
    new THREE.Mesh(new THREE.CircleGeometry(geometry.size[0] * scale * 1.35, 32),
      new THREE.MeshBasicMaterial({ color: '#333333', transparent: true, opacity: 0.16 })) : undefined;
  if (shadow) shadow.rotation.x = -Math.PI / 2;
  return { spec, mesh, shadow };
}

function line(scene: THREE.Scene, points: Vec3[], color: string) {
  const item = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points.map(point => new THREE.Vector3(...point))),
    new THREE.LineBasicMaterial({ color }));
  scene.add(item);
}

function createReference(scene: THREE.Scene, spec: SceneSpec) {
  const reference = spec.reference;
  const scale = spec.metersToWorld;
  const ticks: { label: string; pos: Vec3 }[] = [];
  if (reference.kind === 'height') {
    const extent = reference.max * scale;
    const grid = new THREE.GridHelper(extent * 0.66, 14, '#aaaaaa', '#cccccc');
    scene.add(grid);
    const offset = extent * -0.22;
    const step = reference.max > 80 ? 20 : reference.max > 40 ? 10 : reference.max > 15 ? 5 : reference.max > 6 ? 2 : 0.5;
    const top = Math.floor(reference.max / step) * step;
    line(scene, [[offset, 0, 0], [offset, top * scale, 0]], '#777777');
    for (let height = 0; height <= top; height += step) {
      line(scene, [[offset, height * scale, 0], [offset + extent * 0.035, height * scale, 0]], '#777777');
      ticks.push({ label: `${height} m`, pos: [offset - extent * 0.015, height * scale, 0] });
    }
  } else {
    const width = reference.width * scale;
    scene.add(new THREE.GridHelper(width, 18, '#bbbbbc', '#d7d7d7'));
    if (reference.kind === 'track') {
      for (const z of [-0.34, 0.34]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(width, 0.07 * scale, 0.055 * scale), material('#474747'));
        rail.position.set(0, 0.035 * scale, z * scale);
        scene.add(rail);
      }
    }
  }
  return ticks;
}

export function PhysicalScene({ run, t, color }: { run: Run; t: number; color: string }) {
  const host = useRef<HTMLDivElement>(null);
  const resetCamera = useRef<() => void>(() => {});
  const tracked = trackedObjects[run.spec.model.id];
  const labels = useRef<HTMLDivElement>(null);
  const draw = useRef<(t: number) => void>(() => {});
  const latestTime = useRef(t);
  const [error, setError] = useState('');
  latestTime.current = t;

  useEffect(() => {
    const element = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setError('WebGL2 is unavailable. Trajectories and readings are still available.');
      return;
    }
    setError('');
    renderer.setPixelRatio(Math.min(1.65, window.devicePixelRatio));
    renderer.setClearColor('#f3f3f3', 0);
    element.prepend(renderer.domElement);

    const specification = run.scene;
    const { metersToWorld: scale, camera: view } = specification;
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 10000);
    camera.position.set(...view.position);
    camera.lookAt(...view.target);
    const orbit = tracked ? new OrbitControls(camera, renderer.domElement) : null;
    if (orbit) {
      orbit.target.set(...view.target);
      orbit.enablePan = false;
      orbit.minZoom = .55;
      orbit.maxZoom = 4;
      orbit.update();
      orbit.saveState();
    }
    scene.add(new THREE.HemisphereLight('#ffffff', '#929292', 2.4));
    const key = new THREE.DirectionalLight('#fffafa', 2.3);
    key.position.set(2, 6, 5);
    scene.add(key);
    const ticks = createReference(scene, specification);
    const objects = specification.objects.map(object => createObject(object, scale, color));
    for (const item of objects) {
      scene.add(item.mesh);
      if (item.shadow) scene.add(item.shadow);
    }
    if (tracked) {
      const stride = Math.ceil(run.trace.samples.length / 1300);
      for (const id of tracked) {
        const object = objects.find(({ spec }) => spec.id === id);
        if (!object) continue;
        const points = run.trace.samples.filter((_, i) => i % stride === 0 || i === run.trace.samples.length - 1);
        const path = new THREE.BufferGeometry().setFromPoints(points.map(sample =>
          new THREE.Vector3(...worldPosition(object.spec.position, sample.values, scale))));
        scene.add(new THREE.Line(path, new THREE.LineBasicMaterial({
          color: materialColor(id, color), transparent: true, opacity: .64, depthWrite: false,
        })));
      }
    }
    const overlay = labels.current!;
    const overlays = [...ticks.map(tick => ({ text: tick.label, kind: 'tick', point: () => new THREE.Vector3(...tick.pos) })),
      ...objects.filter(({ spec }) => spec.label && (spec.geometry.type === 'box' || spec.geometry.type === 'orientedBox')).map(item => ({
        text: item.spec.label, kind: 'mass',
        point: () => item.mesh.position.clone().add(new THREE.Vector3(0, 0.36 * scale, 0)),
      }))].map(label => {
      const tag = document.createElement('span');
      tag.className = `scene-label ${label.kind}`;
      tag.textContent = label.text;
      tag.style.color = ink;
      overlay.append(tag);
      return { ...label, tag };
    });
    let width = 1;
    let height = 1;
    draw.current = (time: number) => {
      const sample = frameAt(run.trace, time, true)!;
      const positions: Record<string, { position: number[]; bottom?: number; from?: number[]; to?: number[];
        corners?: number[][] }> = {};
      for (const item of objects) {
        const { mesh, spec } = item;
        if ('from' in spec.geometry) {
          const from = new THREE.Vector3(...worldPosition(spec.geometry.from, sample.values, scale));
          const to = new THREE.Vector3(...worldPosition(spec.geometry.to, sample.values, scale));
          const delta = to.clone().sub(from);
          mesh.position.copy(from);
          mesh.scale.y = delta.length();
          mesh.quaternion.setFromUnitVectors(yAxis, delta.normalize());
          mesh.updateMatrixWorld(true);
          positions[spec.id] = { position: mesh.position.toArray(),
            from: mesh.localToWorld(new THREE.Vector3()).toArray(),
            to: mesh.localToWorld(new THREE.Vector3(0, 1, 0)).toArray() };
        } else {
          mesh.position.set(...worldPosition(spec.position, sample.values, scale));
          positions[spec.id] = { position: mesh.position.toArray() };
          if (spec.geometry.type === 'orientedBox') {
            const { parameters } = (mesh.geometry as THREE.BoxGeometry);
            mesh.updateMatrixWorld(true);
            positions[spec.id].corners = [-1, 1].flatMap(side => [-1, 1].map(vertical =>
              mesh.localToWorld(new THREE.Vector3(side * parameters.width / 2, vertical * parameters.height / 2, 0)).toArray()));
          }
          if (spec.geometry.type === 'sphere') {
            positions[spec.id].bottom = mesh.position.y - spec.geometry.size[0] * scale;
            if (item.shadow) {
              item.shadow.position.set(mesh.position.x, 0.006 * scale, mesh.position.z);
              item.shadow.scale.setScalar(1 + Math.min(1.4, mesh.position.y / view.span));
            }
          }
        }
      }
      for (const label of overlays) {
        const projected = label.point().project(camera);
        label.tag.style.left = `${(projected.x * 0.5 + 0.5) * width}px`;
        label.tag.style.top = `${(0.5 - projected.y * 0.5) * height}px`;
      }
      renderer.render(scene, camera);
      element.dataset.meshes = JSON.stringify(positions);
      element.dataset.sampleTime = String(sample.t);
      if (orbit) element.dataset.cameraPosition = JSON.stringify(camera.position.toArray());
    };

    const resize = () => {
      width = Math.max(1, element.clientWidth);
      height = Math.max(1, element.clientHeight);
      const aspect = width / height;
      const span = specification.reference.kind === 'height' ? view.span * Math.max(1, 0.73 / aspect) :
        view.span / Math.min(1.9, aspect);
      camera.left = -span * aspect / 2;
      camera.right = -camera.left;
      camera.top = span / 2;
      camera.bottom = -camera.top;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
      draw.current(latestTime.current);
    };
    const redraw = () => draw.current(latestTime.current);
    orbit?.addEventListener('change', redraw);
    resetCamera.current = () => orbit?.reset();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();

    return () => {
      draw.current = () => {};
      observer.disconnect();
      orbit?.removeEventListener('change', redraw);
      orbit?.dispose();
      resetCamera.current = () => {};
      scene.traverse(child => {
        if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
          child.geometry.dispose();
          const materials = Array.isArray(child.material) ? child.material : [child.material];
          materials.forEach(entry => entry.dispose());
        }
      });
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      overlay.replaceChildren();
    };
  }, [run, color, tracked]);

  useEffect(() => draw.current(t), [run, t]);
  return <div className={`scene-view scene-${run.scene.reference.kind}`} ref={host} data-testid="scene"
    data-model={run.spec.model.id} data-run={run.trace.runId} aria-label={`3D scene for ${run.spec.question}`}>
    <div className="scene-labels" ref={labels} aria-hidden="true" />
    {error && <p role="status" className="scene-error">{error}</p>}
    {tracked && <button type="button" className="scene-reset" onClick={() => resetCamera.current()}>Reset view</button>}
    <span className="scene-axis" aria-hidden="true">{run.scene.reference.kind === 'height' ? '↑ y' : tracked ? 'y up · x/z horizontal' : 'x →'}</span>
  </div>;
}
