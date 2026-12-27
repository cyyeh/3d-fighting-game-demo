/**
 * 加入主畫面純 CSS＋SVG 步驟動畫視圖元件（iOS / Android 個別 3 步驟）。
 *
 * 嚴格規範：
 * - 所有 SVG 節點皆透過 document.createElementNS('http://www.w3.org/2000/svg', ...) 建構，絕不使用 innerHTML。
 * - 「一鍵安裝」按鈕於點擊事件內同步送出 { type: 'request_install' }，符合瀏覽器 user gesture 限制。
 * - 支援手動切換 iOS / Android 平台、手動點選步驟、上／下一步與暫停／播放動畫。
 * - 尊重 @media (prefers-reduced-motion: reduce)，預設停用自動輪播。
 */

import type { InstallPlatform, InstallUiState, UiIntent } from '../game/contracts';
import { button, clearElement, el, setTextIfChanged } from './dom';
import {
  createInstallGuideState,
  getInstallGuidePlatformContent,
  INSTALL_GUIDE_AUTO_ADVANCE_MS,
  selectInstallGuidePlatform,
  setInstallGuideStep,
  stepInstallGuide,
  syncInstallGuidePlatform,
  toggleInstallGuidePlaying,
  type InstallGuideState,
  type InstallSceneId,
} from './installGuideModel';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Readonly<Record<string, string | number>>,
  children?: readonly (SVGElement | null | undefined)[],
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      node.setAttribute(key, String(value));
    }
  }
  if (children) {
    for (const child of children) {
      if (child) node.appendChild(child);
    }
  }
  return node;
}

function svgText(
  text: string,
  attrs: Readonly<Record<string, string | number>>,
): SVGTextElement {
  const node = svgEl('text', attrs);
  node.textContent = text;
  return node;
}

/** 標題頁非阻塞提示條專用的迷你 SVG 安裝圖示（無 innerHTML）。 */
export function createInstallMiniIcon(): SVGSVGElement {
  return svgEl(
    'svg',
    {
      class: 'ui-install-mini-svg',
      viewBox: '0 0 24 24',
      width: 18,
      height: 18,
      'aria-hidden': 'true',
      focusable: 'false',
    },
    [
      svgEl('rect', {
        x: 5,
        y: 2.5,
        width: 14,
        height: 19,
        rx: 2.8,
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': 1.8,
      }),
      svgEl('path', {
        d: 'M12 7.5v6.5m0 0-2.6-2.6m2.6 2.6 2.6-2.6',
        fill: 'none',
        stroke: '#ffb03a',
        'stroke-width': 1.8,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }),
      svgEl('line', {
        x1: 9.5,
        y1: 18.2,
        x2: 14.5,
        y2: 18.2,
        stroke: 'currentColor',
        'stroke-width': 1.6,
        'stroke-linecap': 'round',
      }),
    ],
  );
}

/**
 * 建立脈衝點擊目標指示器（由純 CSS keyframes 驅動）。
 * 中央完全留空不放實心遮擋點，確保目標符號（「⋮」、「⋯」、「分享」）與文字（「新增」、「安裝」）
 * 在播放、暫停或 reduced-motion 下皆清晰可見；小指針固定於目標右下外緣。
 */
function buildTapIndicator(
  cx: number,
  cy: number,
  accent = '#ff7a1a',
  options?: { readonly radius?: number; readonly dotOffsetX?: number; readonly dotOffsetY?: number },
): SVGGElement {
  const radius = options?.radius ?? 14;
  const dotX = cx + (options?.dotOffsetX ?? 12);
  const dotY = cy + (options?.dotOffsetY ?? 11);
  return svgEl('g', { class: 'ig-tap-indicator', 'data-tap-target': 'true', 'pointer-events': 'none' }, [
    svgEl('circle', {
      class: 'ig-pulse-ring',
      cx,
      cy,
      r: radius,
      fill: 'none',
      stroke: accent,
      'stroke-width': 2.2,
    }),
    svgEl('circle', {
      class: 'ig-pulse-ring-delayed',
      cx,
      cy,
      r: radius,
      fill: 'none',
      stroke: accent,
      'stroke-width': 1.5,
    }),
    svgEl('circle', {
      class: 'ig-tap-dot',
      cx: dotX,
      cy: dotY,
      r: 3.2,
      fill: accent,
      stroke: '#ffffff',
      'stroke-width': 1.2,
    }),
  ]);
}

/** 繪製 iOS Safari「分享」圖示（方框＋向上箭頭）。 */
function buildIosShareGlyph(cx: number, cy: number, color: string): SVGGElement {
  return svgEl('g', { class: 'ig-share-glyph' }, [
    svgEl('path', {
      d: `M${cx - 6} ${cy - 1}v7.5a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5V${cy - 1}`,
      fill: 'none',
      stroke: color,
      'stroke-width': 1.8,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }),
    svgEl('path', {
      d: `M${cx} ${cy + 2.5}V${cy - 8.5}m0 0-3.2 3.2m3.2-3.2 3.2 3.2`,
      fill: 'none',
      stroke: color,
      'stroke-width': 1.8,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }),
  ]);
}

/** 繪製小尺寸「職業競技場」主畫面 App 圖示（對齊 public/icons 原創圓環＋交叉雙刃）。 */
function buildMiniAppIcon(x: number, y: number, size: number): SVGGElement {
  const cx = x + size / 2;
  const cy = y + size / 2;
  const ringR = size * 0.29;
  const slash = size * 0.19;
  const tickR = size * 0.36;
  const ticks: SVGElement[] = [0, 90, 180, 270].map((deg, idx) => {
    const rad = (deg * Math.PI) / 180;
    const colors = ['#ff7a1a', '#38bdf8', '#2dd488', '#ffc145'];
    return svgEl('circle', {
      cx: Number((cx + Math.cos(rad) * tickR).toFixed(2)),
      cy: Number((cy + Math.sin(rad) * tickR).toFixed(2)),
      r: Math.max(1.1, Number((size * 0.032).toFixed(2))),
      fill: colors[idx] ?? '#ffc145',
    });
  });

  return svgEl('g', { class: 'ig-app-icon' }, [
    svgEl('rect', {
      x,
      y,
      width: size,
      height: size,
      rx: Math.round(size * 0.22),
      fill: '#0f141e',
      stroke: 'rgba(242, 103, 42, 0.58)',
      'stroke-width': 1.3,
    }),
    svgEl('circle', {
      cx,
      cy,
      r: Number(ringR.toFixed(2)),
      fill: 'none',
      stroke: '#f2672a',
      'stroke-width': Math.max(1.8, Number((size * 0.065).toFixed(2))),
    }),
    ...ticks,
    svgEl('line', {
      x1: Number((cx - slash).toFixed(2)),
      y1: Number((cy - slash).toFixed(2)),
      x2: Number((cx + slash).toFixed(2)),
      y2: Number((cy + slash).toFixed(2)),
      stroke: '#ffc145',
      'stroke-width': Math.max(1.8, Number((size * 0.07).toFixed(2))),
      'stroke-linecap': 'round',
    }),
    svgEl('line', {
      x1: Number((cx + slash).toFixed(2)),
      y1: Number((cy - slash).toFixed(2)),
      x2: Number((cx - slash).toFixed(2)),
      y2: Number((cy + slash).toFixed(2)),
      stroke: '#f4f1ea',
      'stroke-width': Math.max(1.6, Number((size * 0.062).toFixed(2))),
      'stroke-linecap': 'round',
    }),
  ]);
}

/** 繪製外框手機／瀏覽器背景；titleText 為空時不建立標題文字與假按鈕，避免殘留空 <text>。 */
function buildDeviceFrame(
  x: number,
  y: number,
  w: number,
  h: number,
  titleText?: string,
): SVGGElement {
  const children: SVGElement[] = [
    svgEl('rect', {
      x,
      y,
      width: w,
      height: h,
      rx: 12,
      fill: '#0e131d',
      stroke: 'rgba(148, 163, 184, 0.36)',
      'stroke-width': 1.5,
    }),
    svgEl('rect', {
      x: x + 6,
      y: y + 6,
      width: w - 12,
      height: h - 12,
      rx: 7,
      fill: '#141c2b',
    }),
    svgEl('rect', {
      x: x + 14,
      y: y + 36,
      width: w - 28,
      height: h - 74,
      rx: 5,
      fill: '#1b2538',
      stroke: 'rgba(255, 255, 255, 0.08)',
      'stroke-width': 1,
    }),
  ];

  if (titleText && titleText.trim().length > 0) {
    children.push(
      svgText(titleText, {
        x: x + w / 2,
        y: y + 58,
        'text-anchor': 'middle',
        fill: '#e2e8f0',
        'font-size': 10,
        'font-weight': 700,
      }),
      svgEl('rect', {
        x: x + w / 2 - 26,
        y: y + 66,
        width: 52,
        height: 11,
        rx: 3,
        fill: '#ff7a1a',
        opacity: 0.85,
      }),
      svgText('開始對戰', {
        x: x + w / 2,
        y: y + 74,
        'text-anchor': 'middle',
        fill: '#ffffff',
        'font-size': 6.8,
        'font-weight': 700,
      }),
    );
  }

  return svgEl('g', { class: 'ig-device-frame' }, children);
}

function buildInstallSceneSvg(sceneId: InstallSceneId): SVGSVGElement {
  const svg = svgEl('svg', {
    class: `ui-install-svg is-scene-${sceneId}`,
    viewBox: '0 0 280 166',
    role: 'img',
    'aria-label': '加入主畫面步驟動畫示意圖',
    'data-install-svg': 'true',
    'data-scene': sceneId,
  });

  // 背景細格線底紋
  svg.appendChild(
    svgEl('rect', {
      x: 1,
      y: 1,
      width: 278,
      height: 164,
      rx: 10,
      fill: '#0a0f18',
      stroke: 'rgba(255, 255, 255, 0.08)',
      'stroke-width': 1,
    }),
  );

  switch (sceneId) {
    case 'ios-step-1-bottom': {
      // iPhone Safari：底部工具列高亮分享圖示
      svg.appendChild(buildDeviceFrame(46, 12, 188, 142, '職業競技場 3D 格鬥'));
      // 頂部精簡狀態列
      svg.appendChild(
        svgEl('rect', {
          x: 62,
          y: 22,
          width: 156,
          height: 14,
          rx: 4,
          fill: '#0b1019',
        }),
      );
      svg.appendChild(
        svgText('Safari · 3d-fighting-game-demo', {
          x: 140,
          y: 31.5,
          'text-anchor': 'middle',
          fill: '#94a3b8',
          'font-size': 7.5,
        }),
      );
      // 底部工具列
      svg.appendChild(
        svgEl('rect', {
          x: 52,
          y: 120,
          width: 176,
          height: 28,
          rx: 5,
          fill: '#0d1524',
          stroke: 'rgba(56, 189, 248, 0.35)',
          'stroke-width': 1,
        }),
      );
      // 左右輔助符號
      svg.appendChild(svgText('‹', { x: 76, y: 138, 'text-anchor': 'middle', fill: '#64748b', 'font-size': 14 }));
      svg.appendChild(svgText('›', { x: 104, y: 138, 'text-anchor': 'middle', fill: '#64748b', 'font-size': 14 }));
      svg.appendChild(svgText('☐', { x: 204, y: 137, 'text-anchor': 'middle', fill: '#64748b', 'font-size': 10 }));
      // 中央高亮分享按鈕
      svg.appendChild(
        svgEl('rect', {
          x: 125,
          y: 123,
          width: 30,
          height: 22,
          rx: 5,
          fill: 'rgba(255, 122, 26, 0.22)',
          stroke: '#ff7a1a',
          'stroke-width': 1.3,
        }),
      );
      svg.appendChild(buildIosShareGlyph(140, 134, '#ffb03a'));
      svg.appendChild(buildTapIndicator(140, 134, '#ff7a1a', { radius: 15, dotOffsetX: 16, dotOffsetY: 9 }));
      svg.appendChild(
        svgText('點底部「分享」', {
          x: 140,
          y: 112,
          'text-anchor': 'middle',
          fill: '#ffb03a',
          'font-size': 8.5,
          'font-weight': 700,
        }),
      );
      break;
    }

    case 'ios-step-1-top': {
      // iPad Safari 或 iOS Chrome：右上網址列旁高亮分享圖示
      svg.appendChild(buildDeviceFrame(28, 12, 224, 142, '職業競技場 3D 格鬥'));
      // 頂部網址列
      svg.appendChild(
        svgEl('rect', {
          x: 34,
          y: 18,
          width: 212,
          height: 24,
          rx: 5,
          fill: '#0d1524',
          stroke: 'rgba(56, 189, 248, 0.35)',
          'stroke-width': 1,
        }),
      );
      svg.appendChild(
        svgEl('rect', {
          x: 68,
          y: 22,
          width: 132,
          height: 16,
          rx: 4,
          fill: '#182234',
        }),
      );
      svg.appendChild(
        svgText('3d-fighting-game-demo', {
          x: 134,
          y: 32.5,
          'text-anchor': 'middle',
          fill: '#cbd5e1',
          'font-size': 7.5,
        }),
      );
      // 右上高亮分享鈕
      svg.appendChild(
        svgEl('rect', {
          x: 208,
          y: 20,
          width: 28,
          height: 20,
          rx: 4,
          fill: 'rgba(255, 122, 26, 0.24)',
          stroke: '#ff7a1a',
          'stroke-width': 1.3,
        }),
      );
      svg.appendChild(buildIosShareGlyph(222, 30, '#ffb03a'));
      svg.appendChild(buildTapIndicator(222, 30, '#ff7a1a', { radius: 14, dotOffsetX: 15, dotOffsetY: 11 }));
      svg.appendChild(
        svgText('點右上「分享」圖示', {
          x: 204,
          y: 112,
          'text-anchor': 'middle',
          fill: '#ffb03a',
          'font-size': 8.5,
          'font-weight': 700,
        }),
      );
      break;
    }

    case 'ios-step-1-in-app': {
      // 左：站內瀏覽器點「⋯」→ 在 Safari 開啟；右：Safari 分享按鈕
      svg.appendChild(
        svgEl('rect', {
          x: 14,
          y: 14,
          width: 114,
          height: 138,
          rx: 10,
          fill: '#0e131d',
          stroke: 'rgba(245, 158, 11, 0.45)',
          'stroke-width': 1.3,
        }),
      );
      svg.appendChild(svgText('站內瀏覽器', { x: 56, y: 31, 'text-anchor': 'middle', fill: '#fde68a', 'font-size': 8.5, 'font-weight': 700 }));
      svg.appendChild(
        svgEl('rect', { x: 98, y: 20, width: 22, height: 15, rx: 4, fill: 'rgba(245, 158, 11, 0.24)', stroke: '#f59e0b', 'stroke-width': 1.2 }),
      );
      svg.appendChild(svgText('⋯', { x: 109, y: 31, 'text-anchor': 'middle', fill: '#fde68a', 'font-size': 12, 'font-weight': 800 }));
      // 展開項目
      svg.appendChild(
        svgEl('g', { class: 'ig-dropdown-pop' }, [
          svgEl('rect', { x: 24, y: 46, width: 94, height: 34, rx: 6, fill: '#192234', stroke: '#f59e0b', 'stroke-width': 1.2 }),
          svgText('在 Safari 開啟', { x: 71, y: 66, 'text-anchor': 'middle', fill: '#ffffff', 'font-size': 9, 'font-weight': 700 }),
        ]),
      );
      svg.appendChild(buildTapIndicator(109, 28, '#f59e0b', { radius: 13, dotOffsetX: 13, dotOffsetY: 11 }));
      // 中間引導箭頭
      svg.appendChild(
        svgEl('path', {
          class: 'ig-flow-arrow',
          d: 'M133 83h14m0 0-4-4m4 4-4 4',
          fill: 'none',
          stroke: '#38bdf8',
          'stroke-width': 2.2,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }),
      );
      // 右：Safari 畫面與分享鈕
      svg.appendChild(
        svgEl('rect', {
          x: 152,
          y: 14,
          width: 114,
          height: 138,
          rx: 10,
          fill: '#0e131d',
          stroke: 'rgba(56, 189, 248, 0.48)',
          'stroke-width': 1.3,
        }),
      );
      svg.appendChild(svgText('Safari', { x: 209, y: 31, 'text-anchor': 'middle', fill: '#bae6fd', 'font-size': 9, 'font-weight': 700 }));
      svg.appendChild(
        svgEl('rect', { x: 160, y: 116, width: 98, height: 28, rx: 5, fill: '#152033' }),
      );
      svg.appendChild(buildIosShareGlyph(209, 130, '#ffb03a'));
      svg.appendChild(svgText('再點「分享」', { x: 209, y: 98, 'text-anchor': 'middle', fill: '#ffb03a', 'font-size': 8.5, 'font-weight': 700 }));
      break;
    }

    case 'ios-step-2': {
      // Safari 底部上滑分享面板 + 點選「加入主畫面」
      svg.appendChild(buildDeviceFrame(46, 10, 188, 146));
      const sheet = svgEl('g', { class: 'ig-sheet-slide' }, [
        svgEl('rect', {
          x: 54,
          y: 44,
          width: 172,
          height: 106,
          rx: 10,
          fill: '#182234',
          stroke: 'rgba(148, 163, 184, 0.35)',
          'stroke-width': 1.2,
        }),
        // 上滑把手
        svgEl('rect', { x: 124, y: 50, width: 32, height: 3.5, rx: 2, fill: '#64748b' }),
        // 上滑指示箭頭
        svgEl('path', {
          class: 'ig-scroll-up',
          d: 'M70 66v-9m0 0-3 3m3-3 3 3',
          fill: 'none',
          stroke: '#38bdf8',
          'stroke-width': 1.6,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }),
        svgText('上滑選單', { x: 96, y: 65, 'text-anchor': 'middle', fill: '#94a3b8', 'font-size': 7.5 }),
        // 一般選項列
        svgEl('rect', { x: 64, y: 74, width: 152, height: 22, rx: 5, fill: 'rgba(255, 255, 255, 0.04)' }),
        svgText('拷貝連結', { x: 76, y: 88, fill: '#94a3b8', 'font-size': 8.5 }),
        // 高亮「加入主畫面」列
        svgEl('rect', {
          class: 'ig-row-highlight',
          x: 64,
          y: 102,
          width: 152,
          height: 30,
          rx: 6,
          fill: 'rgba(255, 122, 26, 0.2)',
          stroke: '#ff7a1a',
          'stroke-width': 1.5,
        }),
        // 方框加號圖示
        svgEl('rect', {
          x: 74,
          y: 109,
          width: 16,
          height: 16,
          rx: 3.5,
          fill: 'none',
          stroke: '#ffb03a',
          'stroke-width': 1.6,
        }),
        svgEl('path', {
          d: 'M82 113v8M78 117h8',
          stroke: '#ffb03a',
          'stroke-width': 1.6,
          'stroke-linecap': 'round',
        }),
        svgText('加入主畫面', {
          x: 98,
          y: 120.5,
          fill: '#ffffff',
          'font-size': 10,
          'font-weight': 800,
        }),
      ]);
      svg.appendChild(sheet);
      svg.appendChild(buildTapIndicator(192, 117, '#ff7a1a', { radius: 13, dotOffsetX: 12, dotOffsetY: 10 }));
      break;
    }

    case 'ios-step-3': {
      // 左：確認對話框點右上「新增」；右：主畫面 App 圖示全螢幕啟動
      svg.appendChild(
        svgEl('rect', {
          x: 14,
          y: 16,
          width: 124,
          height: 134,
          rx: 10,
          fill: '#121a28',
          stroke: 'rgba(148, 163, 184, 0.36)',
          'stroke-width': 1.3,
        }),
      );
      svg.appendChild(svgText('取消', { x: 30, y: 34, fill: '#64748b', 'font-size': 8 }));
      svg.appendChild(svgText('加入主畫面', { x: 72, y: 34, 'text-anchor': 'middle', fill: '#e2e8f0', 'font-size': 8.2, 'font-weight': 700 }));
      // 右上「新增」按鈕
      svg.appendChild(
        svgEl('rect', {
          x: 102,
          y: 22,
          width: 30,
          height: 18,
          rx: 4,
          fill: '#ff7a1a',
        }),
      );
      svg.appendChild(svgText('新增', { x: 117, y: 34, 'text-anchor': 'middle', fill: '#ffffff', 'font-size': 8.5, 'font-weight': 800 }));
      svg.appendChild(buildMiniAppIcon(30, 56, 30));
      svg.appendChild(svgText('職業競技場', { x: 68, y: 69, fill: '#f1f5f9', 'font-size': 9, 'font-weight': 700 }));
      svg.appendChild(svgText('3d-fighting-game', { x: 68, y: 81, fill: '#64748b', 'font-size': 7 }));
      svg.appendChild(buildTapIndicator(117, 31, '#ffb03a', { radius: 15, dotOffsetX: 15, dotOffsetY: 12 }));

      // 過場箭頭
      svg.appendChild(
        svgEl('path', {
          class: 'ig-flow-arrow',
          d: 'M143 83h14m0 0-4-4m4 4-4 4',
          fill: 'none',
          stroke: '#2dd488',
          'stroke-width': 2.2,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }),
      );

      // 右：主畫面桌面與 App 圖示
      svg.appendChild(
        svgEl('rect', {
          x: 162,
          y: 16,
          width: 104,
          height: 134,
          rx: 10,
          fill: '#0e1522',
          stroke: 'rgba(45, 212, 136, 0.5)',
          'stroke-width': 1.3,
        }),
      );
      svg.appendChild(svgText('主畫面啟動', { x: 214, y: 33, 'text-anchor': 'middle', fill: '#86efac', 'font-size': 8.5, 'font-weight': 700 }));
      svg.appendChild(
        svgEl('g', { class: 'ig-app-launch' }, [
          buildMiniAppIcon(194, 48, 40),
          svgText('職業競技場', { x: 214, y: 102, 'text-anchor': 'middle', fill: '#f8fafc', 'font-size': 8.5, 'font-weight': 700 }),
        ]),
      );
      svg.appendChild(
        svgEl('rect', {
          x: 176,
          y: 114,
          width: 76,
          height: 20,
          rx: 10,
          fill: 'rgba(45, 212, 136, 0.16)',
          stroke: 'rgba(45, 212, 136, 0.55)',
          'stroke-width': 1,
        }),
      );
      svg.appendChild(svgText('獨立全螢幕', { x: 214, y: 127, 'text-anchor': 'middle', fill: '#86efac', 'font-size': 8.2, 'font-weight': 700 }));
      break;
    }

    case 'android-step-1-menu': {
      // Android Chrome 網址列 + 右上「⋮」選單高亮
      svg.appendChild(buildDeviceFrame(28, 12, 224, 142, '職業競技場 3D 格鬥'));
      svg.appendChild(
        svgEl('rect', {
          x: 34,
          y: 18,
          width: 212,
          height: 24,
          rx: 5,
          fill: '#0d1524',
          stroke: 'rgba(56, 189, 248, 0.35)',
          'stroke-width': 1,
        }),
      );
      svg.appendChild(
        svgEl('rect', { x: 44, y: 22, width: 158, height: 16, rx: 8, fill: '#182234' }),
      );
      svg.appendChild(
        svgText('Chrome · 3d-fighting-game-demo', {
          x: 123,
          y: 32.5,
          'text-anchor': 'middle',
          fill: '#cbd5e1',
          'font-size': 7.5,
        }),
      );
      // 右上「⋮」按鈕
      svg.appendChild(
        svgEl('rect', {
          x: 212,
          y: 20,
          width: 24,
          height: 20,
          rx: 4,
          fill: 'rgba(255, 122, 26, 0.24)',
          stroke: '#ff7a1a',
          'stroke-width': 1.3,
        }),
      );
      svg.appendChild(svgEl('circle', { cx: 224, cy: 25.5, r: 1.7, fill: '#ffb03a' }));
      svg.appendChild(svgEl('circle', { cx: 224, cy: 30, r: 1.7, fill: '#ffb03a' }));
      svg.appendChild(svgEl('circle', { cx: 224, cy: 34.5, r: 1.7, fill: '#ffb03a' }));
      svg.appendChild(buildTapIndicator(224, 30, '#ff7a1a', { radius: 14, dotOffsetX: 14, dotOffsetY: 11 }));
      svg.appendChild(
        svgText('點右上角「⋮」選單', {
          x: 188,
          y: 126,
          'text-anchor': 'middle',
          fill: '#ffb03a',
          'font-size': 8.5,
          'font-weight': 700,
        }),
      );
      break;
    }

    case 'android-step-1-in-app': {
      // Android 站內瀏覽器 → 在瀏覽器開啟（Chrome）→ 點「⋮」
      svg.appendChild(
        svgEl('rect', {
          x: 14,
          y: 14,
          width: 114,
          height: 138,
          rx: 10,
          fill: '#0e131d',
          stroke: 'rgba(245, 158, 11, 0.45)',
          'stroke-width': 1.3,
        }),
      );
      svg.appendChild(svgText('站內瀏覽器', { x: 56, y: 31, 'text-anchor': 'middle', fill: '#fde68a', 'font-size': 8.5, 'font-weight': 700 }));
      svg.appendChild(
        svgEl('rect', { x: 96, y: 20, width: 22, height: 15, rx: 4, fill: 'rgba(245, 158, 11, 0.24)', stroke: '#f59e0b', 'stroke-width': 1.2 }),
      );
      svg.appendChild(svgEl('circle', { cx: 107, cy: 24, r: 1.4, fill: '#fde68a' }));
      svg.appendChild(svgEl('circle', { cx: 107, cy: 27.5, r: 1.4, fill: '#fde68a' }));
      svg.appendChild(svgEl('circle', { cx: 107, cy: 31, r: 1.4, fill: '#fde68a' }));
      svg.appendChild(
        svgEl('g', { class: 'ig-dropdown-pop' }, [
          svgEl('rect', { x: 24, y: 46, width: 94, height: 34, rx: 6, fill: '#192234', stroke: '#f59e0b', 'stroke-width': 1.2 }),
          svgText('在 Chrome 開啟', { x: 71, y: 66, 'text-anchor': 'middle', fill: '#ffffff', 'font-size': 9, 'font-weight': 700 }),
        ]),
      );
      svg.appendChild(buildTapIndicator(107, 28, '#f59e0b', { radius: 13, dotOffsetX: 13, dotOffsetY: 11 }));
      svg.appendChild(
        svgEl('path', {
          class: 'ig-flow-arrow',
          d: 'M133 83h14m0 0-4-4m4 4-4 4',
          fill: 'none',
          stroke: '#38bdf8',
          'stroke-width': 2.2,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }),
      );
      svg.appendChild(
        svgEl('rect', {
          x: 152,
          y: 14,
          width: 114,
          height: 138,
          rx: 10,
          fill: '#0e131d',
          stroke: 'rgba(56, 189, 248, 0.48)',
          'stroke-width': 1.3,
        }),
      );
      svg.appendChild(svgText('Chrome', { x: 196, y: 31, 'text-anchor': 'middle', fill: '#bae6fd', 'font-size': 9, 'font-weight': 700 }));
      svg.appendChild(svgEl('circle', { cx: 248, cy: 24, r: 1.7, fill: '#ffb03a' }));
      svg.appendChild(svgEl('circle', { cx: 248, cy: 28.5, r: 1.7, fill: '#ffb03a' }));
      svg.appendChild(svgEl('circle', { cx: 248, cy: 33, r: 1.7, fill: '#ffb03a' }));
      svg.appendChild(svgText('再點右上「⋮」', { x: 209, y: 92, 'text-anchor': 'middle', fill: '#ffb03a', 'font-size': 8.5, 'font-weight': 700 }));
      break;
    }

    case 'android-step-2': {
      // 右上展開選單，高亮「安裝應用程式 / 加到主畫面」
      svg.appendChild(buildDeviceFrame(28, 12, 224, 142));
      const menu = svgEl('g', { class: 'ig-dropdown-pop' }, [
        svgEl('rect', {
          x: 96,
          y: 22,
          width: 148,
          height: 118,
          rx: 8,
          fill: '#182234',
          stroke: 'rgba(148, 163, 184, 0.4)',
          'stroke-width': 1.2,
        }),
        svgEl('rect', { x: 104, y: 32, width: 132, height: 20, rx: 4, fill: 'rgba(255, 255, 255, 0.04)' }),
        svgText('新增分頁', { x: 114, y: 45, fill: '#94a3b8', 'font-size': 8.2 }),
        svgEl('rect', { x: 104, y: 56, width: 132, height: 20, rx: 4, fill: 'rgba(255, 255, 255, 0.04)' }),
        svgText('分享…', { x: 114, y: 69, fill: '#94a3b8', 'font-size': 8.2 }),
        // 高亮「安裝應用程式」
        svgEl('rect', {
          class: 'ig-row-highlight',
          x: 104,
          y: 82,
          width: 132,
          height: 36,
          rx: 6,
          fill: 'rgba(255, 122, 26, 0.22)',
          stroke: '#ff7a1a',
          'stroke-width': 1.5,
        }),
        svgEl('rect', {
          x: 112,
          y: 92,
          width: 12,
          height: 16,
          rx: 2.5,
          fill: 'none',
          stroke: '#ffb03a',
          'stroke-width': 1.5,
        }),
        svgEl('path', {
          d: 'M118 96v6m0 0-2-2m2 2 2-2',
          fill: 'none',
          stroke: '#ffb03a',
          'stroke-width': 1.4,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }),
        svgText('安裝應用程式', { x: 131, y: 98, fill: '#ffffff', 'font-size': 9.2, 'font-weight': 800 }),
        svgText('或「加到主畫面」', { x: 131, y: 110, fill: '#fdba74', 'font-size': 7.5 }),
      ]);
      svg.appendChild(menu);
      svg.appendChild(buildTapIndicator(220, 100, '#ff7a1a', { radius: 13, dotOffsetX: 12, dotOffsetY: 11 }));
      break;
    }

    case 'android-step-3': {
      // 左：Android 安裝確認對話框點「安裝」；右：桌面圖示全螢幕啟動
      svg.appendChild(
        svgEl('rect', {
          x: 14,
          y: 22,
          width: 126,
          height: 122,
          rx: 10,
          fill: '#182234',
          stroke: 'rgba(148, 163, 184, 0.42)',
          'stroke-width': 1.3,
        }),
      );
      svg.appendChild(svgText('要安裝這個應用程式嗎？', { x: 77, y: 42, 'text-anchor': 'middle', fill: '#f1f5f9', 'font-size': 8.2, 'font-weight': 700 }));
      svg.appendChild(buildMiniAppIcon(28, 54, 28));
      svg.appendChild(svgText('職業競技場', { x: 64, y: 66, fill: '#ffffff', 'font-size': 9, 'font-weight': 700 }));
      svg.appendChild(svgText('3D 格鬥・全螢幕', { x: 64, y: 78, fill: '#94a3b8', 'font-size': 7.2 }));
      svg.appendChild(svgText('取消', { x: 72, y: 122, 'text-anchor': 'middle', fill: '#94a3b8', 'font-size': 8.2 }));
      svg.appendChild(
        svgEl('rect', {
          x: 92,
          y: 109,
          width: 38,
          height: 20,
          rx: 10,
          fill: '#ff7a1a',
        }),
      );
      svg.appendChild(svgText('安裝', { x: 111, y: 122, 'text-anchor': 'middle', fill: '#ffffff', 'font-size': 8.5, 'font-weight': 800 }));
      svg.appendChild(buildTapIndicator(111, 119, '#ffb03a', { radius: 16, dotOffsetX: 17, dotOffsetY: 12 }));

      svg.appendChild(
        svgEl('path', {
          class: 'ig-flow-arrow',
          d: 'M144 83h14m0 0-4-4m4 4-4 4',
          fill: 'none',
          stroke: '#2dd488',
          'stroke-width': 2.2,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }),
      );

      svg.appendChild(
        svgEl('rect', {
          x: 162,
          y: 16,
          width: 104,
          height: 134,
          rx: 10,
          fill: '#0e1522',
          stroke: 'rgba(45, 212, 136, 0.5)',
          'stroke-width': 1.3,
        }),
      );
      svg.appendChild(svgText('桌面啟動', { x: 214, y: 33, 'text-anchor': 'middle', fill: '#86efac', 'font-size': 8.5, 'font-weight': 700 }));
      svg.appendChild(
        svgEl('g', { class: 'ig-app-launch' }, [
          buildMiniAppIcon(194, 48, 40),
          svgText('職業競技場', { x: 214, y: 102, 'text-anchor': 'middle', fill: '#f8fafc', 'font-size': 8.5, 'font-weight': 700 }),
        ]),
      );
      svg.appendChild(
        svgEl('rect', {
          x: 176,
          y: 114,
          width: 76,
          height: 20,
          rx: 10,
          fill: 'rgba(45, 212, 136, 0.16)',
          stroke: 'rgba(45, 212, 136, 0.55)',
          'stroke-width': 1,
        }),
      );
      svg.appendChild(svgText('橫向全螢幕', { x: 214, y: 127, 'text-anchor': 'middle', fill: '#86efac', 'font-size': 8.2, 'font-weight': 700 }));
      break;
    }
  }

  return svg;
}

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;
  } catch {
    return false;
  }
}

export interface InstallGuideViewHandle {
  readonly element: HTMLElement;
  syncInstallState(next: InstallUiState): void;
  dispose(): void;
}

export function createInstallGuideView(options: {
  readonly initialInstallState: InstallUiState;
  readonly emit: (intent: UiIntent) => void;
  readonly onHover?: () => void;
}): InstallGuideViewHandle {
  let installState: InstallUiState = options.initialInstallState;
  let guideState: InstallGuideState = createInstallGuideState(installState.environment, {
    reducedMotion: prefersReducedMotion(),
  });
  let timer: ReturnType<typeof setInterval> | null = null;
  let disposed = false;

  const root = el('div', {
    className: 'ui-guide-section ui-install-guide',
    dataset: { installGuideRoot: 'true' },
  });

  // Top bar: Platform switcher + Environment notice
  const iosSwitchBtn = button(
    'iOS（iPhone / iPad）',
    'ui-seg-btn ui-install-platform-btn',
    () => {
      options.emit({ type: 'ui_sound', cue: 'confirm' });
      guideState = selectInstallGuidePlatform(guideState, 'ios');
      restartTimerIfPlaying();
      renderInPlace();
    },
    {
      onHover: options.onHover,
      attrs: { 'data-install-platform': 'ios', 'aria-pressed': 'false' },
    },
  );
  const androidSwitchBtn = button(
    'Android',
    'ui-seg-btn ui-install-platform-btn',
    () => {
      options.emit({ type: 'ui_sound', cue: 'confirm' });
      guideState = selectInstallGuidePlatform(guideState, 'android');
      restartTimerIfPlaying();
      renderInPlace();
    },
    {
      onHover: options.onHover,
      attrs: { 'data-install-platform': 'android', 'aria-pressed': 'false' },
    },
  );
  const platformSegmented = el('div', {
    className: 'ui-segmented ui-install-platform-switch',
    attrs: { role: 'group', 'aria-label': '切換安裝教學平台' },
    children: [iosSwitchBtn, androidSwitchBtn],
  });

  const envBadgeNode = el('span', { className: 'ui-install-env-badge' });
  const envNoticeText = el('span', { className: 'ui-install-env-text' });
  const envNoticeBox = el('div', {
    className: 'ui-install-env-notice',
    children: [envBadgeNode, envNoticeText],
  });

  const topRow = el('div', {
    className: 'ui-install-top-row',
    children: [platformSegmented, envNoticeBox],
  });

  // Optional one-tap install bar (Android Chromium beforeinstallprompt or feedback)
  const oneTapBtn = button(
    '一鍵安裝至主畫面',
    'ui-btn ui-btn-primary ui-btn-sm ui-install-onetap-btn',
    () => {
      // 必須在點擊處理函式內同步送出 request_install，否則瀏覽器會拒絕 prompt()
      options.emit({ type: 'request_install' });
      options.emit({ type: 'ui_sound', cue: 'confirm' });
    },
    {
      onHover: options.onHover,
      attrs: { 'data-install-action': 'one-tap' },
    },
  );
  const oneTapText = el('span', { className: 'ui-install-onetap-text' });
  const oneTapBar = el('div', {
    className: 'ui-install-onetap is-hidden',
    dataset: { installOnetap: 'true' },
    children: [oneTapText, oneTapBtn],
  });

  // Left column: SVG animated stage + playback controls
  const stageCanvas = el('div', { className: 'ui-install-stage-canvas' });
  const stageCaption = el('div', { className: 'ui-install-stage-caption' });

  const prevBtn = button(
    '‹ 上一步',
    'ui-btn ui-btn-ghost ui-btn-xs ui-install-nav-btn',
    () => {
      options.emit({ type: 'ui_sound', cue: 'confirm' });
      guideState = stepInstallGuide(guideState, -1);
      restartTimerIfPlaying();
      renderInPlace();
    },
    { onHover: options.onHover, attrs: { 'data-install-action': 'prev-step', 'aria-label': '上一步' } },
  );

  const playToggleBtn = button(
    '暫停',
    'ui-btn ui-btn-secondary ui-btn-xs ui-install-play-btn',
    () => {
      options.emit({ type: 'ui_sound', cue: 'confirm' });
      guideState = toggleInstallGuidePlaying(guideState);
      syncTimer();
      renderInPlace();
    },
    {
      onHover: options.onHover,
      attrs: {
        'data-install-action': 'toggle-play',
        'aria-pressed': 'true',
        'aria-label': '暫停或繼續步驟動畫',
      },
    },
  );

  const nextBtn = button(
    '下一步 ›',
    'ui-btn ui-btn-ghost ui-btn-xs ui-install-nav-btn',
    () => {
      options.emit({ type: 'ui_sound', cue: 'confirm' });
      guideState = stepInstallGuide(guideState, 1);
      restartTimerIfPlaying();
      renderInPlace();
    },
    { onHover: options.onHover, attrs: { 'data-install-action': 'next-step', 'aria-label': '下一步' } },
  );

  const stepDots: HTMLButtonElement[] = [0, 1, 2].map((idx) =>
    button(
      `${idx + 1}`,
      'ui-install-step-dot',
      () => {
        options.emit({ type: 'ui_sound', cue: 'confirm' });
        guideState = setInstallGuideStep(guideState, idx);
        restartTimerIfPlaying();
        renderInPlace();
      },
      {
        onHover: options.onHover,
        attrs: { 'data-install-dot': String(idx + 1), 'aria-label': `跳至步驟 ${idx + 1}` },
      },
    ),
  );

  const controlsBar = el('div', {
    className: 'ui-install-controls',
    children: [
      prevBtn,
      el('div', { className: 'ui-install-dots', children: stepDots }),
      playToggleBtn,
      nextBtn,
    ],
  });

  const stageColumn = el('div', {
    className: 'ui-install-stage',
    children: [stageCanvas, stageCaption, controlsBar],
  });

  // Right column: 3 step cards
  const stepCards: {
    readonly btn: HTMLButtonElement;
    readonly numNode: HTMLElement;
    readonly badgeNode: HTMLElement;
    readonly titleNode: HTMLElement;
    readonly descNode: HTMLElement;
    readonly hintNode: HTMLElement;
  }[] = [0, 1, 2].map((idx) => {
    const numNode = el('span', { className: 'ui-install-step-num', text: String(idx + 1) });
    const badgeNode = el('span', { className: 'ui-install-step-badge' });
    const titleNode = el('strong', { className: 'ui-install-step-title' });
    const descNode = el('p', { className: 'ui-install-step-desc' });
    const hintNode = el('span', { className: 'ui-install-step-hint' });

    const btn = button(
      `步驟 ${idx + 1}`,
      'ui-install-step-card',
      () => {
        options.emit({ type: 'ui_sound', cue: 'confirm' });
        guideState = setInstallGuideStep(guideState, idx);
        restartTimerIfPlaying();
        renderInPlace();
      },
      {
        onHover: options.onHover,
        attrs: { 'data-install-step': String(idx + 1) },
        children: [
          el('div', {
            className: 'ui-install-step-head',
            children: [numNode, titleNode, badgeNode],
          }),
          descNode,
          hintNode,
        ],
      },
    );
    return { btn, numNode, badgeNode, titleNode, descNode, hintNode };
  });

  const stepsColumn = el('div', {
    className: 'ui-install-steps-list',
    attrs: { role: 'group', 'aria-label': '加入主畫面三步驟' },
    children: stepCards.map((c) => c.btn),
  });

  const mainGrid = el('div', {
    className: 'ui-install-layout',
    children: [stageColumn, stepsColumn],
  });

  root.append(topRow, oneTapBar, mainGrid);

  let renderedSceneId: InstallSceneId | null = null;

  const stopTimer = (): void => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  const syncTimer = (): void => {
    stopTimer();
    if (disposed || !guideState.playing) return;
    timer = setInterval(() => {
      if (disposed || !guideState.playing) {
        stopTimer();
        return;
      }
      guideState = stepInstallGuide(guideState, 1);
      renderInPlace();
    }, INSTALL_GUIDE_AUTO_ADVANCE_MS);
  };

  const restartTimerIfPlaying = (): void => {
    if (guideState.playing) syncTimer();
  };

  const renderInPlace = (): void => {
    if (disposed) return;
    const content = getInstallGuidePlatformContent(guideState.platform, installState);
    const activeStep = content.steps[guideState.stepIndex];

    root.dataset.platform = content.platform;
    root.dataset.step = String(activeStep.stepNumber);
    root.dataset.playing = String(guideState.playing);
    root.dataset.guideVariant = installState.environment.guide;
    root.dataset.standalone = String(installState.environment.standalone);
    root.classList.toggle('is-paused', !guideState.playing);

    const setSwitchState = (btn: HTMLButtonElement, target: InstallPlatform): void => {
      const active = content.platform === target;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    };
    setSwitchState(iosSwitchBtn, 'ios');
    setSwitchState(androidSwitchBtn, 'android');

    envNoticeBox.dataset.tone = content.envNoticeTone;
    envNoticeBox.dataset.installNoticeVariant = installState.environment.guide;
    setTextIfChanged(envBadgeNode, content.envBadge);
    setTextIfChanged(envNoticeText, content.envNotice);

    // One-tap bar visibility & state
    const showBar = content.oneTap.visible || Boolean(content.oneTap.statusText);
    oneTapBar.classList.toggle('is-hidden', !showBar);
    oneTapBar.dataset.tone = content.oneTap.statusTone ?? 'muted';
    setTextIfChanged(oneTapText, content.oneTap.statusText ?? '');
    oneTapBtn.classList.toggle('is-hidden', !content.oneTap.visible);
    oneTapBtn.disabled = content.oneTap.disabled;
    setTextIfChanged(oneTapBtn, content.oneTap.buttonLabel);

    // SVG Scene (rebuild only when sceneId changes so CSS animations restart smoothly)
    stageColumn.dataset.scene = activeStep.sceneId;
    if (renderedSceneId !== activeStep.sceneId) {
      renderedSceneId = activeStep.sceneId;
      clearElement(stageCanvas);
      stageCanvas.appendChild(buildInstallSceneSvg(activeStep.sceneId));
    }
    setTextIfChanged(stageCaption, `步驟 ${activeStep.stepNumber} / 3｜${activeStep.title}`);

    // Play / pause button & step dots
    setTextIfChanged(playToggleBtn, guideState.playing ? '暫停' : '播放');
    playToggleBtn.setAttribute('aria-pressed', String(guideState.playing));
    for (let i = 0; i < stepDots.length; i += 1) {
      const active = i === guideState.stepIndex;
      stepDots[i]!.classList.toggle('is-active', active);
      if (active) {
        stepDots[i]!.setAttribute('aria-current', 'step');
      } else {
        stepDots[i]!.removeAttribute('aria-current');
      }
    }

    // Step cards
    for (let i = 0; i < stepCards.length; i += 1) {
      const card = stepCards[i]!;
      const step = content.steps[i]!;
      const active = i === guideState.stepIndex;
      card.btn.classList.toggle('is-active', active);
      if (active) {
        card.btn.setAttribute('aria-current', 'step');
      } else {
        card.btn.removeAttribute('aria-current');
      }
      setTextIfChanged(card.badgeNode, step.badge);
      setTextIfChanged(card.titleNode, step.title);
      setTextIfChanged(card.descNode, step.description);
      setTextIfChanged(card.hintNode, step.hint);
    }
  };

  renderInPlace();
  syncTimer();

  return {
    element: root,
    syncInstallState(next) {
      if (disposed) return;
      installState = next;
      guideState = syncInstallGuidePlatform(guideState, next.environment);
      renderInPlace();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stopTimer();
    },
  };
}
