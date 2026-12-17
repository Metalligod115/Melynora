const DB_NAME = 'melynora-youtube-audio';
const STORE = 'audio';

// Downloaded YouTube audio kept in this browser so Recent imports open without
// downloading again. Storage can be unavailable (private windows, blocked site
// data, full quota), so every call degrades to a cache miss.
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact(mode, work) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request?.result ?? null);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export async function readCachedYoutubeAudio(id) {
  try {
    const entry = await transact('readonly', (store) => store.get(id));
    return entry?.file instanceof File ? entry : null;
  } catch {
    return null;
  }
}

export async function cacheYoutubeAudio(id, { title, file }) {
  try {
    await transact('readwrite', (store) => store.put({ id, title, file, savedAt: Date.now() }));
  } catch { /* the import already succeeded; the next open just downloads again */ }
}

// Drops cached audio for videos no longer in Recent imports.
export async function pruneYoutubeAudio(keepIds) {
  const keep = new Set(keepIds);
  try {
    await transact('readwrite', (store) => {
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const current = cursor.result;
        if (!current) return;
        // Keys are a video ID, or `<id>:vocals` for its isolated vocals.
        if (!keep.has(String(current.key).split(':')[0])) current.delete();
        current.continue();
      };
      return null;
    });
  } catch { /* stale entries are harmless until the next prune */ }
}

export async function clearCachedYoutubeAudio() {
  try {
    await transact('readwrite', (store) => store.clear());
  } catch { /* nothing cached to clear */ }
}
