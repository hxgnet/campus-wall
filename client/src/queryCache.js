import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clearLocalNotifications } from './notificationHistory.js';

const PREFIX = 'campus-wall:query:v1:';
const SESSION_EVENT = 'campus-wall:query-session';
const MAX_AGE = 5 * 365 * 24 * 60 * 60 * 1000;
const MAX_ITEM_SIZE = 1500 * 1024;
const MAX_TOTAL_SIZE = 8 * 1024 * 1024;
const MAX_ENTRIES = 400;
const memory = new Map();
const DB_NAME = 'campus-wall-local';
const DB_STORE = 'queries';
const CACHE_PREFS_KEY = 'campus-wall:cache-preferences';
const MEDIA_CACHE_NAME = 'campus-wall-media-v4';
const DEFAULT_CACHE_PREFS = { posts: true, profiles: true, messages: true, groups: true, media: true, activities: true, store: true, notifications: true, friends: true };
let dbPromise;
function openCacheDB() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) dbPromise = new Promise((resolve) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
  return dbPromise;
}
async function readIDB(full) {
  const db = await openCacheDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).get(full);
      req.onsuccess = () => resolve(validEntry(req.result?.entry) ? req.result.entry : null);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}
async function writeIDB(full, entry) {
  const db = await openCacheDB();
  if (!db) return;
  try {
    await new Promise((resolve) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).put({ key: full, entry });
      tx.oncomplete = resolve; tx.onerror = resolve; tx.onabort = resolve;
    });
  } catch { /* IndexedDB unavailable or quota reached */ }
}
async function deleteIDB(prefix) {
  const db = await openCacheDB();
  if (!db) return;
  try {
    await new Promise((resolve) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      const store = tx.objectStore(DB_STORE);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        if (!prefix || cursor.key.includes(':' + prefix)) cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = resolve; tx.onerror = resolve; tx.onabort = resolve;
    });
  } catch { /* ignore */ }
}

const inflight = new Map();
let generation = 0;
let writesSincePrune = 0;

export function getCachedQueryData(key) {
  const entry = readEntry(currentScope(), key);
  return entry ? entry.data : null;
}

export function makeQueryKey(resource, params = {}) {
  const query = new URLSearchParams(
    Object.entries(params)
      .filter(([, value]) => value !== undefined && value !== null)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => [key, String(value)])
  ).toString();
  return query ? `${resource}:${query}` : resource;
}


export function getCachePreferences() {
  try { return { ...DEFAULT_CACHE_PREFS, ...JSON.parse(localStorage.getItem(CACHE_PREFS_KEY) || '{}') }; }
  catch { return { ...DEFAULT_CACHE_PREFS }; }
}
export function setCachePreference(name, enabled) {
  const next = { ...getCachePreferences(), [name]: !!enabled };
  try { localStorage.setItem(CACHE_PREFS_KEY, JSON.stringify(next)); } catch {}
  try { window.dispatchEvent(new CustomEvent('campus-wall-cache-settings')); } catch {}
  if (name === 'media' && typeof navigator !== 'undefined') navigator.serviceWorker?.controller?.postMessage({ type: 'SET_CACHE_PREFS', media: !!enabled });
  return next;
}
function cacheCategory(key) {
  const value = String(key || '');
  let decoded = value;
  try { decoded = decodeURIComponent(value); } catch {}
  if (decoded.includes('活动')) return 'activities';
  if (/^(posts|post:|categories|posts:)/.test(value)) return 'posts';
  if (/^(profile|profile-follows|user:)/.test(value)) return 'profiles';
  if (/^(hub:conversations|messages|conversation)/.test(value)) return 'messages';
  if (/^(hub:groups|group:|group-messages)/.test(value)) return 'groups';
  if (/^(activities|activity)/.test(value)) return 'activities';
  if (/^(sticker-market|store|sticker:|my-stickers)/.test(value)) return 'store';
  if (/^(notifications|notification)/.test(value)) return 'notifications';
  if (/^(friends|friend:|intimacy|friend-requests)/.test(value)) return 'friends';
  return null;
}
export function isCacheEnabled(name) {
  return name === 'media' ? getCachePreferences().media : (name ? getCachePreferences()[name] !== false : true);
}
export async function getLocalCacheInfo() {
  let queryBytes = 0, queryItems = 0;
  const db = await openCacheDB();
  if (db) await new Promise((resolve) => {
    try {
      const tx = db.transaction(DB_STORE, 'readonly');
      const req = tx.objectStore(DB_STORE).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        queryItems += 1;
        try { queryBytes += new Blob([JSON.stringify(cursor.value.entry)]).size; } catch {}
        cursor.continue();
      };
      tx.oncomplete = resolve; tx.onerror = resolve;
    } catch { resolve(); }
  });
  let mediaItems = 0, mediaBytes = 0;
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(MEDIA_CACHE_NAME);
      const keys = await cache.keys();
      mediaItems = keys.length;
      for (const request of keys) {
        const response = await cache.match(request);
        const blob = response && await response.clone().blob().catch(() => null);
        mediaBytes += blob ? blob.size : 0;
      }
    } catch {}
  }
  return { queryItems, queryBytes, mediaItems, mediaBytes, totalBytes: queryBytes + mediaBytes };
}
export async function clearLocalCache(category = 'all') {
  const matches = (key) => {
    if (category === 'all') return true;
    const parts = String(key).replace(PREFIX, '').split(':');
    const normalized = (parts[0] === 'user' ? parts.slice(2) : parts.slice(1)).join(':');
    return cacheCategory(normalized) === category;
  };
  const db = await openCacheDB();
  if (db) await new Promise((resolve) => {
    try {
      const tx = db.transaction(DB_STORE, 'readwrite');
      const req = tx.objectStore(DB_STORE).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        if (matches(cursor.key)) cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = resolve; tx.onerror = resolve; tx.onabort = resolve;
    } catch { resolve(); }
  });
  for (const key of [...memory.keys()]) if (matches(key)) memory.delete(key);
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(PREFIX) && matches(key)) keys.push(key);
    }
    keys.forEach((key) => localStorage.removeItem(key));
  } catch {}
  if (category === 'all' || category === 'media') {
    if (typeof caches !== 'undefined') {
      try {
        const names = await caches.keys();
        const targets = names.filter((name) => {
          const owned = name.startsWith('campus-wall-') || name.startsWith('szxyq-');
          return owned && (category === 'all' || /-media-/.test(name));
        });
        await Promise.all(targets.map((name) => caches.delete(name)));
      } catch {}
    }
    if (category === 'all' && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      try {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((registration) => registration.unregister()));
      } catch {}
    }
  }
  if (category === 'all' || category === 'notifications') await clearLocalNotifications();
  try { window.dispatchEvent(new CustomEvent(SESSION_EVENT)); } catch {}
}
function currentScope() {
  try {
    if (!localStorage.getItem('token')) return 'anonymous';
    const user = JSON.parse(localStorage.getItem('user_info') || 'null');
    return user && user.uid ? `user:${user.uid}` : null;
  } catch {
    return null;
  }
}

function fullKey(scope, key) {
  return `${PREFIX}${scope}:${key}`;
}

function matchesPrefix(full, prefix) {
  return !prefix || full.includes(`:${prefix}`);
}

function validEntry(entry) {
  return entry && entry.version === 1 && entry.expiresAt > Date.now()
    && Object.prototype.hasOwnProperty.call(entry, 'data');
}

function removeStored(full) {
  memory.delete(full);
  try { localStorage.removeItem(full); } catch { /* 存储不可用时仍保留内存模式 */ }
}

function readEntry(scope, key) {
  if (!scope) return null;
  const full = fullKey(scope, key);
  const cached = memory.get(full);
  if (validEntry(cached)) return cached;
  if (cached) memory.delete(full);
  try {
    const raw = localStorage.getItem(full);
    if (!raw) return null;
    const entry = JSON.parse(raw);
    if (!validEntry(entry)) {
      localStorage.removeItem(full);
      return null;
    }
    memory.set(full, entry);
    return entry;
  } catch {
    try { localStorage.removeItem(full); } catch { /* ignore */ }
    return null;
  }
}

function storedEntries() {
  const entries = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(PREFIX)) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        const entry = JSON.parse(raw);
        if (!validEntry(entry)) { localStorage.removeItem(key); continue; }
        entries.push({ key, raw, entry });
      } catch { localStorage.removeItem(key); }
    }
  } catch { /* 隐私模式等场景退化为内存缓存 */ }
  return entries;
}

function pruneStorage() {
  const entries = storedEntries().sort((a, b) => a.entry.updatedAt - b.entry.updatedAt);
  let total = entries.reduce((sum, item) => sum + item.raw.length, 0);
  while (entries.length > MAX_ENTRIES || total > MAX_TOTAL_SIZE) {
    const oldest = entries.shift();
    if (!oldest) break;
    total -= oldest.raw.length;
    try { localStorage.removeItem(oldest.key); } catch { /* ignore */ }
    memory.delete(oldest.key);
  }
}

function writeEntry(scope, key, data, persist = true) {
  const category = cacheCategory(key);
  if (category && !isCacheEnabled(category)) persist = false;
  if (!scope) return;
  const now = Date.now();
  const entry = { version: 1, updatedAt: now, expiresAt: now + MAX_AGE, data };
  const full = fullKey(scope, key);
  memory.set(full, entry);
  if (!persist) return;
  writeIDB(full, entry);
  try {
    const raw = JSON.stringify(entry);
    if (raw.length > MAX_ITEM_SIZE) return;
    try {
      localStorage.setItem(full, raw);
    } catch (err) {
      if (err && err.name !== 'QuotaExceededError') return;
      pruneStorage();
      try { localStorage.setItem(full, raw); } catch { return; }
    }
    writesSincePrune += 1;
    if (writesSincePrune >= 20) {
      writesSincePrune = 0;
      pruneStorage();
    }
  } catch { /* 序列化或存储失败不影响页面渲染 */ }
}

function sharedFetch(scope, key, fetcher, persist) {
  const full = scope ? fullKey(scope, key) : null;
  if (full && inflight.has(full)) return inflight.get(full).promise;
  const startGeneration = generation;
  const promise = Promise.resolve()
    .then(fetcher)
    .then((data) => {
      if (startGeneration === generation) writeEntry(scope, key, data, persist);
      return data;
    });
  if (full) inflight.set(full, { promise, generation: startGeneration });
  promise.finally(() => {
    if (full && inflight.get(full)?.promise === promise) inflight.delete(full);
  }).catch(() => {});
  return promise;
}

export function invalidateQueries(prefix = '') {
  generation += 1;
  for (const key of memory.keys()) {
    if (key.startsWith(PREFIX) && matchesPrefix(key, prefix)) memory.delete(key);
  }
  for (const key of inflight.keys()) {
    if (matchesPrefix(key, prefix)) inflight.delete(key);
  }
  deleteIDB(prefix);
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(PREFIX) && matchesPrefix(key, prefix)) keys.push(key);
    }
    keys.forEach((key) => localStorage.removeItem(key));
  } catch { /* ignore */ }
}

export function clearQueryCache() {
  invalidateQueries();
  try { window.dispatchEvent(new CustomEvent(SESSION_EVENT)); } catch { /* 非浏览器环境 */ }
}

// 预缓存：优先使用本机已有缓存，只有缺失或过旧时才请求后端
// 直接写入本地缓存（用于轮询到的新消息、已读状态等非 Hook 场景）
export function writeCachedQuery(key, data, options = {}) {
  const scope = currentScope();
  if (!scope) return;
  writeEntry(scope, key, data, options.persist !== false);
}

export function prefetchQuery(key, fetcher, options = {}) {
  const scope = currentScope();
  if (!scope) return Promise.resolve(null);
  const { persist = true, maxAge = 10 * 60 * 1000 } = options;
  const entry = readEntry(scope, key);
  if (entry && Date.now() - entry.updatedAt < maxAge) return Promise.resolve(entry.data);
  return (async () => {
    const durable = entry || await readIDB(fullKey(scope, key));
    if (durable) {
      memory.set(fullKey(scope, key), durable);
      if (Date.now() - durable.updatedAt < maxAge) return durable.data;
    }
    return sharedFetch(scope, key, fetcher, persist);
  })().catch(() => null);
}

export function useCachedQuery(key, fetcher, options = {}) {
  const { enabled = true, persist = true, staleWhileRevalidate = false, staleTime = 5 * 60 * 1000 } = options;
  const [sessionVersion, setSessionVersion] = useState(0);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [result, setResult] = useState(null);
  const resultRef = useRef(null);
  resultRef.current = result;
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const scope = currentScope();
  const cached = useMemo(() => readEntry(scope, key), [scope, key, sessionVersion]);

  useEffect(() => {
    const onSession = () => setSessionVersion((value) => value + 1);
    const onStorage = (event) => {
      if (!event.key || event.key === 'token' || event.key === 'user_info' || event.key.startsWith(PREFIX)) onSession();
    };
    window.addEventListener(SESSION_EVENT, onSession);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(SESSION_EVENT, onSession);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (!enabled) {
      setResult({ key, scope, data: null, loading: false, validating: false, error: null });
      return () => { active = false; };
    }
    let snapshot = readEntry(scope, key);
    const previous = resultRef.current;
    const previousData = previous && previous.key === key && previous.scope === scope ? previous.data : null;
    // 近期缓存先展示，后台同步校验；过期缓存仍等待服务器，避免长期显示已删除内容。
    const initialData = staleWhileRevalidate && snapshot && Date.now() - snapshot.updatedAt <= staleTime
      ? snapshot.data : null;
    const startGeneration = generation;
    setResult({ key, scope, data: initialData, loading: initialData === null || initialData === undefined, validating: true, error: null });
    if (!snapshot && initialData == null && scope) {
      readIDB(fullKey(scope, key)).then((durable) => {
        if (!active || !durable || startGeneration !== generation) return;
        memory.set(fullKey(scope, key), durable);
        setResult((prev) => prev && prev.key === key && prev.scope === scope && prev.data == null
          ? { key, scope, data: durable.data, loading: false, validating: true, error: null } : prev);
      });
    }
    sharedFetch(scope, key, fetcherRef.current, persist)
      .then((data) => {
        if (!active) return;
        if (startGeneration !== generation) {
          setResult((prev) => prev && prev.key === key ? { ...prev, loading: false, validating: false } : prev);
          return;
        }
        setResult({ key, scope, data, loading: false, validating: false, error: null });
      })
      .catch((error) => {
        if (!active) return;
        if (error && (error.status === 404 || error.status === 410)) removeStored(fullKey(scope, key));
        // 服务器校验失败时不再回退展示旧缓存：旧缓存可能包含已被管理员或其他设备删除的数据。
        removeStored(fullKey(scope, key));
        deleteIDB(fullKey(scope, key));
        setResult({ key, scope, data: null, loading: false, validating: false, error });
      });
    return () => { active = false; };
  }, [key, scope, enabled, persist, reloadVersion, sessionVersion]);

  const reload = useCallback(() => setReloadVersion((value) => value + 1), []);
  const updateData = useCallback((updater) => {
    setResult((prev) => {
      const current = prev && prev.key === key && prev.scope === scope ? prev.data : readEntry(scope, key)?.data;
      if (current === null || current === undefined) {
        // 首次加载尚未完成时允许直接用完整数据建立缓存（如刚发出的第一条消息）
        if (typeof updater === 'function') return prev;
        writeEntry(scope, key, updater, persist);
        return { key, scope, data: updater, loading: false, validating: false, error: null };
      }
      const data = typeof updater === 'function' ? updater(current) : updater;
      writeEntry(scope, key, data, persist);
      return { key, scope, data, loading: false, validating: false, error: null };
    });
  }, [key, scope, persist]);

  const matches = result && result.key === key && result.scope === scope;
  const data = matches ? result.data : cached?.data ?? null;
  const hasData = data !== null && data !== undefined;
  return {
    data,
    loading: enabled && !hasData && (matches ? result.loading : true),
    validating: enabled && (matches ? result.validating : false),
    error: matches ? result.error : null,
    reload,
    updateData,
  };
}
