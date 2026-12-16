// Termine aus Cal.com abholen (API v2) und mit den Terminen im Tool abgleichen.
// Abgefragt wird nur gelesen. Mitgeschickt wird nur der API-Schlüssel.

import { neuerDatensatz, neueFassung, aktuell, jetzt, personZuTermin } from './daten.js';

export const CAL_BASIS = 'https://api.cal.com/v2';
const VERSION_BUCHUNGEN = '2024-08-13';
const VERSION_TERMINTYPEN = '2024-06-14';
const SEITE = 100;

export class CalFehler extends Error {}

async function holen(pfad, schluessel, version, fetchFn) {
  let r;
  try {
    r = await fetchFn(CAL_BASIS + pfad, {
      headers: { Authorization: 'Bearer ' + schluessel, ...(version ? { 'cal-api-version': version } : {}) },
    });
  } catch {
    throw new CalFehler('Cal.com ist nicht erreichbar. Ist das Gerät online?');
  }
  if (r.status === 401 || r.status === 403) throw new CalFehler('Cal.com nimmt den Schlüssel nicht an. Vielleicht ist er abgelaufen. Trag auf der Seite „Sicherung“ einen neuen ein.');
  if (r.status === 429) throw new CalFehler('Cal.com bittet um eine Pause. Versuch es in einer Minute wieder.');
  if (!r.ok) throw new CalFehler(`Cal.com antwortet mit einem Fehler (${r.status}).`);
  const j = await r.json();
  if (j.status && j.status !== 'success') throw new CalFehler('Cal.com meldet einen Fehler.');
  return j;
}

// Prüft den Schlüssel. Gibt die E-Mail-Adresse oder den Benutzernamen des Kontos zurück.
export async function verbindungPruefen(schluessel, fetchFn = fetch) {
  const j = await holen('/me', schluessel, null, fetchFn);
  return (j.data && (j.data.email || j.data.username)) || '';
}

// Alle Buchungen, die im Zeitraum beginnen, auch abgesagte.
export async function buchungenAbholen(schluessel, von, bis, fetchFn = fetch) {
  const alle = [];
  for (let skip = 0; ; skip += SEITE) {
    const q = new URLSearchParams({ afterStart: von.toISOString(), beforeEnd: bis.toISOString(), take: String(SEITE), skip: String(skip), sortStart: 'asc' });
    const j = await holen('/bookings?' + q, schluessel, VERSION_BUCHUNGEN, fetchFn);
    const daten = Array.isArray(j.data) ? j.data : [];
    alle.push(...daten);
    if (daten.length < SEITE || skip > 2000) break;
  }
  return alle;
}

// Namen der Termintypen (id → Titel). Fehlt die Liste, hilft der Titel der Buchung.
export async function termintypenAbholen(schluessel, fetchFn = fetch) {
  try {
    const j = await holen('/event-types', schluessel, VERSION_TERMINTYPEN, fetchFn);
    return new Map((Array.isArray(j.data) ? j.data : []).map(e => [e.id, e.title || '']));
  } catch {
    return new Map();
  }
}

const pad = n => String(n).padStart(2, '0');
const lokalesDatum = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const lokaleZeit = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

// Die Felder, die aus Cal.com kommen. Alles andere am Termin gehört dem Tool.
export function buchungZuTermin(b, typen = new Map()) {
  const start = new Date(b.start);
  const a = (b.attendees && b.attendees[0]) || {};
  const antworten = b.bookingFieldsResponses || a.bookingFieldsResponses || {};
  const dauer = Number(b.duration) || Math.round((new Date(b.end) - start) / 60000) || 50;
  return {
    calUid: String(b.uid),
    datum: lokalesDatum(start),
    uhrzeit: lokaleZeit(start),
    dauerMin: dauer,
    name: String(a.name || '').trim(),
    email: String(a.email || '').trim(),
    telefon: String(a.phoneNumber || antworten.attendeePhoneNumber || antworten.phone || '').trim(),
    leistung: typen.get(b.eventTypeId) || (b.eventType && b.eventType.title) || String(b.title || ''),
    notiz: String(b.description || antworten.notes || '').trim(),
    calAbgesagt: b.status === 'cancelled' || b.status === 'rejected',
  };
}

const CAL_FELDER = ['datum', 'uhrzeit', 'dauerMin', 'name', 'email', 'telefon', 'leistung', 'notiz', 'calAbgesagt'];

// Gleicht Buchungen mit den Terminen im Tool ab. Gibt nur neue oder geänderte Datensätze zurück.
// Eine händische Zuordnung und ein nur im Tool abgesagter Termin bleiben erhalten.
// Termine ohne Akte werden bei jedem Abgleich neu zugeordnet, falls die Akte inzwischen da ist.
export function abgleichen(datensaetze, buchungen, typen = new Map(), zeit = jetzt()) {
  const nachUid = new Map(datensaetze.filter(s => s.art === 'termin' && aktuell(s).calUid).map(s => [aktuell(s).calUid, s]));
  const aenderungen = [];
  const bericht = { neu: 0, geaendert: 0, abgesagt: 0 };
  for (const b of buchungen) {
    const cal = buchungZuTermin(b, typen);
    const alt = nachUid.get(cal.calUid);
    if (!alt) {
      if (cal.calAbgesagt) continue;
      const t = { ...cal, quelle: 'cal.com', personId: personZuTermin(datensaetze, cal), zuordnungHaendisch: false, imToolAbgesagt: false, storniert: false };
      aenderungen.push(neuerDatensatz('termin', t, zeit));
      bericht.neu++;
      continue;
    }
    const a = aktuell(alt);
    const t = { ...a };
    for (const k of CAL_FELDER) t[k] = cal[k];
    if (!t.personId && !t.zuordnungHaendisch) t.personId = personZuTermin(datensaetze, cal);
    t.storniert = Boolean(t.calAbgesagt || t.imToolAbgesagt);
    if (JSON.stringify(t) === JSON.stringify(a)) continue;
    if (t.calAbgesagt && !a.calAbgesagt) bericht.abgesagt++; else bericht.geaendert++;
    aenderungen.push(neueFassung(alt, t, zeit));
  }
  return { aenderungen, bericht };
}

// Zeitraum „heute“ in der Zeitzone des Geräts.
export function heuteZeitraum(jetztDatum = new Date()) {
  const von = new Date(jetztDatum.getFullYear(), jetztDatum.getMonth(), jetztDatum.getDate());
  const bis = new Date(von.getFullYear(), von.getMonth(), von.getDate() + 1);
  return { von, bis };
}
