'use client';

interface IdbRecord<T = unknown> {
  id: string;
  scope: string;
  key: string;
  data: T;
  updatedAt: number;
}

const DB_NAME = 'ktx_pvt_scale_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('by_scope', 'scope', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function buildRecordId(scope: string, key: string): string {
  return `${scope}::${key}`;
}

export async function getIdbSnapshot<T>(
  scope: string,
  key: string,
  maxAgeMs = 30 * 60 * 1000
): Promise<{ data: T; updatedAt: number } | undefined> {
  const db = await openCacheDb();
  if (!db) return undefined;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(buildRecordId(scope, key));
      req.onsuccess = () => {
        const rec = req.result as IdbRecord<T> | undefined;
        if (!rec || typeof rec.updatedAt !== 'number') {
          resolve(undefined);
          return;
        }
        if (maxAgeMs > 0 && Date.now() - rec.updatedAt > maxAgeMs) {
          void deleteIdbByPrefix(scope, key);
          resolve(undefined);
          return;
        }
        resolve({ data: rec.data, updatedAt: rec.updatedAt });
      };
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

export async function setIdbSnapshot<T>(
  scope: string,
  key: string,
  data: T,
  updatedAt = Date.now()
): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const rec: IdbRecord<T> = {
        id: buildRecordId(scope, key),
        scope,
        key,
        data,
        updatedAt,
      };
      store.put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function deleteIdbByPrefix(scope: string, keyOrPrefix?: string): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      if (!keyOrPrefix) {
        const index = store.index('by_scope');
        const cursorReq = index.openCursor(IDBKeyRange.only(scope));
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor) {
            cursor.delete();
            cursor.continue();
          }
        };
      } else {
        const prefix = buildRecordId(scope, keyOrPrefix);
        const cursorReq = store.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor) {
            const id = String(cursor.key || '');
            if (id === prefix || id.startsWith(prefix)) {
              cursor.delete();
            }
            cursor.continue();
          }
        };
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearAllIdbSnapshots(): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
