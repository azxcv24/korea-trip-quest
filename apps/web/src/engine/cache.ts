// TTL cache for public data fetched in the browser (TAGO timetables, OSRM street shapes).
// Kakao and ODsay results are never cached: their terms forbid storing results.

import { createStore, del, get, set, type UseStore } from "idb-keyval";

interface Entry<T> {
  value: T;
  expires: number;
}

export interface Cache {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, ttlS: number): Promise<void>;
  getOrFetch<T>(key: string, ttlS: number, fetch: () => Promise<T>): Promise<T>;
}

abstract class BaseCache implements Cache {
  private readonly inflight = new Map<string, Promise<unknown>>();

  protected abstract read<T>(key: string): Promise<Entry<T> | undefined>;
  protected abstract write<T>(key: string, entry: Entry<T>): Promise<void>;
  protected abstract remove(key: string): Promise<void>;

  async get<T>(key: string): Promise<T | undefined> {
    const entry = await this.read<T>(key).catch(() => undefined);
    if (entry === undefined) return undefined;
    if (entry.expires < Date.now()) {
      await this.remove(key).catch(() => {});
      return undefined;
    }
    return entry.value;
  }

  async set<T>(key: string, value: T, ttlS: number): Promise<void> {
    await this.write(key, { value, expires: Date.now() + ttlS * 1000 }).catch(() => {});
  }

  /** Cached value, or fetch it once even when many callers ask at the same time. */
  async getOrFetch<T>(key: string, ttlS: number, fetch: () => Promise<T>): Promise<T> {
    const hit = await this.get<T>(key);
    if (hit !== undefined) return hit;
    const running = this.inflight.get(key) as Promise<T> | undefined;
    if (running) return running;
    const job = fetch()
      .then(async (value) => {
        await this.set(key, value, ttlS);
        return value;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, job);
    return job;
  }
}

export class MemoryCache extends BaseCache {
  private readonly entries = new Map<string, Entry<unknown>>();

  protected async read<T>(key: string) {
    return this.entries.get(key) as Entry<T> | undefined;
  }

  protected async write<T>(key: string, entry: Entry<T>) {
    this.entries.set(key, entry);
  }

  protected async remove(key: string) {
    this.entries.delete(key);
  }
}

export class IdbCache extends BaseCache {
  private readonly store: UseStore;

  constructor(name = "korea-trip-quest-cache") {
    super();
    this.store = createStore(name, "entries");
  }

  protected read<T>(key: string) {
    return get<Entry<T>>(key, this.store);
  }

  protected write<T>(key: string, entry: Entry<T>) {
    return set(key, entry, this.store);
  }

  protected remove(key: string) {
    return del(key, this.store);
  }
}

export const browserCache = (): Cache => (typeof indexedDB === "undefined" ? new MemoryCache() : new IdbCache());
