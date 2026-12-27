import { describe, expect, it } from 'vitest';
import {
  Group,
  Material,
  Mesh,
  MeshPhysicalMaterial,
  Points,
} from 'three';
import { STAGE_IDS } from '../../src/types/combat';
import {
  ARENA_GEOMETRY,
  CAMERA_CLEARANCE,
  OCCLUDER_USERDATA_KEY,
} from '../../src/types/stage';
import {
  STAGE_ROLE_USERDATA_KEY,
  buildStage,
  type StageRole,
} from '../../src/stages/index';
import { OCCLUDER_SECTOR_COUNT } from '../../src/stages/common/occluders';
import {
  RecordingTextureSource,
  forEachWorldTriangleSample,
  hasAncestorKey,
} from './helpers';

const VALID_ROLES = new Set<StageRole>([
  'floor',
  'boundaryMarker',
  'structure',
  'prop',
  'overhead',
  'backdrop',
  'particles',
]);

const EPS = 1e-4;

describe('空間規範與鏡頭淨空驗證（頂點＋三角形邊中點＋InstancedMesh）', () => {
  for (const id of STAGE_IDS) {
    it(`${id}：靜止與動態更新後皆嚴格符合 ARENA_GEOMETRY 與 CAMERA_CLEARANCE`, () => {
      const build = buildStage(id, { quality: 'high', textures: new RecordingTextureSource() });

      const checkSpatial = (phase: string): void => {
        build.root.updateMatrixWorld(true);

        let combatFloorTopFound = false;
        const violations: string[] = [];

        build.root.traverse((obj) => {
          if (!(obj instanceof Mesh) && !(obj instanceof Points)) return;

          const role = obj.userData[STAGE_ROLE_USERDATA_KEY] as StageRole | undefined;
          if (!role || !VALID_ROLES.has(role)) {
            violations.push(`[${phase}] ${obj.name || obj.type} 缺少合法 stageRole (${String(role)})`);
            return;
          }

          if (role === 'particles' || !(obj instanceof Mesh)) return;

          const isOccluder = hasAncestorKey(obj, OCCLUDER_USERDATA_KEY);
          let hasLowInOrbitBand = false;
          let hasHighInOrbitBand = false;
          let hasMidInOrbitBand = false;

          forEachWorldTriangleSample(obj, (p, inst) => {
            const r = Math.hypot(p.x, p.z);
            const y = p.y;

            if (role === 'floor') {
              if (r <= ARENA_GEOMETRY.decorationMinRadius + EPS) {
                if (y < -0.5 - EPS || y > 0.001 + EPS) {
                  violations.push(
                    `[${phase}] floor ${obj.name}#${inst} 位於 r=${r.toFixed(2)} 超出 y∈[-0.5,0.001] (y=${y.toFixed(4)})`,
                  );
                }
                if (r <= ARENA_GEOMETRY.combatRadius + EPS && Math.abs(y - ARENA_GEOMETRY.floorY) < 1e-4) {
                  combatFloorTopFound = true;
                }
              }
              return;
            }

            if (role === 'boundaryMarker') {
              if (
                y > ARENA_GEOMETRY.boundaryMarkerMaxHeight + EPS ||
                r > ARENA_GEOMETRY.decorationMinRadius + EPS
              ) {
                violations.push(
                  `[${phase}] boundaryMarker ${obj.name}#${inst} 越界 r=${r.toFixed(3)}, y=${y.toFixed(4)}`,
                );
              }
              return;
            }

            if (role === 'backdrop') {
              const dist3d = Math.hypot(p.x, p.y, p.z);
              if (dist3d < 25 - EPS) {
                violations.push(
                  `[${phase}] backdrop ${obj.name}#${inst} 3D 距離過近 d=${dist3d.toFixed(2)} < 25`,
                );
              }
              if (id === 'construction_site' && y >= 0) {
                violations.push(
                  `[${phase}] construction_site backdrop ${obj.name}#${inst} 須位於 y < 0 (y=${y.toFixed(2)})`,
                );
              }
              return;
            }

            // structure / prop / overhead
            // A. 不得有 r < 12.8 且 y < 9 的點
            if (r < ARENA_GEOMETRY.decorationMinRadius - EPS && y < CAMERA_CLEARANCE.overheadClearHeight - EPS) {
              violations.push(
                `[${phase}] ${role} ${obj.name}#${inst} 侵入戰鬥淨空區 r=${r.toFixed(3)} < 12.8, y=${y.toFixed(3)} < 9`,
              );
            }

            // B. 12.8 <= r < 20 的點：非遮擋物須「全部 y <= 1.2」或「全部 y >= 9」
            if (
              !isOccluder &&
              r >= ARENA_GEOMETRY.decorationMinRadius - EPS &&
              r < CAMERA_CLEARANCE.orbitMaxRadius - EPS
            ) {
              if (y <= CAMERA_CLEARANCE.lowPropMaxHeight + EPS) {
                hasLowInOrbitBand = true;
              } else if (y >= CAMERA_CLEARANCE.overheadClearHeight - EPS) {
                hasHighInOrbitBand = true;
              } else {
                hasMidInOrbitBand = true;
                violations.push(
                  `[${phase}] 非遮擋物 ${role} ${obj.name}#${inst} 於 12.8–20m 環帶佔據鏡頭高度 r=${r.toFixed(2)}, y=${y.toFixed(2)}`,
                );
              }
            }
          });

          if (!isOccluder && !hasMidInOrbitBand && hasLowInOrbitBand && hasHighInOrbitBand) {
            violations.push(
              `[${phase}] 非遮擋物 ${role} ${obj.name} 在 12.8–20m 環帶同時跨越低矮區與高空區，須改標 cameraOccluder`,
            );
          }
        });

        expect(combatFloorTopFound).toBe(true);
        expect(violations.slice(0, 10)).toEqual([]);
      };

      // 靜止態全場檢查
      checkSpatial('rest');

      // 持續注入 KO 維持最大擺幅，完整掃描 480 幀（8 秒，涵蓋多輪完整相位含 ~10.8 rad 疊加峰）
      const koEvent = {
        type: 'ko' as const,
        tick: 100,
        round: 1,
        winner: 0 as const,
        loser: 1 as const,
        position: { x: 0, y: 0, z: 0 },
      };

      const dynamicRoleMeshes: Mesh[] = [];
      build.root.traverse((obj) => {
        if (obj instanceof Mesh) {
          const role = obj.userData[STAGE_ROLE_USERDATA_KEY] as StageRole | undefined;
          if (role === 'overhead' || role === 'prop' || role === 'structure') {
            // 追蹤 overhead 全部網格與掛在非 root 群組下的動態 prop／structure
            if (role === 'overhead' || obj.parent !== build.root) {
              dynamicRoleMeshes.push(obj);
            }
          }
        }
      });

      const phaseViolations: string[] = [];
      for (let frame = 1; frame <= 480; frame++) {
        build.onCombatEvent?.(koEvent);
        build.update(1 / 60);

        // 每 4 幀檢驗所有 overhead 與動態節點的頂點＋邊中點（共 120 個相位樣本）
        if (frame % 4 === 0) {
          build.root.updateMatrixWorld(true);
          for (const mesh of dynamicRoleMeshes) {
            const role = mesh.userData[STAGE_ROLE_USERDATA_KEY] as StageRole;
            forEachWorldTriangleSample(mesh, (p, inst) => {
              const r = Math.hypot(p.x, p.z);
              if (r < ARENA_GEOMETRY.decorationMinRadius - EPS && p.y < CAMERA_CLEARANCE.overheadClearHeight - EPS) {
                if (phaseViolations.length < 10) {
                  phaseViolations.push(
                    `[frame=${frame}] ${role} ${mesh.name}#${inst} 最大擺幅相位侵入頭頂淨空 r=${r.toFixed(3)}, y=${p.y.toFixed(4)} < 9`,
                  );
                }
              }
            });
          }
        }

        // 在歷史極值相位（~10.8 rad 附近，第 270 幀）與終點（第 480 幀）做全場完整檢查
        if (frame === 270 || frame === 480) {
          checkSpatial(`max-ko-frame-${frame}`);
        }
      }
      expect(phaseViolations).toEqual([]);

      build.tracker.disposeAll();
    });

    it(`${id}：具備 8 個 45° cameraOccluder 扇區，常態不透明（Early-Z）且使用獨立材質實例`, () => {
      const build = buildStage(id, { quality: 'high', textures: new RecordingTextureSource() });

      const occluderGroups: Group[] = [];
      const nonOccluderMaterials = new Set<Material>();
      const sectorMaterials: Set<Material>[] = [];

      build.root.traverse((obj) => {
        if (obj instanceof Group && obj.userData[OCCLUDER_USERDATA_KEY] === true) {
          occluderGroups.push(obj);
        }
      });
      expect(occluderGroups).toHaveLength(OCCLUDER_SECTOR_COUNT);

      // 收集每個遮擋物扇區的材質集合
      for (const group of occluderGroups) {
        const matSet = new Set<Material>();
        group.traverse((child) => {
          if (child instanceof Mesh) {
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            for (const m of mats) {
              if (m instanceof Material) matSet.add(m);
            }
          }
        });
        expect(matSet.size).toBeGreaterThan(0);
        sectorMaterials.push(matSet);
      }

      // 收集所有非遮擋物材質
      build.root.traverse((obj) => {
        if (obj instanceof Mesh && !hasAncestorKey(obj, OCCLUDER_USERDATA_KEY)) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m instanceof Material) nonOccluderMaterials.add(m);
          }
        }
      });

      // 驗證遮擋物扇區材質常態不透明（transparent = false、depthWrite = true；只有本身半透明的玻璃／門／安全網例外），
      // 淡出時才由整合層切換；且不與非遮擋物共用，也不與其他扇區共用
      for (let i = 0; i < sectorMaterials.length; i++) {
        const setI = sectorMaterials[i]!;
        const opaque = [...setI].filter((mat) => !mat.transparent);
        expect(opaque.length, `${id} sector ${i} 沒有不透明材質`).toBeGreaterThan(0);
        for (const mat of setI) {
          if (mat.transparent) {
            expect(mat.opacity, `${id} sector ${i} 不透明材質被強制 transparent`).toBeLessThan(1);
          } else {
            expect(mat.depthWrite, `${id} sector ${i} 不透明材質未寫深度`).toBe(true);
          }
          expect(nonOccluderMaterials.has(mat)).toBe(false);
          // 不可使用昂貴 transmission
          if (mat instanceof MeshPhysicalMaterial) {
            expect(mat.transmission).toBe(0);
          }
        }
        for (let j = i + 1; j < sectorMaterials.length; j++) {
          const setJ = sectorMaterials[j]!;
          for (const mat of setI) {
            expect(setJ.has(mat)).toBe(false);
          }
        }
      }

      // 驗證單獨淡出扇區 0 的 opacity 不影響其他扇區與非遮擋物
      const nonOccluderOpacities = new Map<Material, number>();
      for (const m of nonOccluderMaterials) nonOccluderOpacities.set(m, m.opacity);
      const otherSectorOpacities = new Map<Material, number>();
      for (let i = 1; i < sectorMaterials.length; i++) {
        for (const m of sectorMaterials[i]!) otherSectorOpacities.set(m, m.opacity);
      }

      for (const m of sectorMaterials[0]!) {
        m.opacity = 0.25;
      }
      for (const m of sectorMaterials[0]!) {
        expect(m.opacity).toBeCloseTo(0.25, 6);
      }
      for (const [m, orig] of otherSectorOpacities) {
        expect(m.opacity).toBe(orig);
      }
      for (const [m, orig] of nonOccluderOpacities) {
        expect(m.opacity).toBe(orig);
      }

      build.tracker.disposeAll();
    });
  }
});
