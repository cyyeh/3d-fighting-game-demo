/** 場地 WebGL 實機截圖 harness（由 shoot.mjs 載入；不進 vite build 與 vitest）。 */
import { ACESFilmicToneMapping, CapsuleGeometry, Mesh, MeshStandardMaterial, PCFShadowMap, PerspectiveCamera, SRGBColorSpace, Scene, WebGLRenderer } from 'three';
import { STAGE_IDS, type StageId } from '../../../src/types/combat';
import { createStageScene } from '../../../src/stages/index';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new WebGLRenderer({ canvas, antialias: false });
renderer.setPixelRatio(1);
renderer.outputColorSpace = SRGBColorSpace;
renderer.toneMapping = ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
const camera = new PerspectiveCamera(55, 960 / 540, 0.1, 400);
const w = window as unknown as Record<string, unknown>;

// 兩個角色替身（膠囊）以檢視陰影
const dummyMat = new MeshStandardMaterial({ color: '#c8c8c8', roughness: 0.6 });
const dummyGeo = new CapsuleGeometry(0.35, 1.1, 4, 12);

async function shoot(id: StageId, quality: 'low' | 'high', view: number): Promise<Record<string, unknown>> {
  const scene = new Scene();
  const stage = await createStageScene(id, { renderer, quality });
  scene.add(stage.root);
  scene.environment = stage.envMap;
  scene.background = stage.background;
  scene.fog = stage.fog;
  renderer.toneMappingExposure = stage.exposure;
  for (const x of [-3.5, 3.5]) {
    const m = new Mesh(dummyGeo, dummyMat);
    m.position.set(x, 0.9, 0);
    m.castShadow = true;
    scene.add(m);
  }
  const views = [
    [0, 3.0, 10.5, 0, 1.3, 0],
    [12.5, 4.5, 9.5, 0, 1.6, 0],
    [0, 7.5, -16, 0, 2.5, 0],
  ][view]!;
  camera.position.set(views[0]!, views[1]!, views[2]!);
  camera.lookAt(views[3]!, views[4]!, views[5]!);
  for (let i = 0; i < 90; i++) {
    stage.update(1 / 60);
    if (i === 30) stage.onCombatEvent?.({ type: 'ko', tick: 1, round: 1, winner: 0, loser: 1, position: { x: 0, y: 0, z: 0 } });
  }
  renderer.render(scene, camera);
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) { stage.update(1 / 60); renderer.render(scene, camera); }
  renderer.getContext().finish();
  const ms = (performance.now() - t0) / 20;
  const info = { calls: renderer.info.render.calls, tris: renderer.info.render.triangles, programs: renderer.info.programs?.length ?? 0 };
  const url = canvas.toDataURL('image/jpeg', 0.82);
  void ms;
  const env2 = stage.rebuildEnvironment(renderer);
  stage.dispose();
  scene.clear();
  renderer.renderLists.dispose();
  return { id, quality, view, url, ms, info, rebuilt: env2 !== null, mem: { ...renderer.info.memory } };
}

w.runAll = async (only: string[] | null): Promise<unknown[]> => {
  const out: unknown[] = [];
  const baseline = { ...renderer.info.memory };
  const ids = only ? STAGE_IDS.filter((id) => only.includes(id)) : STAGE_IDS;
  for (const id of ids) {
    out.push(await shoot(id, 'high', 0));
    out.push(await shoot(id, 'high', 1));
    out.push(await shoot(id, 'low', 2));
  }
  out.push({ baseline, final: { ...renderer.info.memory } });
  return out;
};
w.ready = true;
