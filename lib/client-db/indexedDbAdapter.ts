import Dexie, { type DexieOptions, type EntityTable } from "dexie";

import { type ClientDbAdapter, type ClientDbKind, type ClientDbRecord, MemoryDbAdapter } from "./adapter.ts";

const DEFAULT_DB_NAME = "canopy-client-db";

type StoredRecordRow = {
  key: string;
  collection: string;
  id: string;
  updatedAt: number;
  value: unknown;
};

function makeKey(collection: string, id: string): string {
  return `${collection}\0${id}`;
}

class CanopyClientDatabase extends Dexie {
  records!: EntityTable<StoredRecordRow, "key">;

  constructor(dbName: string, options?: DexieOptions) {
    super(dbName, options);
    this.version(1).stores({
      records: "&key, collection, [collection+updatedAt]",
    });
  }
}

export type IndexedDbAdapterOptions = {
  dbName?: string;
  indexedDB?: IDBFactory;
  IDBKeyRange?: typeof IDBKeyRange;
};

/**
 * Reusable browser `ClientDbAdapter` backed by Dexie (IndexedDB).
 *
 * Uses a single indexed `records` table partitioned by `collection` so any Canopy
 * tool can store typed documents, drafts, or state without per-tool DB schemas.
 */
export class IndexedDbAdapter implements ClientDbAdapter {
  readonly kind: ClientDbKind = "indexeddb";
  private readonly db: CanopyClientDatabase;

  constructor(options: IndexedDbAdapterOptions = {}) {
    const dexieOptions: DexieOptions = {};
    if (options.indexedDB) dexieOptions.indexedDB = options.indexedDB;
    if (options.IDBKeyRange) dexieOptions.IDBKeyRange = options.IDBKeyRange;
    this.db = new CanopyClientDatabase(options.dbName ?? DEFAULT_DB_NAME, dexieOptions);
  }

  /** Opens and validates the underlying IndexedDB database. */
  async ready(): Promise<void> {
    await this.db.open();
  }

  /** Closes the underlying IndexedDB connection. */
  close(): void {
    this.db.close();
  }

  async get<T extends ClientDbRecord>(collection: string, id: string): Promise<T | null> {
    const row = await this.db.records.get(makeKey(collection, id));
    return row ? (row.value as T) : null;
  }

  async list<T extends ClientDbRecord>(collection: string): Promise<T[]> {
    const rows = await this.db.records.where("collection").equals(collection).toArray();
    return rows.map((row) => row.value as T);
  }

  async put<T extends ClientDbRecord>(collection: string, record: T): Promise<void> {
    await this.db.records.put({
      key: makeKey(collection, record.id),
      collection,
      id: record.id,
      updatedAt: Date.now(),
      value: record,
    });
  }

  async putMany<T extends ClientDbRecord>(collection: string, records: readonly T[]): Promise<void> {
    if (records.length === 0) return;
    const now = Date.now();
    await this.db.records.bulkPut(
      records.map((record) => ({
        key: makeKey(collection, record.id),
        collection,
        id: record.id,
        updatedAt: now,
        value: record,
      })),
    );
  }

  async delete(collection: string, id: string): Promise<void> {
    await this.db.records.delete(makeKey(collection, id));
  }

  async clear(collection: string): Promise<void> {
    await this.db.records.where("collection").equals(collection).delete();
  }

  async replaceAll<T extends ClientDbRecord>(collection: string, records: readonly T[]): Promise<void> {
    const now = Date.now();
    await this.db.transaction("rw", this.db.records, async () => {
      await this.db.records.where("collection").equals(collection).delete();
      if (records.length > 0) {
        await this.db.records.bulkPut(
          records.map((record) => ({
            key: makeKey(collection, record.id),
            collection,
            id: record.id,
            updatedAt: now,
            value: record,
          })),
        );
      }
    });
  }
}

let defaultAdapterPromise: Promise<ClientDbAdapter> | null = null;

/**
 * Resolves the shared browser `ClientDbAdapter` (Dexie-backed `IndexedDbAdapter`),
 * falling back to `MemoryDbAdapter` only if IndexedDB cannot open.
 * Pass a remote `ClientDbAdapter` when a user signs in for online saves.
 */
export function resolveClientDbAdapter(): Promise<ClientDbAdapter> {
  if (!defaultAdapterPromise) {
    defaultAdapterPromise = (async () => {
      if (typeof globalThis !== "undefined" && typeof globalThis.indexedDB !== "undefined") {
        const adapter = new IndexedDbAdapter();
        try {
          await adapter.ready();
          return adapter;
        } catch {
          // Restricted browser context where IndexedDB cannot open.
        }
      }
      return new MemoryDbAdapter();
    })();
  }
  return defaultAdapterPromise;
}
