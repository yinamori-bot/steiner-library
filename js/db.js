// IndexedDB の薄い包み。本文・目録は 'data'、しおり・読んだ位置は 'state'、音声は 'audio' に入れる。
const DB = (() => {
  let dbp;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('steiner-library', 2);
      r.onupgradeneeded = () => {
        const db = r.result;
        for (const n of ['data', 'state', 'audio']) if (!db.objectStoreNames.contains(n)) db.createObjectStore(n);
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      const out = fn(s);
      t.oncomplete = () => res(out && 'result' in out ? out.result : out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  }
  return {
    get: (store, key) => tx(store, 'readonly', s => s.get(key)),
    put: (store, key, val) => tx(store, 'readwrite', s => { s.put(val, key); }),
    del: (store, key) => tx(store, 'readwrite', s => { s.delete(key); }),
    putMany: (store, entries) => tx(store, 'readwrite', s => { for (const [k, v] of entries) s.put(v, k); }),
    clear: store => tx(store, 'readwrite', s => { s.clear(); }),
    keys: store => tx(store, 'readonly', s => s.getAllKeys()),
  };
})();
