// Verschlüsselte Sicherungsdatei. Läuft im Browser und in Node (Web Crypto).
// Schlüssel: PBKDF2 mit SHA-256 aus dem Passwort, Verschlüsselung: AES-GCM 256 Bit.
// Innen steckt das Datenpaket aus daten.js als JSON.

import { pruefePaket } from './daten.js';

export const FORMAT_SICHERUNG = 'praxis-tool-sicherung';
export const ENDUNG = '.praxis';
const ITERATIONEN = 600000;

const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

function zuB64(bytes) {
  let s = '';
  const b = new Uint8Array(bytes);
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
function ausB64(text) {
  const s = atob(text);
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}

async function schluessel(passwort, salz, iterationen) {
  const roh = await subtle().importKey('raw', enc.encode(passwort.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salz, iterations: iterationen }, roh, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function verschluesseln(paket, passwort, { iterationen = ITERATIONEN } = {}) {
  if (!passwort) throw new Error('Ohne Passwort wird nichts gespeichert.');
  const salz = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const k = await schluessel(passwort, salz, iterationen);
  const inhalt = await subtle().encrypt({ name: 'AES-GCM', iv }, k, enc.encode(JSON.stringify(paket)));
  return JSON.stringify({
    format: FORMAT_SICHERUNG,
    version: 1,
    hinweis: 'Sicherung des Praxis-Tools. Öffnen nur im Tool mit dem Passwort.',
    erstellt: paket.erstellt,
    verfahren: { kdf: 'PBKDF2-SHA-256', iterationen, salz: zuB64(salz), chiffre: 'AES-256-GCM', iv: zuB64(iv) },
    inhalt: zuB64(inhalt),
  });
}

export class SicherungsFehler extends Error {}

// Prüft vor dem Passwort, ob die Datei überhaupt eine Sicherung sein kann. Liefert eine Fehlermeldung oder null.
export function dateiFehler(text) {
  if (!text || !text.trim()) return 'Die Datei ist leer (0 Byte). Beim Speichern ist etwas schiefgegangen, sie enthält keine Sicherung.';
  let h;
  try { h = JSON.parse(text); } catch { return 'Die Datei ist keine Sicherung des Praxis-Tools.'; }
  if (!h || h.format !== FORMAT_SICHERUNG || !h.verfahren || !h.inhalt) return 'Die Datei ist keine Sicherung des Praxis-Tools.';
  if (h.version > 1) return 'Die Sicherung stammt aus einer neueren Fassung des Tools.';
  return null;
}

export async function entschluesseln(text, passwort) {
  const fehler = dateiFehler(text);
  if (fehler) throw new SicherungsFehler(fehler);
  const h = JSON.parse(text);
  const k = await schluessel(passwort, ausB64(h.verfahren.salz), h.verfahren.iterationen);
  let roh;
  try {
    roh = await subtle().decrypt({ name: 'AES-GCM', iv: ausB64(h.verfahren.iv) }, k, ausB64(h.inhalt));
  } catch {
    throw new SicherungsFehler('Das Passwort stimmt nicht, oder die Datei ist beschädigt.');
  }
  let paket;
  try {
    paket = JSON.parse(dec.decode(roh));
  } catch {
    throw new SicherungsFehler('Die Sicherung ist beschädigt.');
  }
  const f = pruefePaket(paket);
  if (f) throw new SicherungsFehler(f);
  return paket;
}

export function dateiname(zeit = new Date()) {
  const z = n => String(n).padStart(2, '0');
  return `Praxis-Sicherung ${zeit.getFullYear()}-${z(zeit.getMonth() + 1)}-${z(zeit.getDate())} ${z(zeit.getHours())}${z(zeit.getMinutes())}${ENDUNG}`;
}
