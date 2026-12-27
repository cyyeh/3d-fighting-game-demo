import { defineConfig } from 'vitest/config';

// 相對 base：建置產物可於任意子路徑（含網頁預覽）直接開啟。
// 素材網址一律以 `import.meta.env.BASE_URL + 'assets/…'` 組成，勿寫死開頭斜線。
export default defineConfig({
  base: './',
  // 網頁預覽經由代理以外部網域轉發（Host 不是 localhost），Vite 預設會回 403「Blocked request」造成空白頁。
  // 本專案是無後端、無機密的純靜態遊戲，放行任意 Host。
  server: {
    host: true,
    port: 5173,
    allowedHosts: true,
  },
  preview: {
    host: true,
    port: 4173,
    allowedHosts: true,
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1500,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'three',
              test: /node_modules[\\/]three[\\/]/,
            },
          ],
        },
      },
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    passWithNoTests: false,
  },
});
