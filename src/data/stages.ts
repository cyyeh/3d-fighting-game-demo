/**
 * 12 張寫實主題場地的視覺與氛圍規格（繁體中文）。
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

const subwayStation: StageVisualSpec = {
  id: 'subway_station',
  name: '深夜捷運月台',
  homeFighter: 'police',
  description:
    '末班車將至的地下捷運大廳與月台。冷白頂燈照亮磁磚立柱與不鏽鋼自動閘門，月台邊緣安全感應燈閃爍微光，遠方隧道傳來進站列車的耀眼遠光。',
  structures: [
    '外環磁磚包覆支撐方柱與不鏽鋼候車護欄（柱體需標記 cameraOccluder）',
    '半高式月台玻璃安全門與自動感應驗票閘門（低矮結構 ≤ 1.2m，高框柱標記 cameraOccluder）',
    '高掛式雙面列車進站資訊看板與空調風管（底面高度 ≥ 9m）',
    '遠方深邃地下隧道口與進站列車車頭（位於鏡頭環帶外）',
    '月台候車長椅、路線圖燈箱與緊急對講立柱',
  ],
  materials: [
    '淺灰拋光花崗岩地磚（roughness 0.25，映出頂燈倒影）',
    '白色微光壁面磁磚與深灰勾縫（roughness 0.2）',
    '拉絲不鏽鋼閘門與月台門框（metalness 1、roughness 0.3）',
    '黃色盲人導盲磚與黑黃月台警示條（roughness 0.7）',
    '深色強化安全玻璃（低透明度反射，無昂貴 transmission）',
  ],
  floor: '淺灰拋光車站花崗岩地坪，搭配月台邊緣導盲磚與微弱反光',
  boundaryMarker: '黃色立體導盲條與反光月台警戒線圍出 12m 戰鬥圓',
  lighting: {
    key: { type: 'spot', colorTemperatureK: 4000, description: '天花板正上方冷白月台頂燈聚光，均勻覆蓋戰鬥區並投射清晰陰影' },
    accents: [
      { description: '隧道深處進站列車暖白遠光聚光（隨列車距離明暗微調）', count: 1 },
      { description: '自動驗票閘門與月台感應燈青綠點光', count: 1 },
    ],
    ambient: '深夜空曠地下車站 envMap，強化拋光地坪與不鏽鋼冷調反射',
  },
  fog: { color: '#1C2630', density: 0.015 },
  background: '封閉地下車站長廊，兩端延伸至昏暗弧形隧道與遠方信號燈',
  dynamicDetails: ['月台地坪進站提示 LED 閃爍', '遠方列車遠光燈束緩慢掃過隧道壁', '電子看板列車倒數時間跳動', '空曠月台微弱氣流揚起細塵'],
  ambientAudio: ['遠處地鐵列車軌道低沉轟鳴', '月台進站提示音與冷氣通風底噪', '空曠大廳腳步回音'],
  palette: ['#D6DEE6', '#253342', '#F2C94C', '#38C6B6', '#161E27'],
  exposure: 1.0,
};

const autoGarage: StageVisualSpec = {
  id: 'auto_garage',
  name: '改裝汽修廠',
  homeFighter: 'mechanic',
  description:
    '深夜燈火通明的獨立改裝汽修廠。雙柱油壓舉升機架起半拆解的改裝車架，四周堆滿輪胎、氣動捲管與工具牆，滿地油漬水泥反射出冰冷工作燈與橘紅警示光。',
  structures: [
    '外環雙柱油壓舉升機立柱與懸掛車體（柱體需標記 cameraOccluder）',
    '工具牆洞洞板、滾輪工具車與疊放輪胎堆（低矮工具車 ≤ 1.2m，高架標記 cameraOccluder）',
    '高處鋼構廠房屋架、懸吊氣動捲管盤與捲門軌道（底面高度 ≥ 9m）',
    '空壓機、廢油收集桶與引擎吊架',
    '外環敞開式鐵捲門與深夜廠外街燈遠景',
  ],
  materials: [
    '油漬耐磨混凝土地坪（roughness 0.75，油污處 roughness 0.12 鏡面反光）',
    '紅漆鋼製舉升機與工具櫃（metalness 0.75、roughness 0.35）',
    '啞黑橡膠輪胎胎紋（roughness 0.9）',
    '拉絲鍍鉻鈑手工具與引擎鋁件（metalness 1、roughness 0.25）',
    '鍍鋅浪板廠牆與防鏽底漆鋼架',
  ],
  floor: '灰暗水泥修車地坪，帶有輪胎煞車胎痕與局部彩色反光機油漬',
  boundaryMarker: '黃黑工安油漆線與地面舉升作業區框線圍出 12m 戰鬥圓',
  lighting: {
    key: { type: 'spot', colorTemperatureK: 5000, description: '舉升機上方高亮度中性白工作燈聚光，提供銳利金屬高光與角色陰影' },
    accents: [
      { description: '工具牆冷白 LED 條燈補光', count: 1 },
      { description: '廠門上方琥珀色旋轉警示燈', count: 1 },
    ],
    ambient: '半工業廠房 envMap，突出鍍鉻工具、油漆車殼與地面油漬反光',
  },
  fog: { color: '#24292E', density: 0.011 },
  background: '挑高鐵皮鋼構修車廠內部，半開捲門外透出微弱深夜街燈',
  dynamicDetails: ['廠門警示燈規律旋轉掃光', '氣動管接頭間歇噴出細微白霧', '懸掛燈鍊與車體排氣管隨重擊輕晃', '空壓機壓力錶震動'],
  ambientAudio: ['氣動扳手清脆噠噠聲', '空壓機間歇儲氣嗡鳴', '工具碰撞與遠處金屬回響'],
  palette: ['#3A4046', '#D93829', '#F2B705', '#A9B4BE', '#1B1F23'],
  exposure: 1.02,
};

const substation: StageVisualSpec = {
  id: 'substation',
  name: '變電所機房',
  homeFighter: 'electrician',
  description:
    '全天候高壓運轉的都會變電所主機房。巨型散熱鰭片變壓器與陶瓷礙子母線架環列四周，配電盤指示燈交錯閃爍，空氣中充斥低頻電流嗡鳴與偶發藍白電弧。',
  structures: [
    '外環大型油浸式高壓變壓器與金屬防護網籠（高機組需標記 cameraOccluder）',
    '配電控制盤、數位儀表櫃與絕緣操作工具架（高櫃體標記 cameraOccluder）',
    '高空母線橋架、陶瓷絕緣礙子排與檢修天車軌（底面高度 ≥ 9m）',
    '地面電纜溝蓋板、高壓警告立牌與接地銅排（低矮結構 ≤ 1.2m）',
    '四周預鑄水泥防爆牆與工業排風百葉',
  ],
  materials: [
    '深灰防靜電環氧地坪與菱形鋼板溝蓋（roughness 0.45，金屬蓋板 metalness 0.85）',
    '工業灰綠烤漆變壓器散熱片（metalness 0.65、roughness 0.45）',
    '褐色上釉高壓陶瓷礙子（roughness 0.15，高光反射）',
    '裸露紅銅匯流排（metalness 1、roughness 0.3）',
    '發光儀表指示面板與高壓黃黑警示標誌（emissive）',
  ],
  floor: '深灰防靜電絕緣地坪，穿插鍍鋅菱形鋼板電纜溝蓋',
  boundaryMarker: '黃黑高壓危險斜紋警戒線與接地銅點圍出 12m 戰鬥圓',
  lighting: {
    key: { type: 'spot', colorTemperatureK: 6000, description: '機房正上方高色溫冷白工業頂燈聚光，投射冷冽硬朗陰影' },
    accents: [
      { description: '高壓母線藍白電弧閃光點光（間歇脈動）', count: 1 },
      { description: '配電控制盤紅綠狀態指示補光', count: 1 },
    ],
    ambient: '冷藍工業機房 envMap，強調銅排、陶瓷礙子與金屬護網反光',
  },
  fog: { color: '#142030', density: 0.014 },
  background: '高挑封閉混凝土機房，遠端整排變壓器與高壓匯流排隱入冷藍霧氣',
  dynamicDetails: ['母線礙子間偶發藍白電弧火花粒子', '配電盤電壓指示燈與波形交替閃爍', '散熱風扇葉片穩定旋轉', '重擊時金屬防護網輕微震顫'],
  ambientAudio: ['60 Hz 變壓器持續低頻電流嗡鳴', '偶發高壓電弧劈啪放電聲', '機房抽風散熱風扇運轉聲'],
  palette: ['#1C2B3A', '#4A6375', '#2EC4F1', '#F5C400', '#B87333'],
  exposure: 0.98,
};

const nightMarket: StageVisualSpec = {
  id: 'night_market',
  name: '熱鬧夜市巷口',
  homeFighter: 'courier',
  description:
    '雨後初晴的台灣夜市熱鬧巷口。鐵皮攤架與發光直招霓虹緊鄰兩側，成排紅白燈籠高懸半空，微濕反光柏油路面映出斑斕霓虹與蒸騰小吃熱氣。',
  structures: [
    '外環兩側小吃鐵皮攤車、塑膠矮凳與折疊棚架（棚柱與高招牌需標記 cameraOccluder）',
    '外環立式發光霓虹直招與電線桿（需標記 cameraOccluder）',
    '橫跨巷口上空的紅白燈籠串與彩燈電纜（底面高度 ≥ 9m）',
    '停靠巷邊的機車輪廓與外送保溫箱架（置於鏡頭環帶外或低矮 ≤ 1.2m）',
    '遠景騎樓街屋與夜市人潮熱鬧燈火背景',
  ],
  materials: [
    '雨後濕潤深灰柏油路面（roughness 0.15–0.55，局部積水映出霓虹倒影）',
    '彩色帆布遮雨棚與紅白塑膠燈籠（roughness 0.6，燈籠內暖光 emissive）',
    '不鏽鋼小吃煎台與鐵皮波浪板（metalness 0.9、roughness 0.35）',
    '發光壓克力燈箱與霓虹燈管（粉紅／青藍／暖橘 emissive）',
    '紅白交通錐與風化人行道紅磚',
  ],
  floor: '微濕深色城市柏油巷道，局部淺水窪清晰倒映霓虹與燈籠色彩',
  boundaryMarker: '斑駁黃色禁停標線與雙排小燈串界線圍出 12m 戰鬥圓',
  lighting: {
    key: { type: 'spot', colorTemperatureK: 3200, description: '巷口高懸攤位暖橘吊燈聚光，營造濃厚夜間市集暖色主調與陰影' },
    accents: [
      { description: '兩側粉紅與青藍霓虹招牌補光（營造冷暖撞色倒影）', count: 2 },
    ],
    ambient: '都會夜空與暖紅燈籠混合 envMap，強化濕潤柏油路面彩色高光',
  },
  fog: { color: '#281B2C', density: 0.013 },
  background: '深夜城市街道與延伸夜市燈海，遠方騎樓與彩招層層疊映',
  dynamicDetails: ['高空紅白燈籠隨晚風輕微搖擺', '攤車煎台裊裊升起的食物蒸氣', '霓虹招牌微幅明暗閃動', '積水柏油面隨重擊震出細紋'],
  ambientAudio: ['夜市攤商鍋鏟翻炒與人聲鼎沸底噪', '遠處機車怠速與街道夜風', '電燈招牌微弱電流聲'],
  palette: ['#23202A', '#FF4F8B', '#FFB347', '#38E8FF', '#D93829'],
  exposure: 1.04,
};

const boxingGym: StageVisualSpec = {
  id: 'boxing_gym',
  name: '職業拳擊擂台館',
  homeFighter: 'boxer',
  description:
    '決戰前夕的職業拳擊競技館中央。頂棚強光矩陣垂直灑落帆布戰場，外環紅藍角柱、圍繩與吊掛重沙包圍成熱血焦點，四周暗部看台屏息以待。',
  structures: [
    '外環紅藍白角柱與多層彈性擂台圍繩框架（角柱需標記 cameraOccluder）',
    '圍繩外圍裁判席、敲鐘台與長條選手休息凳（低矮物件 ≤ 1.2m）',
    '正上方大型照明桁架、四面電子計時鐘與吊掛麥克風（底面高度 ≥ 9m）',
    '場館外環訓練區吊掛皮革重沙包與速度球架（高架標記 cameraOccluder）',
    '四周暗調觀眾看台與職業賽旗幟布條',
  ],
  materials: [
    '高張力米白印字擂台帆布（roughness 0.85，帶細密編織紋理與汗漬磨痕）',
    '紅藍亮面乙烯基角柱護墊（roughness 0.35）',
    '黑色桁架鋼管與不鏽鋼圍繩扣環（metalness 0.9、roughness 0.35）',
    '磨舊棕色真皮沙包（roughness 0.6）',
    'LED 回合計時鐘與發光賽場橫幅（emissive）',
  ],
  floor: '繃緊的淺象牙白職業擂台帆布地墊，中央印有低對比幾何賽徽',
  boundaryMarker: '鮮明紅藍雙色內緣邊線與角區標記圍出 12m 戰鬥圓',
  lighting: {
    key: { type: 'spot', colorTemperatureK: 5600, description: '頂棚燈架垂直灑下的高強度冷白聚光，強烈聚焦戰鬥區並壓暗看台' },
    accents: [
      { description: '紅角區暖紅聚光補光', count: 1 },
      { description: '藍角區冷藍聚光補光', count: 1 },
    ],
    ambient: '暗部觀眾席搭配頂棚高反差 envMap，營造電視轉播級擂台戲劇光影',
  },
  fog: { color: '#141720', density: 0.016 },
  background: '昏暗室內大體育館，外圍看台與懸掛冠軍旗幟隱沒於深藍陰影',
  dynamicDetails: ['頂棚聚光束中緩慢漂浮的細微塵粒', '外環吊掛重沙包隨重擊輕微擺盪', '高處電子計時鐘秒數與燈帶閃爍', 'KO 時紅藍角燈急促閃耀'],
  ambientAudio: ['體育館悶響低沉的觀眾嗡鳴', '遠處沙包悶擊與跳繩節奏', '金屬擂台鐘清脆餘韻'],
  palette: ['#ECE8DF', '#C41E3A', '#1E4FA3', '#151922', '#D4AF37'],
  exposure: 1.06,
};

const coffeeRoastery: StageVisualSpec = {
  id: 'coffee_roastery',
  name: '工業風咖啡烘焙館',
  homeFighter: 'barista',
  description:
    '挑高老磚倉改造的精品咖啡烘焙旗艦館。午後陽光自鋸齒天窗斜灑紅磚牆與原木地坪，外環大型銅鐵烘豆機與不鏽鋼義式吧台飄出醇厚烘豆蒸氣。',
  structures: [
    '外環紅磚承重牆柱與黑鐵玻璃隔框（柱體需標記 cameraOccluder）',
    '大型復古紅銅滾筒烘豆機與生豆麻布袋堆（高排煙管標記 cameraOccluder）',
    '不鏽鋼精品義式沖煮吧台與展示玻璃櫃（低矮吧台 ≤ 1.2m）',
    '挑高鋸齒天窗鋼梁、工業風銅罩吊燈與烘豆排煙管（底面高度 ≥ 9m）',
    '木質烘焙展示架與黑板手寫產區豆單',
  ],
  materials: [
    '溫潤人字拼胡桃原木地板（roughness 0.45，局部打蠟暖色反光）',
    '復古紅磚牆與石灰勾縫（roughness 0.88）',
    '拋光紅銅與鍛黑鑄鐵烘豆機（metalness 0.95、roughness 0.3）',
    '拉絲不鏽鋼義式咖啡機與吧台面（metalness 1、roughness 0.25）',
    '粗織咖啡豆麻布袋（roughness 0.95）',
  ],
  floor: '溫潤人字拼原木地坪搭配磨石子吧台邊帶，散落細微咖啡豆印記',
  boundaryMarker: '嵌入式黃銅地板飾條圓環圍出 12m 戰鬥圓',
  lighting: {
    key: { type: 'directional', colorTemperatureK: 4500, description: '自挑高天窗斜射而入的溫暖午後陽光，投射修長柔和的建築光影' },
    accents: [
      { description: '烘豆機觀火窗暖橘點光（隨火勢微幅呼吸）', count: 1 },
      { description: '不鏽鋼吧台暖黃吊燈補光', count: 1 },
    ],
    ambient: '溫暖明亮工業Loft envMap，展現原木、紅磚與拋光紅銅的豐富層次',
  },
  fog: { color: '#3B2B22', density: 0.008 },
  background: '寬敞紅磚鋼構烘焙館內部，高處鋸齒天窗透出柔和日光與木架層次',
  dynamicDetails: ['義式吧台與冷卻盤緩緩升騰的白霧蒸氣', '陽光光束中飄動的細微烘焙粉塵', '烘豆冷卻盤攪拌臂規律緩慢轉動', '銅罩吊燈隨震動輕晃'],
  ambientAudio: ['咖啡豆烘焙翻滾的沙沙清脆聲', '義式咖啡機高壓蒸氣嘶鳴與溫杯聲', '烘焙館舒緩室內空間底噪'],
  palette: ['#7C4A32', '#D8B894', '#B87333', '#2B2523', '#F2E4D2'],
  exposure: 1.05,
};

const lumberMill: StageVisualSpec = {
  id: 'lumber_mill',
  name: '原木鋸木廠',
  homeFighter: 'lumberjack',
  description:
    '座落針葉林畔的半開放式大型原木鋸木廠。紅木桁架棚頂透入斜射林間日光，外環整齊堆疊的巨型原木垛與大型圓鋸台間，金黃木屑在光束中飛舞。',
  structures: [
    '外環粗壯紅木立柱與木構棚架支撐（柱體需標記 cameraOccluder）',
    '堆疊如山的針葉原木垛與原木輸送滾輪台（高木垛標記 cameraOccluder）',
    '高處巨型木桁架屋頂、集塵風管與原木吊運滑軌（底面高度 ≥ 9m）',
    '外環大型圓鋸工作台、鋸屑收集斗與伐木工具架（低矮機台 ≤ 1.2m）',
    '棚外遠景針葉林山坡與晴朗山林天際線',
  ],
  materials: [
    '粗獷壓實原木鋪板與散落木屑地坪（roughness 0.88）',
    '剝皮紅杉原木樹皮與淡黃切面年輪（roughness 0.82）',
    '風化深棕重型木梁與黑鐵連接件（metalness 0.8、roughness 0.65）',
    '亮銀齒輪鋼製大圓鋸片（metalness 1、roughness 0.28）',
    '鏽跡斑駁工業集塵鐵管（metalness 0.7、roughness 0.7）',
  ],
  floor: '厚實耐磨木板與粗泥壓實廠區地坪，邊緣覆蓋厚層金黃刨花與木屑',
  boundaryMarker: '暗紅粉筆放樣圓線與鑲嵌鐵道滑軌標示圍出 12m 戰鬥圓',
  lighting: {
    key: { type: 'directional', colorTemperatureK: 5200, description: '自廠棚側向斜射而入的清朗自然日光，穿透木隙投射鮮明光影條紋' },
    accents: [
      { description: '大型圓鋸工作台暖白工業照明補光', count: 1 },
    ],
    ambient: '林間晴日暖木色 envMap，呈現乾燥木材粗糙質感與鋼鋸刃反光對比',
  },
  fog: { color: '#4B3E31', density: 0.009 },
  background: '半開放式挑高木棚，開口外展現青翠針葉林與遠山微霧天色',
  dynamicDetails: ['日光光束中飄浮的金黃木屑粒子', '外環大圓鋸片高速空轉反光', '吊運滑軌鐵鍊隨山風微微晃動', '重擊時地面木屑飛濺揚起'],
  ambientAudio: ['圓鋸台空轉高頻金屬嗡鳴', '山林松濤風聲與木構吱嘎聲', '原木滾動與集塵風機低噪'],
  palette: ['#8C5A35', '#D6B07A', '#3B4D36', '#4A3B32', '#C9D6DF'],
  exposure: 1.03,
};

const chemistryLab: StageVisualSpec = {
  id: 'chemistry_lab',
  name: '現代化學實驗室',
  homeFighter: 'scientist',
  description:
    '尖端低溫材料研究中心的無塵化學實驗室。高透玻璃通風櫥與不鏽鋼實驗長桌環列四周，發光試管反應架映出冷峻青光，地面低溫液氮白霧緩緩流淌。',
  structures: [
    '外環高透明玻璃通風櫥與鋁合金潔淨室立柱（高櫥體與柱需標記 cameraOccluder）',
    '耐酸鹼不鏽鋼實驗長桌、離心機與低溫液氮儲罐（低矮桌面 ≤ 1.2m）',
    '天花板 HEPA 無塵濾網燈盤、實驗氣體管線架與緊急淋浴管（底面高度 ≥ 9m）',
    '發光樣本反應架、數位光譜螢幕與生物安全隔離窗',
    '潔淨室氣密滑門與遠端分子結構展示牆',
  ],
  materials: [
    '潔白無縫耐化環氧樹脂地坪（roughness 0.18，清晰冷白鏡面反光）',
    '高透實驗玻璃通風櫥窗（以 envMap 折射高光呈現，不使用昂貴 transmission）',
    '醫療級拉絲不鏽鋼實驗台面（metalness 1、roughness 0.22）',
    '青綠與冰藍發光試劑反應柱（emissive）',
    '消光白潔淨室庫板與亮黃安全管線標示（roughness 0.45）',
  ],
  floor: '潔白無縫耐酸鹼環氧地坪，邊緣覆蓋貼地流動的微弱低溫白霧',
  boundaryMarker: '冰藍色實驗室安全隔離貼線與象限刻度圍出 12m 戰鬥圓',
  lighting: {
    key: { type: 'spot', colorTemperatureK: 6500, description: '無塵室正上方高色溫冷白頂燈聚光，打造極致潔淨銳利的科研光影' },
    accents: [
      { description: '樣本反應架青綠發光點光', count: 1 },
      { description: '玻璃通風櫥內部冷藍補光', count: 1 },
    ],
    ambient: '高亮度冷調無塵室 envMap，強化玻璃櫥窗與不鏽鋼台面的銳利反射',
  },
  fog: { color: '#CFE6EE', density: 0.006 },
  background: '封閉式現代科研無塵實驗室，玻璃隔牆外可見深藍儀器監控走廊',
  dynamicDetails: ['液氮儲罐洩壓口緩緩流出的低空白色冷霧', '反應架試劑氣泡與青藍螢光微幅脈動', '光譜螢幕數據曲線即時刷新', '氣密門狀態燈條循環掃描'],
  ambientAudio: ['通風櫥抽氣層流平穩白噪音', '低溫儲罐偶爾嘶鳴洩壓聲', '精密分析儀器清脆提示音'],
  palette: ['#EBF4F8', '#143A52', '#00D2FF', '#2EE6A6', '#9CB2C0'],
  exposure: 1.08,
};

/** 依 StageId 索引的場地規格。 */
export const STAGES: Readonly<Record<StageId, StageVisualSpec>> = {
  kitchen,
  warehouse,
  operating_room: operatingRoom,
  construction_site: constructionSite,
  subway_station: subwayStation,
  auto_garage: autoGarage,
  substation,
  night_market: nightMarket,
  boxing_gym: boxingGym,
  coffee_roastery: coffeeRoastery,
  lumber_mill: lumberMill,
  chemistry_lab: chemistryLab,
};

/** 選場畫面顯示順序。 */
export const STAGE_ORDER: readonly StageId[] = STAGE_IDS;

export function getStageSpec(id: StageId): StageVisualSpec {
  return STAGES[id];
}
