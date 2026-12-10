/**
 * 离线只读缓存（IndexedDB）。
 *
 * ## 为什么缓存的是 IndexedDB 而不是 localStorage
 *
 * 改造前数据就在 localStorage 里，容量只有 5MB，而且会被 Safari ITP 清掉。
 * 现在真相源是服务端的 SQLite 文件，浏览器这边只剩一份**只读副本**，
 * 放在 IndexedDB 里：容量大得多、且不会被「清缓存」顺手带走
 * （不同浏览器策略不同，但 IndexedDB 通常比 localStorage 少被自动清理）。
 *
 * ## 它是缓存，不是真相源
 *
 * 写操作**永远**不写这里。后端不可达时，前端只读缓存并禁用所有写入口。
 * 万一用户在这个状态下改了什么，恢复连接后会被服务端数据覆盖——
 * 所以横幅必须明确写「只读」，写入口必须真的禁用，不能只是提示。
 */

const DB_NAME = 'navhub';
const DB_VERSION = 1;
const STORE_NAME = 'bootstrap';
const KEY = 'latest';

function openDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

/** 写入最近一次成功拉取的全量数据。 */
export async function writeBootstrapCache(payload: unknown): Promise<void> {
  const db = await openDatabase();
  if (!db) {
    return;
  }
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(payload, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
  db.close();
}

/** 读取缓存的全量数据；没有缓存或读失败返回 null。 */
export async function readBootstrapCache<T>(): Promise<T | null> {
  const db = await openDatabase();
  if (!db) {
    return null;
  }
  const result = await new Promise<T | null>((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const request = tx.objectStore(STORE_NAME).get(KEY);
    request.onsuccess = () => resolve((request.result as T) ?? null);
    request.onerror = () => resolve(null);
  });
  db.close();
  return result;
}

/** 清掉缓存（登出时用：不该让下一个人看到上一个人的数据）。 */
export async function clearBootstrapCache(): Promise<void> {
  const db = await openDatabase();
  if (!db) {
    return;
  }
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  db.close();
}
