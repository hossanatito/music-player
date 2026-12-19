/*
 * Imported music lives in IndexedDB on this device: the audio files themselves,
 * their tags and their cover art. window.MPDB
 */
window.MPDB = (() => {
  "use strict";
  const NAME = "musicplyr";
  const VERSION = 1;
  const STORES = ["tracks", "albums"];
  let opening = null;

  function open() {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        if (!window.indexedDB) return reject(new Error("IndexedDB is not available"));
        const req = indexedDB.open(NAME, VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          STORES.forEach((s) => db.objectStoreNames.contains(s) || db.createObjectStore(s, { keyPath: "id" }));
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error("The music database is open in another tab"));
      });
      opening.catch(() => (opening = null));
    }
    return opening;
  }

  async function run(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("Storage full or blocked"));
    });
  }

  return {
    available: () => !!window.indexedDB,
    all: (store) => run(store, "readonly", (s) => s.getAll()),
    put: (store, value) => run(store, "readwrite", (s) => s.put(value)),
    del: (store, id) => run(store, "readwrite", (s) => s.delete(id)),
  };
})();
