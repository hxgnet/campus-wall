const DB_NAME = 'campus-wall-notification-history-v1';
const STORE_NAME = 'notifications';
let dbPromise;

function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) dbPromise = new Promise((resolve) => {
    let request;
    try { request = indexedDB.open(DB_NAME, 1); } catch { resolve(null); return; }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        store.createIndex('byUser', 'uid', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return dbPromise;
}

export async function loadLocalNotifications(uid) {
  const db = await openDb();
  if (!db || !uid) return [];
  return new Promise((resolve) => {
    try {
      const request = db.transaction(STORE_NAME, 'readonly')
        .objectStore(STORE_NAME).index('byUser').getAll(String(uid));
      request.onsuccess = () => resolve((request.result || []).map((row) => row.notification).filter(Boolean)
        .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()));
      request.onerror = () => resolve([]);
    } catch { resolve([]); }
  });
}

export async function saveLocalNotifications(uid, notifications) {
  const db = await openDb();
  if (!db || !uid || !Array.isArray(notifications)) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const notification of notifications) {
        if (!notification || notification.id == null) continue;
        store.put({ key: String(uid) + ':' + String(notification.id), uid: String(uid), notification, updatedAt: Date.now() });
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch { resolve(false); }
  });
}

export async function clearLocalNotifications(uid) {
  const db = await openDb();
  if (!db) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const request = uid
        ? store.index('byUser').openCursor(String(uid))
        : store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = resolve; tx.onerror = resolve; tx.onabort = resolve;
    } catch { resolve(); }
  });
}

export async function getLocalNotificationCount(uid) {
  return (await loadLocalNotifications(uid)).length;
}
