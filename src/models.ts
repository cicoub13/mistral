import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

// Modèles GLB (préparés par tools/models.mjs) : avant = -Z, haut = +Y, mètres. Chargés à la demande, une seule fois.
export interface Part { pivot: THREE.Vector3; meshes: { g: THREE.BufferGeometry; m: THREE.MeshStandardMaterial }[] }
export type Model = Record<string, Part>;
const ready: Record<string, Model> = {}, wait: Record<string, Promise<void>> = {}, loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
/** Instruments de bord : invisibles de l'extérieur, autant d'appels de rendu économisés */
const INSIDE = /_(MFD|alerts|leftpanel|mfd\d|radar|radar_back\w*|uhf-box|warnings?|hsi|itt|oil|overhead|temp|torque|achs|adf|at|idr|psp|rpm|uap|uiz|ut7a|uvid-15m)(\.png)?$/;

function float(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) { const n = a.itemSize, o = new Float32Array(a.count * n); for (let i = 0; i < a.count; i++) for (let k = 0; k < n; k++) o[i * n + k] = a.getComponent(i, k); return new THREE.BufferAttribute(o, n); }

export function loadModels(names: string[]) {
  return Promise.all(names.map((n) => (wait[n] ??= loader.loadAsync(`models/${n}.glb`).then((gl) => {
    const out: Model = {}; gl.scene.updateMatrixWorld(true);
    for (const node of gl.scene.children) {
      const part: Part = { pivot: node.name === 'body' ? new THREE.Vector3() : node.position.clone(), meshes: [] }, T = new THREE.Matrix4().makeTranslation(part.pivot.clone().negate());
      node.traverse((o) => { const q = o as THREE.Mesh; if (!q.isMesh) return; const src = q.material as THREE.MeshStandardMaterial; if (INSIDE.test(src.name)) return;
        const g = new THREE.BufferGeometry(); for (const k of ['position', 'normal', 'uv']) if (q.geometry.attributes[k]) g.setAttribute(k, float(q.geometry.attributes[k])); g.setIndex(q.geometry.index); g.applyMatrix4(T.clone().multiply(q.matrixWorld));
        const m = new THREE.MeshStandardMaterial(); THREE.MeshStandardMaterial.prototype.copy.call(m, src); for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) t.anisotropy = 8; part.meshes.push({ g, m }); });
      out[node.name] = part;
    }
    ready[n] = out;
  }).catch((e) => { delete wait[n]; throw e; }))));
}
export const model = (n: string) => ready[n];
