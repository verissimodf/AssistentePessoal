// Spec-compliant in-memory WebStorage shim for Vitest + jsdom on Node 26+.
// Node 26 exposes globalThis.localStorage/sessionStorage which can be undefined or
// lack `.clear()` when `--localstorage-file` is not set, clashing with jsdom.

export function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string): string | null {
      const k = String(key);
      return store.has(k) ? (store.get(k) ?? null) : null;
    },
    key(index: number): string | null {
      const idx = Number(index);
      if (!Number.isInteger(idx) || idx < 0 || idx >= store.size) return null;
      return Array.from(store.keys())[idx] ?? null;
    },
    removeItem(key: string): void {
      store.delete(String(key));
    },
    setItem(key: string, value: string): void {
      store.set(String(key), String(value));
    },
  };
}

function isUsableStorage(candidate: unknown): candidate is Storage {
  if (!candidate || typeof candidate !== "object") return false;
  const s = candidate as Partial<Storage>;
  if (
    typeof s.getItem !== "function" ||
    typeof s.setItem !== "function" ||
    typeof s.removeItem !== "function" ||
    typeof s.clear !== "function"
  ) {
    return false;
  }
  try {
    const probeKey = "__vitest_storage_probe__";
    s.setItem(probeKey, "1");
    const ok = s.getItem(probeKey) === "1";
    s.removeItem(probeKey);
    return ok;
  } catch {
    return false;
  }
}

function safeReadStorage(
  target: Record<string, unknown> | undefined,
  prop: "localStorage" | "sessionStorage",
): unknown {
  if (!target) return undefined;
  try {
    return target[prop];
  } catch {
    return undefined;
  }
}

/**
 * Ensures both `win` and `globalObj` expose a working, shared `localStorage` and
 * `sessionStorage` implementation. Safe to call in Node 22 and Node 26+.
 */
export function ensureWebStorage(
  win: Record<string, unknown> | undefined,
  globalObj: Record<string, unknown> = globalThis as unknown as Record<string, unknown>,
): { localStorage: Storage; sessionStorage: Storage } {
  const result = {} as { localStorage: Storage; sessionStorage: Storage };

  for (const prop of ["localStorage", "sessionStorage"] as const) {
    const winStorage = safeReadStorage(win, prop);
    const globalStorage = safeReadStorage(globalObj, prop);

    let active: Storage;
    if (isUsableStorage(winStorage)) {
      active = winStorage;
    } else if (isUsableStorage(globalStorage)) {
      active = globalStorage;
    } else {
      active = createMemoryStorage();
    }

    if (win && winStorage !== active) {
      Object.defineProperty(win, prop, {
        configurable: true,
        writable: true,
        value: active,
      });
    }
    if (globalStorage !== active) {
      Object.defineProperty(globalObj, prop, {
        configurable: true,
        writable: true,
        value: active,
      });
    }

    result[prop] = active;
  }

  return result;
}
