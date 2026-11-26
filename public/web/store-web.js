// Stockage dans le téléphone (IndexedDB) : même interface que le stockage sur disque du Mac.
const DB = 'analyse-echecs', ST = 'kv';
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((ok, ko) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ST);
    r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((ok, ko) => { const t = d.transaction(ST, mode); const s = t.objectStore(ST); const r = fn(s); t.oncomplete = () => ok(r && 'result' in r ? r.result : undefined); t.onerror = () => ko(t.error); t.onabort = () => ko(t.error); });
}
export const kv = {
  get: (k) => tx('readonly', (s) => s.get(k)),
  set: (k, v) => tx('readwrite', (s) => s.put(v, k)),
  del: (k) => tx('readwrite', (s) => s.delete(k)),
  keys: () => tx('readonly', (s) => s.getAllKeys()),
};
export const store = {
  getJSON: async (k) => (await kv.get('j:' + k)) ?? null,
  setJSON: (k, v) => kv.set('j:' + k, v),
  readAnalysis: async (id) => (await kv.get('a:' + id)) ?? null,
  writeAnalysis: (id, a) => kv.set('a:' + id, a),
  listAnalyses: async () => (await kv.keys()).filter((k) => String(k).startsWith('a:')).map((k) => k.slice(2)),
};
// demande au navigateur de ne pas effacer les données quand la place manque
try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch {}
