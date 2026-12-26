import {
  BackSide,
  BoxGeometry,
  Color,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Scene,
} from 'three';

export interface EnvLightPanel {
  position: readonly [number, number, number];
  rotation: readonly [number, number, number];
  size: readonly [number, number];
  color: Color | string | number;
  /** HDR 亮度倍率（> 1 可在 PMREM 中產生寫實金屬高光）。 */
  intensity: number;
}

export interface EnvSceneRecipe {
  roomColor: Color | string | number;
  roomIntensity: number;
  floorColor: Color | string | number;
  floorIntensity: number;
  ceilingColor: Color | string | number;
  ceilingIntensity: number;
  panels: readonly EnvLightPanel[];
}

function hdrColor(c: Color | string | number, intensity: number): Color {
  const col = c instanceof Color ? c.clone() : new Color(c);
  return col.multiplyScalar(intensity);
}

/**
 * 建立供 PMREMGenerator.fromScene(envScene, 0.04) 烘焙環境貼圖的程序化發光面板房間。
 * 烘焙完畢後由 createStageScene 立即釋放其幾何與材質。
 */
export function createEnvScene(recipe: EnvSceneRecipe): Scene {
  const scene = new Scene();
  scene.background = hdrColor(recipe.roomColor, recipe.roomIntensity);

  // 包圍盒四壁
  const roomGeo = new BoxGeometry(20, 14, 20);
  const roomMat = new MeshBasicMaterial({
    color: hdrColor(recipe.roomColor, recipe.roomIntensity),
    side: BackSide,
    toneMapped: false,
  });
  scene.add(new Mesh(roomGeo, roomMat));

  // 地面反彈色
  const floorGeo = new PlaneGeometry(19.8, 19.8);
  const floorMat = new MeshBasicMaterial({
    color: hdrColor(recipe.floorColor, recipe.floorIntensity),
    side: DoubleSide,
    toneMapped: false,
  });
  const floor = new Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -6.9;
  scene.add(floor);

  // 天花板基色
  const ceilGeo = new PlaneGeometry(19.8, 19.8);
  const ceilMat = new MeshBasicMaterial({
    color: hdrColor(recipe.ceilingColor, recipe.ceilingIntensity),
    side: DoubleSide,
    toneMapped: false,
  });
  const ceil = new Mesh(ceilGeo, ceilMat);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = 6.9;
  scene.add(ceil);

  // 主反射發光面板
  for (const p of recipe.panels) {
    const geo = new PlaneGeometry(p.size[0], p.size[1]);
    const mat = new MeshBasicMaterial({
      color: hdrColor(p.color, p.intensity),
      side: DoubleSide,
      toneMapped: false,
    });
    const mesh = new Mesh(geo, mat);
    mesh.position.set(p.position[0], p.position[1], p.position[2]);
    mesh.rotation.set(p.rotation[0], p.rotation[1], p.rotation[2]);
    scene.add(mesh);
  }

  return scene;
}
