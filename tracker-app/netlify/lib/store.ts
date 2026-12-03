// The only storage the server needs: get / set a JSON value by key.
// On Netlify this is backed by Netlify Blobs (see ../functions/api.ts); tests use memory.
export interface Store {
  get<T>(key: string): Promise<T | null>
  set(key: string, value: unknown): Promise<void>
}

export function memoryStore(): Store & { dump(): Record<string, string> } {
  const m = new Map<string, string>()
  return {
    async get<T>(key: string) {
      const v = m.get(key)
      return v === undefined ? null : (JSON.parse(v) as T)
    },
    async set(key, value) {
      m.set(key, JSON.stringify(value))
    },
    dump: () => Object.fromEntries(m),
  }
}
