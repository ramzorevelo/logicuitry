// A capped, oldest-first buffer that mirrors itself into a Storage, so what a bug report needs
// survives the reload a stuck app usually gets. sessionStorage in the app: it dies with the tab.

export type RingStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface Ring<T> {
  push(item: T): void;
  items(): readonly T[];
  /** Reads back what an earlier page load stored; unreadable or oversized data is dropped. */
  restore(storage: RingStorage): void;
  clear(): void;
}

export function createRing<T>(
  capacity: number,
  key: string,
  /** Stored JSON past this is dropped rather than read, so a bad entry cannot grow forever. */
  maxStoredChars: number,
  isItem: (x: unknown) => x is T,
): Ring<T> {
  let list: T[] = [];
  let storage: RingStorage | null = null;
  const save = () => {
    if (!storage) return;
    // Oldest go first until it fits, or restore would drop the whole ring as oversized.
    let kept = list;
    let json = JSON.stringify(kept);
    while (json.length > maxStoredChars && kept.length > 0) {
      kept = kept.slice(1);
      json = JSON.stringify(kept);
    }
    try {
      storage.setItem(key, json);
    } catch {
      // Storage full or blocked: the ring still works in memory.
    }
  };
  return {
    push(item) {
      list.push(item);
      if (list.length > capacity) list = list.slice(-capacity);
      save();
    },
    items: () => list,
    restore(s) {
      storage = s;
      let raw: string | null = null;
      try {
        raw = s.getItem(key);
      } catch {
        return;
      }
      if (!raw) return;
      try {
        if (raw.length > maxStoredChars) throw new Error('oversized');
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed) || !parsed.every(isItem)) throw new Error('unreadable');
        // Entries from before the reload come first, then any logged since.
        list = [...parsed, ...list].slice(-capacity);
      } catch {
        s.removeItem(key);
      }
    },
    clear() {
      list = [];
      storage?.removeItem(key);
    },
  };
}
