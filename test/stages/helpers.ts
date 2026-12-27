import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  InstancedMesh,
  Matrix4,
  Mesh,
  Texture,
  Vector3,
  type BufferGeometry,
  type Object3D,
} from 'three';
import type { TextureSource } from '../../src/stages/index';

export const WORKSPACE_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const STAGES_PUBLIC_DIR = join(WORKSPACE_ROOT, 'public/assets/stages');
export const STAGES_SRC_DIR = join(WORKSPACE_ROOT, 'src/stages');
export const STAGES_LICENSE_FILE = join(WORKSPACE_ROOT, 'licenses/stages.md');

/**
 * Node 測試用貼圖來源：不觸碰瀏覽器 DOM／網路，記錄每個請求的相對路徑並回傳追蹤用 Texture。
 */
export class RecordingTextureSource implements TextureSource {
  readonly requests: Array<{ relPath: string; colorSpace: 'srgb' | 'linear' }> = [];
  readonly uniquePaths = new Set<string>();
  private readonly cache = new Map<string, Texture>();

  load(relPath: string, colorSpace: 'srgb' | 'linear'): Texture {
    this.requests.push({ relPath, colorSpace });
    this.uniquePaths.add(relPath);
    const key = `${relPath}|${colorSpace}`;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const tex = new Texture();
    tex.name = relPath;
    this.cache.set(key, tex);
    return tex;
  }
}

export function walkFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results.sort();
}

export function toPosixRel(baseDir: string, fullPath: string): string {
  return relative(baseDir, fullPath).split('\\').join('/');
}

export function sumUniqueFileBytes(relPaths: Iterable<string>): number {
  const seen = new Set<string>();
  let total = 0;
  for (const rel of relPaths) {
    if (seen.has(rel)) continue;
    seen.add(rel);
    const full = join(STAGES_PUBLIC_DIR, rel);
    total += statSync(full).size;
  }
  return total;
}

/**
 * 解析 PNG 與 JPEG 檔案標頭取得真實像素寬高（不依賴外部套件）。
 */
export function parseImageDimensions(filePath: string): { width: number; height: number } {
  const buf = readFileSync(filePath);
  // PNG: 8-byte signature + IHDR width(4) + height(4) at offset 16
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return {
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
    };
  }
  // JPEG: SOI (FF D8) followed by segments until SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11 / SOF13..SOF15
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      while (i < buf.length && buf[i] === 0xff) i++;
      if (i >= buf.length) break;
      const marker = buf[i]!;
      i++;
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (i + 2 > buf.length) break;
      const segLen = buf.readUInt16BE(i);
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && i + 7 < buf.length) {
        return {
          height: buf.readUInt16BE(i + 3),
          width: buf.readUInt16BE(i + 5),
        };
      }
      i += segLen;
    }
  }
  throw new Error(`Unsupported or corrupted image format: ${filePath}`);
}

export function hasAncestorKey(obj: Object3D, key: string): boolean {
  let cur: Object3D | null = obj;
  while (cur) {
    if (cur.userData[key] === true) return true;
    cur = cur.parent;
  }
  return false;
}

const _v0 = new Vector3();
const _v1 = new Vector3();
const _v2 = new Vector3();
const _m01 = new Vector3();
const _m12 = new Vector3();
const _m20 = new Vector3();
const _instM = new Matrix4();
const _worldM = new Matrix4();

/**
 * 以世界座標逐一走訪 Mesh（或 InstancedMesh 每個 instance）所有三角形之三個頂點與三條邊中點。
 */
export function forEachWorldTriangleSample(
  mesh: Mesh,
  visitor: (point: Vector3, instanceIndex: number) => void,
): void {
  const geo: BufferGeometry | undefined = mesh.geometry;
  if (!geo) return;
  const pos = geo.attributes.position;
  if (!pos) return;
  const index = geo.index;
  const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);
  if (triCount === 0) return;

  const isInstanced = mesh instanceof InstancedMesh;
  const instanceCount = isInstanced ? mesh.count : 1;

  for (let inst = 0; inst < instanceCount; inst++) {
    if (isInstanced) {
      mesh.getMatrixAt(inst, _instM);
      _worldM.multiplyMatrices(mesh.matrixWorld, _instM);
    } else {
      _worldM.copy(mesh.matrixWorld);
    }

    for (let t = 0; t < triCount; t++) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

      _v0.fromBufferAttribute(pos, i0).applyMatrix4(_worldM);
      _v1.fromBufferAttribute(pos, i1).applyMatrix4(_worldM);
      _v2.fromBufferAttribute(pos, i2).applyMatrix4(_worldM);

      _m01.addVectors(_v0, _v1).multiplyScalar(0.5);
      _m12.addVectors(_v1, _v2).multiplyScalar(0.5);
      _m20.addVectors(_v2, _v0).multiplyScalar(0.5);

      visitor(_v0, inst);
      visitor(_v1, inst);
      visitor(_v2, inst);
      visitor(_m01, inst);
      visitor(_m12, inst);
      visitor(_m20, inst);
    }
  }
}

// ---------------------------------------------------------------------------
// licenses/stages.md 解析（assetsAndLicenses 與 measure.report 共用）
// ---------------------------------------------------------------------------

export interface LicenseEntry {
  headingId: string;
  fields: Record<string, string>;
}

export const REQUIRED_LICENSE_FIELDS = ['ID', '名稱', '作者', '來源網址', '授權', '使用檔案', '修改說明'] as const;

export function parseStageLicenses(markdown: string): Map<string, LicenseEntry> {
  const entries = new Map<string, LicenseEntry>();
  const sections = markdown.split(/^###\s+/m).slice(1);
  for (const section of sections) {
    const lines = section.split(/\r?\n/);
    const headingId = (lines[0] ?? '').trim();
    if (!headingId) continue;
    const fields: Record<string, string> = {};
    for (const line of lines.slice(1)) {
      const m = line.match(/^-\s+\*\*(.+?)\*\*:\s*(.+)$/);
      if (m && m[1] && m[2]) {
        fields[m[1].trim()] = m[2].trim();
      }
    }
    entries.set(headingId, { headingId, fields });
  }
  return entries;
}

/** 依 licenses/stages.md「使用檔案」欄位，反查某個 public/assets/stages 相對路徑所屬的授權 ID。 */
export function licenseIdsForPaths(
  entries: Map<string, LicenseEntry>,
  relPaths: Iterable<string>,
): Set<string> {
  const fileToId = new Map<string, string>();
  for (const [id, entry] of entries) {
    const used = entry.fields['使用檔案'] ?? '';
    for (const m of used.matchAll(/public\/assets\/stages\/([^\s`,]+)/g)) {
      if (m[1]) fileToId.set(m[1], id);
    }
  }
  const out = new Set<string>();
  for (const rel of relPaths) {
    const id = fileToId.get(rel);
    if (id) out.add(id);
  }
  return out;
}
