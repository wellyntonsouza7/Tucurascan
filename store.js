/* Armazenamento local (IndexedDB). Tudo fica no aparelho. */
const Store = (() => {
  let dbp; const mem = new Map(); let noDb = false;
  const open = () => dbp ||= new Promise((res, rej) => { const r = indexedDB.open('tucurascan', 1); r.onupgradeneeded = () => r.result.createObjectStore('lots', { keyPath: 'id' }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = async (mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction('lots', mode), q = fn(t.objectStore('lots')); t.oncomplete = () => res(q.result); t.onerror = t.onabort = () => rej(t.error); }); };
  // fotos como ArrayBuffer: Safari antigo tem defeito com Blob no IndexedDB
  const pack = async l => ({ ...l, animals: await Promise.all(l.animals.map(async a => ({ ...a, blob: undefined, buf: a.blob ? await a.blob.arrayBuffer() : a.buf || null }))) });
  const unpack = l => ({ ...l, animals: l.animals.map(a => ({ ...a, buf: undefined, blob: a.buf ? new Blob([a.buf], { type: 'image/jpeg' }) : null })) });
  async function save(l) { mem.set(l.id, l); if (noDb) return; try { const p = await pack(l); await tx('readwrite', s => s.put(p)); } catch (e) { noDb = true; throw e; } }
  async function all() { let d = []; try { d = (await tx('readonly', s => s.getAll())).map(unpack); } catch { noDb = true; } for (const l of mem.values()) if (!d.some(x => x.id === l.id)) d.push(l); return d.sort((a, b) => b.date - a.date); }
  async function del(id) { mem.delete(id); try { await tx('readwrite', s => s.delete(id)); } catch { } }
  const DEF = { farm: '', sound: true, vibrate: true, record: true, target: 'auto', started: false, gid: null, seenTips: false };
  const settings = () => { try { return { ...DEF, ...JSON.parse(localStorage.getItem('ts.settings')) }; } catch { return { ...DEF }; } };
  const set = p => { try { localStorage.setItem('ts.settings', JSON.stringify({ ...settings(), ...p })); } catch { } };
  // lotes e pastos cadastrados
  const groups = () => { try { return JSON.parse(localStorage.getItem('ts.groups')) || []; } catch { return []; } };
  const setGroups = g => { try { localStorage.setItem('ts.groups', JSON.stringify(g)); } catch { } };
  // o que a IA aprendeu com as correções (fica mesmo se a contagem for apagada)
  const memory = () => { try { return { lots: [], samples: [], ...JSON.parse(localStorage.getItem('ts.learn')) }; } catch { return { lots: [], samples: [] }; } };
  const setMemory = m => { try { m ? localStorage.setItem('ts.learn', JSON.stringify(m)) : localStorage.removeItem('ts.learn'); } catch { } };
  // histórico das versões anteriores
  async function migrate() { try { const old = JSON.parse(localStorage.getItem('tucurascan.history.v1')); if (!old) return; for (const r of old) await save({ id: 'v1-' + r.date, date: r.date, mode: r.mode, durMs: r.durMs || 0, lot: r.note || '', note: '', expected: null, extra: r.total, animals: [], events: r.events || [] }); localStorage.removeItem('tucurascan.history.v1'); } catch { } }
  return { save, all, del, settings, set, groups, setGroups, memory, setMemory, migrate, total: l => Math.max(0, l.animals.filter(a => !a.off).length + (l.extra || 0)) };
})();
