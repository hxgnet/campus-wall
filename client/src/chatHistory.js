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

export async function getChatHistoryCount(uid) {
  return (await allUserRecords(uid)).length;
}
