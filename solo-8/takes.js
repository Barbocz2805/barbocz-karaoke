(() => {
  'use strict';
  function key(value) {
    if (typeof value !== 'string' || !value.trim()) throw new TypeError('Ungültige Kennung');
    return value;
  }

  function run(mode, operation) {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) throw new Error('Lokaler Browserspeicher fehlt.');
      const open = window.indexedDB.open('barbocz-karaoke', 1);
      let blocked = false;
      open.onupgradeneeded = () => {
        open.result.createObjectStore('takes', {keyPath: 'id'}).createIndex('song', 'songId');
      };
      open.onblocked = () => {
        blocked = true;
        reject(new Error('Der Browserspeicher ist blockiert.'));
      };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        if (blocked) return db.close();
        db.onversionchange = () => db.close();
        try {
          const tx = db.transaction('takes', mode);
          const request = operation(tx.objectStore('takes'));
          // Ein erfolgreicher Schreibzugriff kann beim Commit noch am Speicherplatz scheitern.
          tx.oncomplete = () => resolve(request.result);
          tx.onabort = () => reject(tx.error || new Error('Speichervorgang abgebrochen.'));
        } catch (error) {
          reject(error);
        } finally {
          db.close(); // Die laufende Transaktion darf bis zum Ende abschließen.
        }
      };
    });
  }

  async function save({id, songId, name, title, created, start, length, blob}) {
    key(id);
    key(songId);
    if (!blob?.size) throw new Error('Leere Aufnahme.');
    // Vor der Transaktion lesen. So bleibt kein offener Vorgang über ein await bestehen.
    const data = await blob.arrayBuffer();
    const item = {id, songId, name, title, created, start, length, mime: blob.type, data};
    return run('readwrite', store => store.put(item));
  }

  async function list(songId) {
    key(songId);
    const rows = await run('readonly', store => store.index('song').getAll(songId));
    return rows.sort((a, b) => b.created - a.created)
      .map(({data, mime, ...meta}) => ({...meta, blob: new Blob([data], {type: mime})}));
  }

  async function remove(id) {
    key(id);
    return run('readwrite', store => store.delete(id));
  }

  function payload(take) {
    const nav = window.navigator;
    if (!nav.share || !nav.canShare || !take?.blob?.size) return null;
    const {name, created, blob} = take;
    const mime = blob.type.split(';')[0].trim().toLowerCase();
    const m4a = ['audio/mp4', 'audio/x-m4a', 'audio/m4a'].includes(mime);
    const filename = m4a ? name.replace(/\.[^.]*$/, '') + '.m4a' : name;
    for (const type of m4a ? ['audio/mp4', 'audio/x-m4a'] : [mime]) {
      try {
        const file = new File([blob], filename, {type, lastModified: created});
        const data = {files: [file]};
        if (nav.canShare(data)) return data;
      } catch { /* Bei fehlender Dateifreigabe bleibt der Download. */ }
    }
    return null;
  }

  function canShare(take) { return !!payload(take); }
  async function share(take) {
    const data = payload(take);
    if (!data) throw new Error('Datei bitte lokal sichern und aus dem Dateiordner teilen.');
    // Kein await vor dem Aufruf. Die Freigabe muss direkt aus dem Tastendruck erfolgen.
    return window.navigator.share(data);
  }

  window.TakeStore = Object.freeze({save, list, remove, share, canShare});
})();
