/** scripts/generate-icons.mjs 的型別宣告（供 test/game 以 TypeScript 匯入）。 */
export type IconVariant = 'any' | 'maskable' | 'apple';
export interface IconSpec {
  readonly file: string;
  readonly size: number;
  readonly variant: IconVariant;
}
export const ICON_THEME_COLOR: string;
export const ICON_SPECS: readonly IconSpec[];
export const MASKABLE_SAFE_RADIUS: number;
export const ICON_DIR: string;
export function renderIconPixels(size: number, variant: IconVariant): Uint8Array;
export function encodePng(pixels: Uint8Array, size: number, alpha: boolean): Buffer;
export function renderIconPng(size: number, variant: IconVariant): Buffer;
export function decodePng(buffer: Uint8Array): { width: number; height: number; colorType: number; pixels: Uint8Array };
