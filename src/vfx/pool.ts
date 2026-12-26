/** 固定容量的索引池。戰鬥中只借出既有槽位，不成長。 */

export interface FreeList {
  readonly capacity: number;
  readonly activeCount: number;
  acquire(): number | null;
  release(index: number): void;
  reset(): void;
}

export function createFreeList(capacity: number): FreeList {
  const active = new Array<boolean>(capacity).fill(false);
  const free: number[] = [];
  let activeCount = 0;
  for (let index = capacity - 1; index >= 0; index -= 1) free.push(index);

  return {
    get capacity() {
      return capacity;
    },
    get activeCount() {
      return activeCount;
    },
    acquire() {
      const index = free.pop();
      if (index === undefined) return null;
      active[index] = true;
      activeCount += 1;
      return index;
    },
    release(index) {
      if (index < 0 || index >= capacity || !active[index]) return;
      active[index] = false;
      activeCount -= 1;
      free.push(index);
    },
    reset() {
      free.length = 0;
      activeCount = 0;
      for (let index = capacity - 1; index >= 0; index -= 1) {
        active[index] = false;
        free.push(index);
      }
    },
  };
}
