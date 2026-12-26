/**
 * 4 張寫實主題場地的視覺與氛圍規格（繁體中文）。
 *
 * 所有場地共用 ARENA_GEOMETRY（r ≤ 12m 平坦戰鬥區、12.8m 外才放裝飾）與 CAMERA_CLEARANCE，
 * 差異只在建築外環、PBR 材質、光影與環境動態。實作由場地工作緒在 `src/stages/` 完成。
 */

import type { StageId } from '../types/combat';
import { STAGE_IDS } from '../types/combat';
import type { StageVisualSpec } from '../types/stage';

const kitchen: StageVisualSpec = {
  id: 'kitchen',
  name: '商用開放式廚房',
  homeFighter: 'chef',
  description:
    '營業中的大型中式餐廳開放式廚房。不鏽鋼灶台島環繞戰鬥區，猛火爐頭竄出橘紅火舌，金屬表面映出跳動火光與蒸氣，熱鬧而高溫。',
  structures: [
    '外環一圈不鏽鋼灶台島（高 0.9m，屬低矮物件）與猛火爐頭',
    '灶台後方的不鏽鋼排油煙罩與立柱（需標記 cameraOccluder）',
    '白色地鐵磚牆與出餐口、點單螢幕',
    '吊掛銅鍋與鍋具架（底面高度 ≥ 9m 或置於鏡頭環帶外）',
    '蒸籠層架、冷藏櫃與備料台',
  ],
  materials: [
    '拉絲不鏽鋼（metalness 1、roughness 0.25–0.35，各向異性感）',
    '白色亮面地鐵磚（roughness 0.15）與灰色填縫',
    '燻黑鑄鐵爐架',
    '銅鍋（metalness 1、roughness 0.3，帶氧化斑）',
    '木質砧板與竹製蒸籠',
  ],
  floor: '深灰色防滑工業地磚（roughness 0.7），局部油漬與水漬帶低粗糙度反光',
  boundaryMarker: '黃黑相間防滑安全線貼花圍出 12m 戰鬥圓',
  lighting: {
    key: { type: 'spot', colorTemperatureK: 3500, description: '天花板正上方暖白聚光，覆蓋整個戰鬥圓並投射角色陰影' },
    accents: [
      { description: '爐頭火焰橘紅點光（隨火焰閃爍強度）', count: 2 },
      { description: '出餐口暖色補光', count: 1 },
    ],
    ambient: '明亮室內 envMap，強化不鏽鋼與銅鍋的金屬反射',
  },
  fog: { color: '#3A2A20', density: 0.012 },
  background: '室內封閉空間：遠處牆面與天花板管線，略帶暖色油煙霧化',
  dynamicDetails: ['爐頭明火火焰粒子與火光閃爍', '蒸籠與湯鍋冒出的蒸氣', '吊掛鍋具隨重擊輕微晃動', '抽油煙機格柵中微弱飄動的油煙'],
  ambientAudio: ['抽油煙機低頻嗡鳴', '熱油滋滋聲與猛火呼嘯', '遠處點單鈴與鍋鏟碰撞'],
  palette: ['#C0C4C8', '#F2EFE8', '#FF7A1A', '#2B2B2B', '#B87333'],
  exposure: 1.05,
};

const warehouse: StageVisualSpec = {
  id: 'warehouse',
  name: '火場倉庫／消防演練場',
  homeFighter: 'firefighter',
  description:
    '半毀的磚造倉庫改建的消防演練場。鋼桁架屋頂下濃煙翻騰，演練燃燒槽仍在悶燒，旋轉警示燈將煙霧染成紅琥珀色，空氣中飄著餘燼。',
  structures: [
    '外環紅磚牆與鋼柱（需標記 cameraOccluder）',
    '高處鋼桁架屋頂（底面 ≥ 9m）與破損採光天窗',
    '半開捲門、燒焦木棧板與傾倒貨架',
    '消防栓、水帶捲盤與演練用燃燒槽（低矮物件）',
    '牆面旋轉警示燈與緊急出口燈',
  ],
  materials: [
    '風化紅磚與灰泥（roughness 0.9）',
    '鏽蝕鋼桁架（metalness 0.7、roughness 0.75）',
    '燒焦木材（roughness 1，局部 emissive 餘燼）',
    '紅色烤漆消防栓',
    '濕混凝土（積水處 roughness 0.05 鏡面反射）',
  ],
  floor: '灰黑色混凝土地坪，覆蓋灰燼、焦痕與淺積水',
  boundaryMarker: '褪色黃色演練區標線與地面編號',
  lighting: {
    key: { type: 'directional', colorTemperatureK: 5000, description: '自破損天窗斜射的冷色月光，透過煙霧形成光束感並投射陰影' },
    accents: [
      { description: '燃燒槽火光橘紅點光（閃爍）', count: 1 },
      { description: '旋轉警示燈紅／琥珀聚光（旋轉掃射）', count: 2 },
    ],
    ambient: '低照度冷灰 envMap，對比強烈的火光與暗部',
  },
  fog: { color: '#4A3B36', density: 0.035 },
  background: '室內高挑空間，屋頂破口外可見暗紅夜空與遠處煙柱',
  dynamicDetails: ['飄散的餘燼與火星粒子', '低空翻騰的濃煙層（貼圖／粒子近似體積霧）', '旋轉警示燈光束掃過煙霧', '積水面隨重擊泛起漣漪'],
  ambientAudio: ['木材燃燒劈啪聲', '警報器與遠處水泵運轉', '鋼架受熱的金屬吱嘎聲'],
  palette: ['#8B3A2B', '#2B2B2E', '#FF4500', '#FFB000', '#6B6B6B'],
  exposure: 0.95,
};

const operatingRoom: StageVisualSpec = {
  id: 'operating_room',
  name: '現代急診／手術室',
  homeFighter: 'surgeon',
  description:
    '醫學中心的複合式急診手術中心。中央上方懸掛大型無影燈，外環以玻璃隔間圍出觀察走廊與醫療設備區，潔淨冷調的光線下只有監視器心電圖規律跳動。',
  structures: [
    '外環玻璃隔間與不鏽鋼框架（需標記 cameraOccluder，玻璃可淡出）',
    '中央正上方多頭無影燈組（燈頭底面 ≥ 9m）',
    '外環麻醉機、生命監視器、器械推車與病床（低矮物件或位於鏡頭環帶外）',
    '牆面抗菌 HPL 板、自動感應門與刷手槽',
    '天花板層流送風口與醫療吊塔',
  ],
  materials: [
    '淺色環氧樹脂地坪（roughness 0.2，柔和反射）',
    '清玻璃（透明度高、以 envMap 反射呈現，不使用昂貴 transmission）',
    '醫療級不鏽鋼（metalness 1、roughness 0.2）',
    '白色抗菌 HPL 牆板（roughness 0.5）',
    '監視器螢幕（emissive 綠色心電圖）',
  ],
  floor: '淺灰白環氧樹脂地坪，帶微弱反射與無影燈光暈',
  boundaryMarker: '淺藍色無菌區界線貼花圍出 12m 戰鬥圓',
  lighting: {
    key: { type: 'spot', colorTemperatureK: 5800, description: '中央無影燈冷白高照度聚光，柔和陰影覆蓋整個戰鬥圓' },
    accents: [
      { description: '觀察走廊冷白補光', count: 1 },
      { description: '監視器與急救燈青綠點光（低強度）', count: 1 },
    ],
    ambient: '明亮冷調 envMap，玻璃與不鏽鋼呈現乾淨高光',
  },
  fog: { color: '#DDE8EA', density: 0.004 },
  background: '封閉明亮室內，玻璃外為較暗的走廊與遠處護理站',
  dynamicDetails: ['監視器心電圖波形與數值跳動', '走廊燈管偶爾閃爍', '自動門開合與層流送風輕拂的布簾', '重擊時器械推車上的器械震動'],
  ambientAudio: ['生命監視器規律嗶聲', '空調層流低噪', '遠處廣播與推床輪聲'],
  palette: ['#E8F1F2', '#5FB3B3', '#9ADBE8', '#B8C2C6', '#2FD27A'],
  exposure: 1.1,
};

const constructionSite: StageVisualSpec = {
  id: 'construction_site',
  name: '高空鋼構工地',
  homeFighter: 'worker',
  description:
    '夜間施工中的摩天大樓頂層鋼構樓板。四周工字鋼梁與鷹架林立，探照燈劃破夜空，焊接火花不時迸散，腳下是整座城市的燈海。',
  structures: [
    '外環工字鋼柱與鋼梁框架（柱需標記 cameraOccluder）',
    '鷹架、安全網與護欄（低矮護欄 ≤ 1.2m）',
    '高處塔式起重機吊臂與擺盪吊鉤（底面 ≥ 9m）',
    '堆放的鋼材、水泥袋與焊接機（低矮物件）',
    '遠景城市天際線（低模建築或 billboard 貼圖）',
  ],
  materials: [
    '紅色防鏽漆工字鋼（metalness 0.6、roughness 0.6，局部鏽蝕）',
    '鋼承板與粗面混凝土（roughness 0.85）',
    '鍍鋅鷹架鋼管（metalness 1、roughness 0.45）',
    '綠色尼龍安全網（alpha 貼圖）',
    '黃黑警示帶與夜光反光標示',
  ],
  floor: '鋼承板上澆置的混凝土樓板，帶粉筆放樣線與鋼筋痕',
  boundaryMarker: '黃黑斜紋警示帶與地面反光釘圍出 12m 戰鬥圓',
  lighting: {
    key: { type: 'directional', colorTemperatureK: 7500, description: '冷藍月光主光，投射長而銳利的鋼梁與角色陰影' },
    accents: [
      { description: '工地探照燈暖白聚光（4000K，高強度）', count: 2 },
      { description: '焊接火花藍白閃光（間歇）', count: 1 },
    ],
    ambient: '夜空 envMap，城市燈海提供暖色低處反射',
  },
  fog: { color: '#1A2233', density: 0.008 },
  background: '深藍夜空、稀疏星光與遠方城市燈海散景',
  dynamicDetails: ['焊接火花粒子與閃光', '塔吊吊鉤與安全網隨高空風擺動', '探照燈光束緩慢掃動', '遠方城市車流燈光流動'],
  ambientAudio: ['高空強風呼嘯', '遠處城市車流', '焊接機滋滋聲與鋼構碰撞'],
  palette: ['#1A2233', '#FFB347', '#E0E6EE', '#B03A2E', '#F2C200'],
  exposure: 1.0,
};

/** 依 StageId 索引的場地規格。 */
export const STAGES: Readonly<Record<StageId, StageVisualSpec>> = {
  kitchen,
  warehouse,
  operating_room: operatingRoom,
  construction_site: constructionSite,
};

/** 選場畫面顯示順序。 */
export const STAGE_ORDER: readonly StageId[] = STAGE_IDS;

export function getStageSpec(id: StageId): StageVisualSpec {
  return STAGES[id];
}
