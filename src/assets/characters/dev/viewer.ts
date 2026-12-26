/**
 * 角色 rig 檢視器（僅供 `npm run dev` 時開啟 /src/assets/characters/dev/viewer.html，不進 build）。
 *
 * URL 參數：
 * - fighter=chef|firefighter|surgeon|worker、variant=primary|alternate、action=<ActionState>、p=0–1
 * - grid=N：同一動作 N 格逐格對照（contact sheet）；cam=front|side|tq|back|top；shot=1 隱藏 UI
 * - loco=f,r：move / dash 的本地速度；flags=superArmor,adrenaline,…；ghost=1 顯示 1.1m 外對手膠囊
 */

import * as THREE from 'three';
import { ACTION_STATES, FIGHTER_IDS, LOOPING_ACTION_STATES, type ActionState, type FighterId } from '../../../types/combat';
import type { CharacterVariant, RigVisualFlags } from '../../../types/assets';
import { loadCharacterRig } from '../loader';
import { CHARACTER_ASSETS } from '../manifest';
import type { CharacterRigInstanceExt } from '../types';

const params = new URLSearchParams(location.search);
const fighter = (params.get('fighter') ?? 'chef') as FighterId;
const variant = (params.get('variant') ?? 'primary') as CharacterVariant;
let action = (params.get('action') ?? 'idle') as ActionState;
let progress = Number(params.get('p') ?? '0');
const grid = Math.max(0, Math.min(24, Number(params.get('grid') ?? '0')));
const camMode = params.get('cam') ?? 'tq';
const shot = params.get('shot') === '1';
const loco = (params.get('loco') ?? '4,0').split(',').map(Number);
const ghost = params.get('ghost') === '1';
const flagList = (params.get('flags') ?? '').split(',').filter(Boolean);
if (shot) document.body.classList.add('shot');

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#2a2f38');
scene.add(new THREE.HemisphereLight('#dfe8ff', '#3b3229', 1.6));
const sun = new THREE.DirectionalLight('#fff4e6', 3.2);
sun.position.set(2.5, 5, 3.5);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -3;
sun.shadow.camera.right = 3;
sun.shadow.camera.top = 3;
sun.shadow.camera.bottom = -3;
scene.add(sun);
const fill = new THREE.DirectionalLight('#9fc4ff', 0.8);
fill.position.set(-3, 2, -2);
scene.add(fill);
const ground = new THREE.Mesh(new THREE.CircleGeometry(4, 48), new THREE.MeshStandardMaterial({ color: '#4a4f58', roughness: 0.9 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const gridHelper = new THREE.GridHelper(8, 16, '#6b7280', '#3f4652');
(gridHelper.material as THREE.Material).transparent = true;
(gridHelper.material as THREE.Material).opacity = 0.35;
scene.add(gridHelper);
if (ghost) {
  const cap = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.4, 0.95, 4, 12),
    new THREE.MeshBasicMaterial({ color: '#ff5a5a', wireframe: true, transparent: true, opacity: 0.35 }),
  );
  cap.position.set(0, 0.875, 1.1);
  scene.add(cap);
}

const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 50);
function placeCamera(cam: THREE.PerspectiveCamera, mode: string): void {
  const target = new THREE.Vector3(0, 0.95, 0.25);
  const d = Number(params.get('dist') ?? (grid > 0 ? 3.4 : 4.6));
  const dirs: Record<string, THREE.Vector3> = {
    front: new THREE.Vector3(0, 0.12, 1),
    back: new THREE.Vector3(0, 0.12, -1),
    side: new THREE.Vector3(-1, 0.1, 0.05),
    tq: new THREE.Vector3(-0.75, 0.22, 0.75),
    top: new THREE.Vector3(0, 1, 0.02),
  };
  const dir = (dirs[mode] ?? dirs.tq ?? new THREE.Vector3(0, 0, 1)).clone().normalize();
  cam.position.copy(target).addScaledVector(dir, d);
  cam.lookAt(target);
}

const info = document.getElementById('info') as HTMLDivElement;
const ui = document.getElementById('ui') as HTMLDivElement;
const labels: HTMLDivElement[] = [];

function sel<T extends string>(values: readonly T[], value: T, onChange: (v: T) => void): HTMLSelectElement {
  const s = document.createElement('select');
  for (const v of values) s.append(new Option(v, v, v === value, v === value));
  s.onchange = () => onChange(s.value as T);
  ui.append(s);
  return s;
}

function reloadWith(key: string, value: string): void {
  params.set(key, value);
  location.search = params.toString();
}

let rig: CharacterRigInstanceExt | null = null;
let instance = 1;
let playing = false;
let slider: HTMLInputElement | null = null;

function frames(a: ActionState): number {
  const clip = CHARACTER_ASSETS[fighter].clips[a];
  void clip;
  return 60;
}

function buildUi(): void {
  sel(FIGHTER_IDS, fighter, (v) => reloadWith('fighter', v));
  sel(['primary', 'alternate'] as const, variant, (v) => reloadWith('variant', v));
  sel(ACTION_STATES, action, (v) => {
    action = v;
    instance++;
    progress = 0;
    if (slider) slider.value = '0';
  });
  sel(['tq', 'front', 'side', 'back', 'top'] as const, camMode as 'tq', (v) => reloadWith('cam', v));
  slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '0';
  slider.max = '1';
  slider.step = '0.001';
  slider.value = String(progress);
  slider.oninput = () => {
    progress = Number(slider?.value ?? 0);
    playing = false;
  };
  ui.append(slider);
  const play = document.createElement('button');
  play.textContent = '▶ / ❚❚';
  play.onclick = () => {
    playing = !playing;
    if (playing) {
      instance++;
      progress = 0;
    }
  };
  ui.append(play);
  for (const flag of ['superArmor', 'paralysis', 'burn', 'adrenaline', 'meterFull', 'invulnerable'] as const) {
    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = flagList.includes(flag);
    cb.onchange = () => rig?.setVisualFlags({ [flag]: cb.checked } as Partial<RigVisualFlags>);
    label.append(cb, flag);
    ui.append(label);
  }
  const hit = document.createElement('button');
  hit.textContent = '受擊';
  hit.onclick = () => rig?.pulseReaction('hit', 1);
  const guard = document.createElement('button');
  guard.textContent = '防禦';
  guard.onclick = () => rig?.pulseReaction('guard', 1);
  ui.append(hit, guard);
}

function stateFor(a: ActionState, p: number, inst: number) {
  const looping = (LOOPING_ACTION_STATES as readonly ActionState[]).includes(a);
  return {
    action: a,
    actionInstance: inst,
    drive: looping ? ({ mode: 'timestep', timeScale: 1 } as const) : ({ mode: 'normalized', progress: p } as const),
    locomotion: { forward: loco[0] ?? 0, right: loco[1] ?? 0 },
    fadeSeconds: 0,
  };
}

function renderGrid(): void {
  if (!rig) return;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const cols = Math.ceil(Math.sqrt(grid * (w / h) * 0.55));
  const rows = Math.ceil(grid / cols);
  const cw = Math.floor(w / cols);
  const ch = Math.floor(h / rows);
  renderer.setScissorTest(true);
  renderer.setClearColor('#20242b');
  renderer.clear();
  const looping = (LOOPING_ACTION_STATES as readonly ActionState[]).includes(action);
  const clipDuration = 1;
  for (let i = 0; i < grid; i++) {
    const p = grid === 1 ? progress : i / (grid - 1);
    if (looping) {
      rig.playState(stateFor(action, 0, 1), i === 0 ? 0 : clipDuration / grid);
    } else {
      rig.playState(stateFor(action, p, 1), 1 / 60);
    }
    rig.root.updateMatrixWorld(true);
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = col * cw;
    const y = h - (row + 1) * ch;
    renderer.setViewport(x, y, cw, ch);
    renderer.setScissor(x, y, cw, ch);
    camera.aspect = cw / ch;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    const label = labels[i] ?? document.createElement('div');
    if (!labels[i]) {
      label.style.cssText = 'position:fixed;color:#fff;font:12px ui-monospace,monospace;text-shadow:0 1px 2px #000;z-index:3';
      document.body.append(label);
      labels[i] = label;
    }
    label.style.left = `${x + 6}px`;
    label.style.top = `${row * ch + 4}px`;
    label.textContent = looping ? `${action} t${i}` : `${action} ${(p * 100).toFixed(0)}%`;
  }
  renderer.setScissorTest(false);
}

let last = performance.now();
function loop(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (rig) {
    if (grid > 0) {
      renderGrid();
    } else {
      if (playing) {
        progress += dt * (60 / frames(action));
        if (progress > 1) {
          progress = 0;
          instance++;
        }
        if (slider) slider.value = String(progress);
      }
      rig.playState(stateFor(action, progress, instance), dt);
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
      renderer.render(scene, camera);
      const markers = rig.getImpactMarkers(action);
      info.textContent = `${fighter}/${variant} ${action} p=${progress.toFixed(3)} 高 ${rig.heightMeters.toFixed(2)}m 命中標記 [${markers
        .map((m) => m.toFixed(2))
        .join(', ')}] 道具 [${rig.getActiveProps().join(', ')}] 邊緣光 ${rig.getRimChannel()} draw calls ${renderer.info.render.calls}`;
    }
  }
  requestAnimationFrame(loop);
}

window.addEventListener('resize', () => renderer.setSize(window.innerWidth, window.innerHeight));
placeCamera(camera, camMode);
buildUi();
loadCharacterRig(fighter, { variant, quality: 'medium' })
  .then((r) => {
    rig = r;
    scene.add(r.root);
    r.setVisualFlags(Object.fromEntries(flagList.map((f) => [f, true])) as Partial<RigVisualFlags>);
    requestAnimationFrame((t) => {
      last = t;
      loop(t);
      requestAnimationFrame(() => {
        document.title = 'ready';
      });
    });
  })
  .catch((err: unknown) => {
    info.textContent = `載入失敗：${String(err)}`;
    document.title = 'error';
    console.error(err);
  });
