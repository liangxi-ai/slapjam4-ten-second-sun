// localStorage that never throws. Embedded iframes (itch.io in Safari or in
// private windows) can deny storage entirely, so we fall back to memory.

export class Store {
  constructor(namespace, backend) {
    this.prefix = `${namespace}:`;
    this.memory = new Map();
    this.backend = null;
    try {
      const b = backend === undefined ? globalThis.localStorage : backend;
      if (b) {
        const probe = `${this.prefix}probe`;
        b.setItem(probe, '1');
        b.removeItem(probe);
        this.backend = b;
      }
    } catch { /* storage denied: memory only */ }
  }

  get(key, fallback = null) {
    const k = this.prefix + key;
    try {
      const raw = this.memory.has(k) ? this.memory.get(k) : this.backend?.getItem(k);
      return raw === null || raw === undefined ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  set(key, value) {
    const k = this.prefix + key;
    const raw = JSON.stringify(value);
    try {
      if (this.backend) {
        this.backend.setItem(k, raw);
        this.memory.delete(k);
        return;
      }
    } catch { /* quota or revoked access */ }
    this.memory.set(k, raw);
  }

  // Keep the larger number. Returns true when `value` is a new record.
  record(key, value) {
    const best = Number(this.get(key, 0)) || 0;
    if (!(value > best)) return false;
    this.set(key, value);
    return true;
  }
}
