// Termine aus Cal.com abholen (API v2) und mit den Terminen im Tool abgleichen,
// dazu Buchen, Verschieben und Absagen. Beim Buchen gehen nur Name, Telefon, E-Mail,
// Termintyp und Zeit an Cal.com.

import { neuerDatensatz, neueFassung, aktuell, jetzt, personZuTermin, istGeloescht } from './daten.js';

export const CAL_BASIS = 'https://api.cal.com/v2';
const VERSION_BUCHUNGEN = '2024-08-13';
const VERSION_TERMINTYPEN = '2024-06-14';
const VERSION_VERFUEGBARKEIT = '2024-06-11';
const VERSION_SCHREIBEN = '2026-02-25';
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

async function senden(pfad, schluessel, body, fetchFn) {
  let r;
  try {
    r = await fetchFn(CAL_BASIS + pfad, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + schluessel, 'cal-api-version': VERSION_SCHREIBEN, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new CalFehler('Cal.com ist nicht erreichbar. Ist das Gerät online?');
  }
  if (r.status === 401 || r.status === 403) throw new CalFehler('Cal.com nimmt den Schlüssel nicht an. Vielleicht ist er abgelaufen. Trag auf der Seite „Sicherung“ einen neuen ein.');
  if (r.status === 429) throw new CalFehler('Cal.com bittet um eine Pause. Versuch es in einer Minute wieder.');
  let j = null;
  try { j = await r.json(); } catch { j = null; }
  if (!r.ok || !j || (j.status && j.status !== 'success')) {
    const e = j && (j.error || j);
    const grund = e && (typeof e.message === 'string' ? e.message : Array.isArray(e.message) ? e.message.join(', ') : '');
    throw new CalFehler(`Cal.com lehnt ab${grund ? ': ' + grund : ` (${r.status})`}.`);
  }
  return j.data;
}

// Telefonnummer im internationalen Format, wie Cal.com sie verlangt (Österreich als Vorgabe).
export function telefonInternational(nr) {
  let t = String(nr || '').replace(/[\s\-/().]/g, '');
  if (!t) return '';
  if (t.startsWith('00')) t = '+' + t.slice(2);
  else if (t.startsWith('0')) t = '+43' + t.slice(1);
  else if (!t.startsWith('+')) t = '+43' + t;
  return /^\+\d{6,15}$/.test(t) ? t : '';
}

// Eine Buchung in Cal.com anlegen. Gibt die Buchung zurück, wie Cal.com sie liefert.
// Konflikte und Zeiten außerhalb der Arbeitszeit lässt das Tool zu; es warnt vorher selbst.
export async function buchen(schluessel, { eventTypeId, start, name, email, telefon, zeitzone }, fetchFn = fetch) {
  const tel = telefonInternational(telefon);
  const attendee = { name: String(name || '').trim(), timeZone: zeitzone || 'Europe/Vienna', language: 'de' };
  if (email) attendee.email = String(email).trim();
  if (tel) attendee.phoneNumber = tel;
  const b = await senden('/bookings', schluessel, { start: start.toISOString(), eventTypeId: Number(eventTypeId), attendee, allowConflicts: true, allowBookingOutOfBounds: true }, fetchFn);
  if (!b || !b.uid) throw new CalFehler('Cal.com hat keine Buchung zurückgegeben.');
  return b;
}

// Eine Buchung auf eine neue Zeit legen. Cal.com legt dabei eine neue Buchung an (neue uid).
export async function verschieben(schluessel, uid, start, fetchFn = fetch) {
  const b = await senden(`/bookings/${encodeURIComponent(uid)}/reschedule`, schluessel, { start: start.toISOString(), allowConflicts: true, allowBookingOutOfBounds: true }, fetchFn);
  if (!b || !b.uid) throw new CalFehler('Cal.com hat keine neue Buchung zurückgegeben.');
  return b;
}

// Eine Buchung absagen. Der Grund ist bewusst allgemein, weil Cal.com ihn der Person schickt.
export async function absagen(schluessel, uid, fetchFn = fetch) {
  await senden(`/bookings/${encodeURIComponent(uid)}/cancel`, schluessel, { cancellationReason: 'Termin abgesagt' }, fetchFn);
}

// Termintyp in Cal.com (id) zum Namen des Termintyps im Tool. typen: Map id → Titel.
export function termintypId(typen, typName, vergleich) {
  for (const [id, titel] of typen || []) if (vergleich(titel) === typName) return id;
  return null;
}

// Prüft den Schlüssel. Gibt die E-Mail-Adresse oder den Benutzernamen des Kontos zurück.
export async function verbindungPruefen(schluessel, fetchFn = fetch) {
  const j = await holen('/me', schluessel, null, fetchFn);
  return (j.data && (j.data.email || j.data.username)) || '';
}

// Alle Buchungen, die im Zeitraum beginnen, auch abgesagte. Ohne von oder bis gibt es keine Grenze.
export async function buchungenAbholen(schluessel, von, bis, fetchFn = fetch) {
  const alle = [];
  for (let skip = 0; ; skip += SEITE) {
    const q = new URLSearchParams({ take: String(SEITE), skip: String(skip), sortStart: 'asc' });
    if (von) q.set('afterStart', von.toISOString());
    if (bis) q.set('beforeEnd', bis.toISOString());
    const j = await holen('/bookings?' + q, schluessel, VERSION_BUCHUNGEN, fetchFn);
    const daten = Array.isArray(j.data) ? j.data : [];
    alle.push(...daten);
    if (daten.length < SEITE || skip > 20000) break;
  }
  return alle;
}

// Arbeitszeiten: die Standard-Verfügbarkeit aus Cal.com mit ihren Datumsüberschreibungen.
// Gibt es keine, kommt null zurück.
export async function arbeitszeitenAbholen(schluessel, fetchFn = fetch) {
  const j = await holen('/schedules', schluessel, VERSION_VERFUEGBARKEIT, fetchFn);
  const liste = Array.isArray(j.data) ? j.data : [];
  const p = liste.find(x => x.isDefault) || liste[0];
  if (!p) return null;
  const spanne = x => ({ startTime: String(x.startTime || ''), endTime: String(x.endTime || '') });
  return {
    name: String(p.name || ''),
    zeitzone: String(p.timeZone || ''),
    availability: (p.availability || []).map(a => ({ days: (a.days || []).map(String), ...spanne(a) })),
    overrides: (p.overrides || []).map(o => ({ date: String(o.date || '').slice(0, 10), ...spanne(o) })),
  };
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
    ...(b.rescheduledToUid ? { calVerschobenAuf: String(b.rescheduledToUid) } : {}),
  };
}

const CAL_FELDER = ['datum', 'uhrzeit', 'dauerMin', 'name', 'email', 'telefon', 'leistung', 'notiz', 'calAbgesagt', 'calVerschobenAuf'];

// Gleicht Buchungen mit den Terminen im Tool ab. Gibt nur neue oder geänderte Datensätze zurück.
// Eine händische Zuordnung, ein nur im Tool abgesagter Termin und Felder, die im Tool geändert wurden
// (toolEigen: Termintyp, Dauer, Name), bleiben erhalten.
// Termine ohne Akte werden bei jedem Abgleich neu zugeordnet, falls die Akte inzwischen da ist.
// datensaetze enthält auch die Löschvermerke.
export function abgleichen(datensaetze, buchungen, typen = new Map(), zeit = jetzt()) {
  const nachUid = new Map();
  for (const s of datensaetze) {
    const uid = s.art === 'termin' && aktuell(s).calUid;
    // Gibt es zur Buchung einen Löschvermerk und einen Termin, gilt der Termin.
    if (uid && !(nachUid.has(uid) && istGeloescht(s))) nachUid.set(uid, s);
  }
  const aenderungen = [];
  const bericht = { neu: 0, geaendert: 0, abgesagt: 0 };
  for (const b of buchungen) {
    const cal = buchungZuTermin(b, typen);
    const alt = nachUid.get(cal.calUid);
    // Ein gelöschter Termin (Löschvermerk mit Buchungsnummer) kommt nicht zurück.
    if (alt && istGeloescht(alt)) continue;
    if (!alt) {
      if (cal.calAbgesagt) continue;
      const t = { ...cal, quelle: 'cal.com', personId: personZuTermin(datensaetze, cal), zuordnungHaendisch: false, imToolAbgesagt: false, storniert: false };
      aenderungen.push(neuerDatensatz('termin', t, zeit));
      bericht.neu++;
      continue;
    }
    const a = aktuell(alt);
    const t = { ...a };
    const eigen = new Set(a.toolEigen || []);
    for (const k of CAL_FELDER) if (!eigen.has(k)) t[k] = cal[k];
    if (!t.personId && !t.zuordnungHaendisch) t.personId = personZuTermin(datensaetze, cal);
    t.storniert = Boolean(t.calAbgesagt || t.imToolAbgesagt);
    if (JSON.stringify(t) === JSON.stringify(a)) continue;
    if (t.calAbgesagt && !a.calAbgesagt) bericht.abgesagt++; else bericht.geaendert++;
    aenderungen.push(neueFassung(alt, t, zeit));
  }
  return { aenderungen, bericht };
}

// Zeitraum für das laufende Abholen: vier Wochen zurück und alles Kommende (bis zwei Jahre voraus).
export function abholZeitraum(jetztDatum = new Date()) {
  const von = new Date(jetztDatum.getFullYear(), jetztDatum.getMonth(), jetztDatum.getDate() - 28);
  const bis = new Date(jetztDatum.getFullYear() + 2, jetztDatum.getMonth(), jetztDatum.getDate());
  return { von, bis };
}

// Zeitraum „heute“ in der Zeitzone des Geräts.
export function heuteZeitraum(jetztDatum = new Date()) {
  const von = new Date(jetztDatum.getFullYear(), jetztDatum.getMonth(), jetztDatum.getDate());
  const bis = new Date(von.getFullYear(), von.getMonth(), von.getDate() + 1);
  return { von, bis };
}
