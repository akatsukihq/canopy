export type ClientDbKind = "indexeddb" | "memory" | "remote";

export interface ClientDbRecord {
  id: string;
}

/**
 * Generic collection-scoped client database adapter.
 *
 * Any tool or feature stores typed records by collection name (for example
 * `"markdown-editor:docs"` or `"workflow-studio:recipes"`). Swap `IndexedDbAdapter`
 * for a remote implementation when a user signs in without changing tool code.
 */
export interface ClientDbAdapter {
  readonly kind: ClientDbKind;
  get<T extends ClientDbRecord>(collection: string, id: string): Promise<T | null>;
  list<T extends ClientDbRecord>(collection: string): Promise<T[]>;
  put<T extends ClientDbRecord>(collection: string, record: T): Promise<void>;
  putMany<T extends ClientDbRecord>(collection: string, records: readonly T[]): Promise<void>;
  delete(collection: string, id: string): Promise<void>;
  clear(collection: string): Promise<void>;
  replaceAll<T extends ClientDbRecord>(collection: string, records: readonly T[]): Promise<void>;
}

/** Typed collection handle bound to a `ClientDbAdapter` and collection name. */
export interface CollectionClient<T extends ClientDbRecord> {
  readonly collection: string;
  readonly adapter: ClientDbAdapter;
  get(id: string): Promise<T | null>;
  list(): Promise<T[]>;
  put(record: T): Promise<void>;
  putMany(records: readonly T[]): Promise<void>;
  delete(id: string): Promise<void>;
  clear(): Promise<void>;
  replaceAll(records: readonly T[]): Promise<void>;
}

/** Creates a typed handle for one collection on any `ClientDbAdapter`. */
export function createCollectionClient<T extends ClientDbRecord>(
  adapter: ClientDbAdapter,
  collection: string,
): CollectionClient<T> {
  return {
    collection,
    adapter,
    get: (id) => adapter.get<T>(collection, id),
    list: () => adapter.list<T>(collection),
    put: (record) => adapter.put(collection, record),
    putMany: (records) => adapter.putMany(collection, records),
    delete: (id) => adapter.delete(collection, id),
    clear: () => adapter.clear(collection),
    replaceAll: (records) => adapter.replaceAll(collection, records),
  };
}

/**
 * Ephemeral in-memory `ClientDbAdapter` for tests, SSR, or restricted browser contexts.
 */
export class MemoryDbAdapter implements ClientDbAdapter {
  readonly kind: ClientDbKind = "memory";
  private readonly collections = new Map<string, Map<string, unknown>>();

  private getCollection(collection: string): Map<string, unknown> {
    let map = this.collections.get(collection);
    if (!map) {
      map = new Map<string, unknown>();
      this.collections.set(collection, map);
    }
    return map;
  }

  async get<T extends ClientDbRecord>(collection: string, id: string): Promise<T | null> {
    const map = this.collections.get(collection);
    if (!map || !map.has(id)) return null;
    return structuredClone(map.get(id)) as T;
  }

  async list<T extends ClientDbRecord>(collection: string): Promise<T[]> {
    const map = this.collections.get(collection);
    if (!map) return [];
    return Array.from(map.values(), (entry) => structuredClone(entry) as T);
  }

  async put<T extends ClientDbRecord>(collection: string, record: T): Promise<void> {
    this.getCollection(collection).set(record.id, structuredClone(record));
  }

  async putMany<T extends ClientDbRecord>(collection: string, records: readonly T[]): Promise<void> {
    const map = this.getCollection(collection);
    for (const record of records) {
      map.set(record.id, structuredClone(record));
    }
  }

  async delete(collection: string, id: string): Promise<void> {
    this.collections.get(collection)?.delete(id);
  }

  async clear(collection: string): Promise<void> {
    this.collections.delete(collection);
  }

  async replaceAll<T extends ClientDbRecord>(collection: string, records: readonly T[]): Promise<void> {
    const next = new Map<string, unknown>();
    for (const record of records) {
      next.set(record.id, structuredClone(record));
    }
    this.collections.set(collection, next);
  }
}
