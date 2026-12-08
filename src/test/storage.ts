/**
 * Minimal Web Storage shim so the simulated backend (which persists to
 * localStorage / sessionStorage in the browser) can be unit-tested under
 * the node environment.
 */
class MemoryStorage {
  private store = new Map<string, string>()
  get length() {
    return this.store.size
  }
  clear() {
    this.store.clear()
  }
  getItem(key: string) {
    return this.store.get(key) ?? null
  }
  key(index: number) {
    return [...this.store.keys()][index] ?? null
  }
  removeItem(key: string) {
    this.store.delete(key)
  }
  setItem(key: string, value: string) {
    this.store.set(key, String(value))
  }
}

const local = new MemoryStorage()
const session = new MemoryStorage()

Object.defineProperty(globalThis, 'localStorage', { value: local, writable: false })
Object.defineProperty(globalThis, 'sessionStorage', { value: session, writable: false })
