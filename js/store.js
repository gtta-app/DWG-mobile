// Legutóbbi rajzok a webes (PWA) változatban: másolat a böngésző saját tárhelyén (IndexedDB).
const DB = 'dwgmobile', ST = 'recent', PH = 'photos', MAX_ITEMS = 15, MAX_BYTES = 60 * 1024 * 1024;

function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains(ST)) db.createObjectStore(ST, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(PH)) db.createObjectStore(PH, { keyPath: 'id' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function tx(mode, fn, store = ST) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const st = t.objectStore(store);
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

// ---- Fotónapló: a helyadattal készült fényképek (kicsinyített kép + bélyegkép + adatok) ----
// rec: { id, name, time, lat, lon, alt, acc, src, note, drawing, img: Blob, thumb: Blob }
export async function putPhoto(rec) { await tx('readwrite', st => { st.put(rec); }, PH); }
export async function listPhotos() {
  try {
    const all = await tx('readonly', st => req(st.getAll()), PH);
    return (all || []).map(({ img, ...m }) => ({ ...m, size: img ? img.size : 0 })).sort((a, b) => b.time - a.time);
  } catch (_) { return []; }
}
export async function getPhoto(id) { return tx('readonly', st => req(st.get(id)), PH); }
export async function delPhoto(id) { await tx('readwrite', st => { st.delete(id); }, PH); }
