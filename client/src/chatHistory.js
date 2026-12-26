const DB_NAME = 'campus-wall-chat-history-v1';
const DB_VERSION = 1;
const STORE_NAME = 'messages';
let dbPromise;

function openChatDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          store.createIndex('byUser', 'uid', { unique: false });
          store.createIndex('byThread', ['uid', 'kind', 'threadId'], { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
  }
  return dbPromise;
}

export async function loadChatMessages(uid, kind, threadId) {
  const db = await openChatDb();
  if (!db || !uid) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const index = tx.objectStore(STORE_NAME).index('byThread');
      const request = index.getAll([String(uid), kind, String(threadId)]);
      request.onsuccess = () => resolve((request.result || []).map((row) => row.message).filter(Boolean));
      request.onerror = () => resolve([]);
    } catch { resolve([]); }
  });
}

export async function saveChatMessages(uid, kind, threadId, messages) {
  const db = await openChatDb();
  if (!db || !uid || !Array.isArray(messages)) return false;
  const rows = messages.filter((m) => m && m.id != null).slice(-5000);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const message of rows) {
        store.put({
          key: [String(uid), kind, String(threadId), String(message.id)].join(':'),
          uid: String(uid),
          kind,
          threadId: String(threadId),
          message,
          updatedAt: Date.now(),
        });
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch { resolve(false); }
  });
}

function hasBody(message) {
  if (!message || message.recalled) return false;
  return !!(
    (typeof message.content === 'string' && message.content.length) ||
    (Array.isArray(message.media) && message.media.length) ||
    message.share_type || message.shareType ||
    message.original_content ||
    message.original_media
  );
}

export function mergeChatMessages(remote, local) {
  const map = new Map();
  for (const item of Array.isArray(local) ? local : []) {
    if (item && item.id != null) map.set(String(item.id), item);
  }
  for (const item of Array.isArray(remote) ? remote : []) {
    if (!item || item.id == null) continue;
    const old = map.get(String(item.id));
    if (old && !item.recalled && item.body_pruned_at && hasBody(old)) {
      map.set(String(item.id), { ...old, ...item,
        content: old.content || item.content || '',
        media: (Array.isArray(old.media) && old.media.length) ? old.media : item.media,
        share_type: old.share_type || item.share_type,
        share_id: old.share_id || item.share_id,
        body_pruned_at: item.body_pruned_at,
      });
    } else {
      map.set(String(item.id), { ...(old || {}), ...item });
    }
  }
  const result = [...map.values()].sort((a, b) => Number(a.id) - Number(b.id));
  const byId = new Map(result.map((m) => [String(m.id), m]));
  return result.map((message) => {
    if (!message.quote_id || message.quote_content) return message;
    const quoted = byId.get(String(message.quote_id));
    if (!quoted) return message;
    return {
      ...message,
      quote_content: quoted.recalled ? '' : (quoted.content || message.quote_content || ''),
      quote_from_uid: message.quote_from_uid || quoted.from_uid,
      quote_recalled: !!quoted.recalled,
    };
  });
}

async function allUserRecords(uid) {
  const db = await openChatDb();
  if (!db || !uid) return [];
  return new Promise((resolve) => {
    try {
      const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).index('byUser').getAll(String(uid));
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => resolve([]);
    } catch { resolve([]); }
  });
}

export async function exportChatHistoryFile(uid) {
  if (!uid) throw new Error('请先登录');
  const rows = await allUserRecords(uid);
  const payload = {
    format: 'campus-wall-chat-history',
    version: 1,
    uid: String(uid),
    exportedAt: new Date().toISOString(),
    messages: rows.map((row) => ({
      kind: row.kind,
      threadId: row.threadId,
      message: row.message,
    })),
  };
  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = '校园墙聊天记录-' + String(uid) + '-' + new Date().toISOString().slice(0, 10) + '.json';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return rows.length;
}

export async function importChatHistoryFile(uid, file) {
  if (!uid) throw new Error('请先登录');
  if (!file) throw new Error('请选择聊天记录备份文件');
  const payload = JSON.parse(await file.text());
  if (payload?.format !== 'campus-wall-chat-history' || payload?.version !== 1 || !Array.isArray(payload.messages)) {
    throw new Error('备份文件格式不正确或版本不受支持');
  }
  if (String(payload.uid) !== String(uid)) {
    throw new Error('备份文件所属 UID 与当前登录账号不一致');
  }
  const grouped = new Map();
  for (const row of payload.messages) {
    if (!row || !['dm', 'group'].includes(row.kind) || row.threadId == null || !row.message?.id) continue;
    const key = row.kind + ':' + String(row.threadId);
    if (!grouped.has(key)) grouped.set(key, { kind: row.kind, threadId: String(row.threadId), messages: [] });
    grouped.get(key).messages.push(row.message);
  }
  let saved = 0;
  for (const group of grouped.values()) {
    const ok = await saveChatMessages(uid, group.kind, group.threadId, group.messages);
    if (!ok) throw new Error('本机存储空间不足或 IndexedDB 不可用，导入未能完成');
    saved += group.messages.length;
  }
  return saved;
}


const LEGACY_CACHE_DB = 'campus-wall-local';
const LEGACY_CACHE_STORE = 'queries';
const LEGACY_CACHE_PREFIX = 'campus-wall:query:v1:';

function parseLegacyChatKey(fullKey, uid) {
  const scopePrefix = LEGACY_CACHE_PREFIX + 'user:' + String(uid) + ':';
  if (typeof fullKey !== 'string' || !fullKey.startsWith(scopePrefix)) return null;
  const resourceKey = fullKey.slice(scopePrefix.length);
  const splitAt = resourceKey.indexOf(':');
  if (splitAt < 0) return null;
  const resource = resourceKey.slice(0, splitAt);
  const query = resourceKey.slice(splitAt + 1);
  const params = new URLSearchParams(query);
  if (resource === 'conversation') {
    const threadId = params.get('uid');
    return threadId ? { kind: 'dm', threadId } : null;
  }
  if (resource === 'group-messages') {
    const threadId = params.get('id');
    return threadId ? { kind: 'group', threadId } : null;
  }
  return null;
}

async function readLegacyQueryEntries(uid) {
  const found = [];
  const add = (key, entry) => {
    const target = parseLegacyChatKey(key, uid);
    if (!target || !Array.isArray(entry?.data)) return;
    const messages = entry.data.filter((message) => message && message.id != null);
    if (messages.length) found.push({ ...target, messages });
  };

  // First read localStorage; it is synchronous and may hold full conversations.
  try {
    const prefix = LEGACY_CACHE_PREFIX + 'user:' + String(uid) + ':';
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key || !key.startsWith(prefix)) continue;
      try {
        const entry = JSON.parse(localStorage.getItem(key) || 'null');
        add(key, entry);
      } catch { /* keep scanning other cache entries */ }
    }
  } catch { /* localStorage may be unavailable in private mode */ }

  // Then scan the previous app-wide IndexedDB cache, where oversized entries lived.
  if (typeof indexedDB !== 'undefined') {
    await new Promise((resolve) => {
      let request;
      try { request = indexedDB.open(LEGACY_CACHE_DB, 1); }
      catch { resolve(); return; }
      request.onupgradeneeded = () => {
        // Match the old queryCache schema so this recovery scan never creates an incompatible DB.
        const db = request.result;
        if (!db.objectStoreNames.contains(LEGACY_CACHE_STORE)) {
          db.createObjectStore(LEGACY_CACHE_STORE, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(LEGACY_CACHE_STORE)) {
          db.close();
          resolve();
          return;
        }
        try {
          const read = db.transaction(LEGACY_CACHE_STORE, 'readonly')
            .objectStore(LEGACY_CACHE_STORE).getAll();
          read.onsuccess = () => {
            for (const row of read.result || []) add(row?.key, row?.entry);
            db.close();
            resolve();
          };
          read.onerror = () => { db.close(); resolve(); };
        } catch { db.close(); resolve(); }
      };
      request.onerror = () => resolve();
      request.onblocked = () => resolve();
    });
  }
  return found;
}

const legacyMigrationPromises = new Map();
export function migrateLegacyChatCache(uid) {
  if (!uid) return Promise.resolve({ conversations: 0, messages: 0 });
  const userKey = String(uid);
  if (legacyMigrationPromises.has(userKey)) return legacyMigrationPromises.get(userKey);
  const task = (async () => {
    const entries = await readLegacyQueryEntries(userKey);
    const grouped = new Map();
    for (const entry of entries) {
      const key = entry.kind + ':' + entry.threadId;
      if (!grouped.has(key)) grouped.set(key, { kind: entry.kind, threadId: entry.threadId, messages: [] });
      grouped.get(key).messages.push(...entry.messages);
    }
    let messagesSaved = 0;
    for (const group of grouped.values()) {
      const existing = await loadChatMessages(userKey, group.kind, group.threadId);
      const merged = mergeChatMessages(existing, group.messages);
      if (await saveChatMessages(userKey, group.kind, group.threadId, merged)) {
        messagesSaved += merged.length;
      }
    }
    return { conversations: grouped.size, messages: messagesSaved };
  })();
  legacyMigrationPromises.set(userKey, task);
  return task;
}

export async function getChatHistoryCount(uid) {
  return (await allUserRecords(uid)).length;
}
