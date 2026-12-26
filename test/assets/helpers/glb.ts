/**
 * 測試用 GLB 工具（不加依賴、不連網）：
 * - `readGlb`：解析 GLB 標頭、JSON chunk 與 BIN chunk。
 * - `imageSize`：讀 PNG / JPEG 標頭尺寸。
 * - `loadGltfWithoutImages`：移除貼圖後以 GLTFLoader 在 Node 解析（含 meshopt），得到真實網格、骨架與動畫。
 */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const PUBLIC_DIR = path.join(REPO_ROOT, 'public');

export interface GlbJson {
  asset?: { version?: string };
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: {
    name?: string;
    children?: number[];
    mesh?: number;
    skin?: number;
    translation?: number[];
    rotation?: number[];
    scale?: number[];
  }[];
  meshes?: { name?: string; primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[] }[];
  accessors?: { count: number; type: string; componentType: number; max?: number[]; min?: number[] }[];
  materials?: { name?: string }[];
  skins?: { joints: number[] }[];
  images?: { uri?: string; bufferView?: number; mimeType?: string }[];
  textures?: unknown[];
  samplers?: unknown[];
  buffers?: { uri?: string; byteLength: number }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number }[];
  animations?: { name?: string; channels: { target: { node?: number; path: string } }[] }[];
  extensionsUsed?: string[];
  extensionsRequired?: string[];
}

export interface ParsedGlb {
  readonly bytes: Buffer;
  readonly json: GlbJson;
  readonly bin: Buffer;
}

export function publicPath(relative: string): string {
  return path.join(PUBLIC_DIR, relative);
}

export function readGlb(file: string): ParsedGlb {
  const bytes = readFileSync(file);
  if (bytes.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file}: not a GLB`);
  const jsonLen = bytes.readUInt32LE(12);
  if (bytes.readUInt32LE(16) !== 0x4e4f534a) throw new Error(`${file}: first chunk is not JSON`);
  const json = JSON.parse(bytes.subarray(20, 20 + jsonLen).toString('utf8')) as GlbJson;
  const binOff = 20 + jsonLen;
  const bin = binOff + 8 <= bytes.length ? bytes.subarray(binOff + 8, binOff + 8 + bytes.readUInt32LE(binOff)) : Buffer.alloc(0);
  return { bytes, json, bin };
}

export function imageSize(buf: Buffer): { width: number; height: number } {
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1] ?? 0;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  throw new Error('unsupported image header');
}

/** 以 GLB 節點 TRS 建立 Object3D 階層（不需 GLTFLoader），回傳 name → 節點。 */
export async function nodeHierarchy(json: GlbJson): Promise<{ root: THREE.Object3D; byName: Map<string, THREE.Object3D> }> {
  const THREE_ = await import('three');
  const objs = (json.nodes ?? []).map((n) => {
    const o = new THREE_.Object3D();
    o.name = n.name ?? '';
    if (n.translation) o.position.fromArray(n.translation);
    if (n.rotation) o.quaternion.fromArray(n.rotation);
    if (n.scale) o.scale.fromArray(n.scale);
    return o;
  });
  (json.nodes ?? []).forEach((n, i) => (n.children ?? []).forEach((c) => objs[i]?.add(objs[c] as THREE.Object3D)));
  const root = new THREE_.Object3D();
  for (const i of json.scenes?.[json.scene ?? 0]?.nodes ?? []) root.add(objs[i] as THREE.Object3D);
  root.updateMatrixWorld(true);
  return { root, byName: new Map(objs.map((o) => [o.name, o])) };
}

function stripImages(parsed: ParsedGlb): ArrayBuffer {
  const json = structuredClone(parsed.json) as GlbJson & { materials?: Record<string, unknown>[] };
  delete json.images;
  delete json.textures;
  delete json.samplers;
  for (const m of (json.materials ?? []) as Record<string, Record<string, unknown> | undefined>[]) {
    const pbr = m.pbrMetallicRoughness;
    if (pbr) {
      delete pbr.baseColorTexture;
      delete pbr.metallicRoughnessTexture;
    }
    delete m.normalTexture;
    delete m.occlusionTexture;
    delete m.emissiveTexture;
  }
  let js = Buffer.from(JSON.stringify(json), 'utf8');
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const binChunk = parsed.bytes.subarray(20 + parsed.bytes.readUInt32LE(12));
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + js.length + binChunk.length, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(js.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const out = Buffer.concat([header, jsonHeader, js, binChunk]);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}

const gltfCache = new Map<string, Promise<GLTF>>();

/** 在 Node 以 GLTFLoader 解析本地 GLB（移除貼圖，保留網格、骨架、動畫）。 */
export function loadGltfWithoutImages(relative: string): Promise<GLTF> {
  let p = gltfCache.get(relative);
  if (!p) {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    p = loader.parseAsync(stripImages(readGlb(publicPath(relative))), '');
    gltfCache.set(relative, p);
  }
  return p;
}

/** 遞迴列出目錄下所有檔案（絕對路徑）。 */
export function walkFiles(dir: string, skipDirs: ReadonlySet<string> = new Set()): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!skipDirs.has(entry.name)) out.push(...walkFiles(full, skipDirs));
    } else {
      out.push(full);
    }
  }
  return out;
}

/** 轉成以 repo 根目錄為基準、`/` 分隔的相對路徑。 */
export function repoRelative(file: string): string {
  return path.relative(REPO_ROOT, file).split(path.sep).join('/');
}
