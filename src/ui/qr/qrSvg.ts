/**
 * 純前端內嵌 SVG QR Code 產生器（零外圖、零 CDN、零 Worker、零 WASM）。
 * 第三方 `qr` 套件僅允許在 `src/ui/qr/` 目錄內引用。
 */

import encodeQR from 'qr';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const DEFAULT_QR_OPTIONS = {
  ecc: 'medium',
  border: 4,
} as const;

/** 以標準參數（ecc: 'medium', border: 4）產生 QR 布林模組矩陣（matrix[y][x]）。 */
export function encodeQrMatrix(code: string): boolean[][] {
  return encodeQR(code, 'raw', DEFAULT_QR_OPTIONS);
}

/**
 * 將 QR 布林矩陣合併為單一 SVG `<path>` 的 `d` 屬性字串（水平連續深色模組做 RLE 合併）。
 * 純函式，無 DOM 依賴，可直接於 Node 單元測試。
 */
export function qrPathData(matrix: readonly (readonly boolean[])[]): string {
  const rows = matrix.length;
  if (rows === 0) return '';
  const segments: string[] = [];

  for (let y = 0; y < rows; y += 1) {
    const row = matrix[y];
    if (!row) continue;
    const cols = row.length;
    let x = 0;
    while (x < cols) {
      if (!row[x]) {
        x += 1;
        continue;
      }
      const start = x;
      while (x < cols && row[x]) {
        x += 1;
      }
      const run = x - start;
      segments.push(`M${start} ${y}h${run}v1h-${run}Z`);
    }
  }

  return segments.join('');
}

/**
 * 以 DOM `createElementNS` 建立自包含的白底深色單 `<path>` SVG 元素（不使用 innerHTML）。
 */
export function createQrSvgElement(code: string, ariaLabel = '區網連線碼 QR Code'): SVGSVGElement {
  const matrix = encodeQrMatrix(code);
  const size = matrix.length;
  const pathData = qrPathData(matrix);

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', ariaLabel);
  svg.setAttribute('class', 'ui-lan-qr-svg');

  const bg = document.createElementNS(SVG_NS, 'rect');
  bg.setAttribute('x', '0');
  bg.setAttribute('y', '0');
  bg.setAttribute('width', String(size));
  bg.setAttribute('height', String(size));
  bg.setAttribute('fill', '#ffffff');

  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', pathData);
  path.setAttribute('fill', '#0b0e14');

  svg.append(bg, path);
  return svg;
}
