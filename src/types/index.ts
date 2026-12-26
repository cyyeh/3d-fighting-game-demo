/** 共用契約統一出口。核心模組（src/core、src/ai）請直接引用 './combat'、'./input' 以維持零渲染依賴。 */
export * from './combat';
export * from './input';
export * from './assets';
export * from './stage';
