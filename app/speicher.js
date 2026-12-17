// Ablage im Browser (IndexedDB). Jede Speicherung wird sofort zurückgelesen und verglichen.

import { fingerabdruck, kopie } from './daten.js';

const DB_NAME = 'praxis-tool';
const DB_VERSION = 2;
let dbPromise = null;

function oeffnen() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((ok, fehler) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('datensaetze')) db.createObjectStore('datensaetze', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'schluessel' });
      if (!db.objectStoreNames.contains('entwuerfe')) db.createObjectStore('entwuerfe', { keyPath: 'schluessel' });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fehler(r.error);
    r.onblocked = () => fehler(new Error('Das Tool ist in einem anderen Fenster offen. Bitte dort schließen.'));
  });
  return dbPromise;
}

const anfrage = r => new Promise((ok, fehler) => { r.onsuccess = () => ok(r.result); r.onerror = () => fehler(r.error); });
const fertig = t => new Promise((ok, fehler) => { t.oncomplete = () => ok(); t.onerror = () => fehler(t.error); t.onabort = () => fehler(t.error || new Error('Speichern abgebrochen')); });

export async function alleLaden() {
  const db = await oeffnen();
  return anfrage(db.transaction('datensaetze').objectStore('datensaetze').getAll());
}

export class SpeicherFehler extends Error {}

// Schreibt Datensätze in einem Schritt und prüft danach, ob genau das gespeichert ist.
export async function schreiben(datensaetze) {
  const db = await oeffnen();
  const t = db.transaction('datensaetze', 'readwrite');
  const st = t.objectStore('datensaetze');
  for (const s of datensaetze) st.put(kopie(s));
  await fertig(t);
  const r = db.transaction('datensaetze').objectStore('datensaetze');
  const zurueck = await Promise.all(datensaetze.map(s => anfrage(r.get(s.id))));
  if (zurueck.some(x => !x) || fingerabdruck(zurueck) !== fingerabdruck(datensaetze)) {
    throw new SpeicherFehler('Beim Speichern ist etwas schiefgegangen. Bitte die Seite neu laden und nachsehen.');
  }
}

// Leert alle Datensätze und Entwürfe und prüft danach, ob wirklich nichts mehr da ist. Meta-Einträge bleiben.
export async function allesLoeschen() {
  const db = await oeffnen();
  const t = db.transaction(['datensaetze', 'entwuerfe'], 'readwrite');
  t.objectStore('datensaetze').clear();
  t.objectStore('entwuerfe').clear();
  await fertig(t);
  const r = db.transaction(['datensaetze', 'entwuerfe']);
  const rest = await Promise.all([anfrage(r.objectStore('datensaetze').count()), anfrage(r.objectStore('entwuerfe').count())]);
  if (rest[0] + rest[1] !== 0) throw new SpeicherFehler('Beim Löschen ist etwas schiefgegangen. Bitte die Seite neu laden und nachsehen.');
}

// Entwürfe: angefangene Eingaben, die noch nicht gespeichert sind. Sie bleiben nur in diesem Browser
// und kommen nicht in die Sicherung.
export async function entwuerfeLaden() {
  const db = await oeffnen();
  return anfrage(db.transaction('entwuerfe').objectStore('entwuerfe').getAll());
}

export async function entwurfSchreiben(entwurf) {
  const db = await oeffnen();
  const t = db.transaction('entwuerfe', 'readwrite');
  t.objectStore('entwuerfe').put(kopie(entwurf));
  await fertig(t);
}

export async function entwurfLoeschen(schluessel) {
  const db = await oeffnen();
  const t = db.transaction('entwuerfe', 'readwrite');
  t.objectStore('entwuerfe').delete(schluessel);
  await fertig(t);
}

export async function metaLesen(schluessel) {
  const db = await oeffnen();
  const x = await anfrage(db.transaction('meta').objectStore('meta').get(schluessel));
  return x ? x.wert : undefined;
}

export async function metaSchreiben(schluessel, wert) {
  const db = await oeffnen();
  const t = db.transaction('meta', 'readwrite');
  t.objectStore('meta').put({ schluessel, wert });
  await fertig(t);
}

// Bittet den Browser, die Daten nicht von sich aus zu löschen.
export async function dauerhaftAnfordern() {
  try {
    if (!navigator.storage?.persist) return null;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return null;
  }
}
