/**
 * 應用程式進入點：掛載 canvas 與 UI 容器並啟動遊戲（流程與資源生命週期見 src/game/）。
 */

import { startGameApp, type GameApp } from './game/index';

declare global {
  interface Window {
    /** 唯讀除錯／驗收介面：window.__ARENA__.snapshot()。 */
    __ARENA__?: Pick<GameApp, 'snapshot'>;
  }
}

function showFatal(message: string): void {
  const box = document.createElement('div');
  box.className = 'fatal';
  box.setAttribute('role', 'alert');
  box.textContent = message;
  document.body.replaceChildren(box);
}

function bootstrap(): void {
  const canvasHost = document.querySelector<HTMLElement>('#stage-host');
  const uiHost = document.querySelector<HTMLElement>('#ui-host');
  if (!canvasHost || !uiHost) {
    showFatal('找不到遊戲容器，請重新整理頁面。');
    return;
  }
  const app = startGameApp({ canvasHost, uiHost });
  window.__ARENA__ = { snapshot: () => app.snapshot() };
  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      app.dispose();
      delete window.__ARENA__;
    });
  }
}

bootstrap();
