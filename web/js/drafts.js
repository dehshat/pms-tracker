// Photos waiting to be checked. Kept on the device, so closing the app or losing signal loses nothing.
const open = () => new Promise((done, fail) => {
  const req = indexedDB.open('pms-tracker', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('drafts', { keyPath: 'id' });
  req.onsuccess = () => done(req.result);
  req.onerror = () => fail(req.error);
});

async function run(mode, work) {
  const db = await open();
  try {
    return await new Promise((done, fail) => {
      const tx = db.transaction('drafts', mode);
      const req = work(tx.objectStore('drafts'));
      tx.oncomplete = () => done(req.result);
      tx.onerror = tx.onabort = () => fail(tx.error);
    });
  } finally { db.close(); }
}

export const save = draft => run('readwrite', s => s.put(draft));
export const remove = id => run('readwrite', s => s.delete(id));
export const load = async email => (await run('readonly', s => s.getAll()))
  .filter(d => d.email === email).sort((a, b) => a.addedAt - b.addedAt);
