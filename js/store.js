// Legutóbbi rajzok a webes (PWA) változatban: másolat a böngésző saját tárhelyén (IndexedDB).
const DB = 'dwgmobile', ST = 'recent', MAX_ITEMS = 15, MAX_BYTES = 60 * 1024 * 1024;

function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(ST, { keyPath: 'id' }); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function tx(mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(ST, mode);
    const st = t.objectStore(ST);
    let out;
    Promise.resolve(fn(st)).then(v => { out = v; });
    t.oncomplete = () => { db.close(); resolve(out); };
    t.onerror = () => { db.close(); reject(t.error); };
  }));
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function listRecent() {
  try {
    const all = await tx('readonly', st => req(st.getAll()));
    return (all || []).map(({ id, name, time, size }) => ({ id, name, time, size, copy: true })).sort((a, b) => b.time - a.time);
  } catch (_) { return []; }
}
export async function putRecent(name, bytes) {
  if (!bytes || bytes.length > MAX_BYTES) return;
  const id = name; // ugyanaz a fájlnév = ugyanaz a bejegyzés
  await tx('readwrite', st => { st.put({ id, name, time: Date.now(), size: bytes.length, data: new Blob([bytes]) }); });
  const list = await listRecent();
  for (const it of list.slice(MAX_ITEMS)) await delRecent(it.id);
}
export async function getRecentBytes(id) {
  const r = await tx('readonly', st => req(st.get(id)));
  if (!r) return null;
  return new Uint8Array(await r.data.arrayBuffer());
}
export async function delRecent(id) { await tx('readwrite', st => { st.delete(id); }); }
export async function clearRecentAll() { await tx('readwrite', st => { st.clear(); }); }
