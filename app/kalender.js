// Rechnen für den Kalender, ohne Browser-Abhängigkeiten (läuft auch in Node).
// Datumsangaben sind lokale Kalendertage als 'JJJJ-MM-TT', Uhrzeiten 'HH:MM', Zeitspannen in Minuten ab Mitternacht.

import { aktuell, gueltig, laufendeVerordnung, zaehler } from './daten.js';

export const DAUER_VORGABE = 60;
export const WOCHENTAGE = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
export const WOCHENTAGE_KURZ = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
export const MONATE = ['Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const TAGE_EN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const pad = n => String(n).padStart(2, '0');
export const isoAus = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const datumAus = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
export const plusTage = (iso, n) => { const d = datumAus(iso); d.setDate(d.getDate() + n); return isoAus(d); };
export const plusMonate = (iso, n) => { const d = datumAus(iso); return isoAus(new Date(d.getFullYear(), d.getMonth() + n, 1)); };
export const wochentag = iso => (datumAus(iso).getDay() + 6) % 7;
export const montagVon = iso => plusTage(iso, -wochentag(iso));
export const minuten = z => { const m = /^(\d{1,2}):(\d{2})/.exec(String(z || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
export const uhrzeit = m => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

// Kalenderwoche nach ISO 8601.
export function kalenderwoche(iso) {
  const d = datumAus(plusTage(iso, 3 - wochentag(iso)));
  const j = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d - j) / 86400000 - 3 + ((j.getDay() + 6) % 7)) / 7);
}

// Tage, die der Monat von iso in einem Raster ab Montag braucht (volle Wochen).
export function monatsRaster(iso) {
  const erster = iso.slice(0, 8) + '01';
  const start = montagVon(erster);
  const d = datumAus(erster);
  const tage = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const n = Math.ceil((wochentag(erster) + tage) / 7) * 7;
  return Array.from({ length: n }, (_, i) => plusTage(start, i));
}

// ---------- Arbeitszeiten ----------
// plan: Verfügbarkeit aus Cal.com { availability: [{ days, startTime, endTime }], overrides: [{ date, startTime, endTime }] }.
// Gibt es für den Tag eine Datumsüberschreibung, gilt nur sie. Ist sie leer (Beginn nicht vor Ende), ist der Tag frei.

export function arbeitszeiten(plan, iso) {
  if (!plan) return null;
  const spanne = x => [minuten(x.startTime), minuten(x.endTime) === 0 && minuten(x.startTime) > 0 ? 1440 : minuten(x.endTime)];
  const ueber = (plan.overrides || []).filter(o => o.date === iso);
  const roh = ueber.length ? ueber.map(spanne) : (plan.availability || []).filter(a => (a.days || []).includes(TAGE_EN[wochentag(iso)])).map(spanne);
  return vereinigen(roh.filter(([a, b]) => a != null && b != null && b > a));
}

function vereinigen(spannen) {
  const s = [...spannen].sort((x, y) => x[0] - y[0]);
  const aus = [];
  for (const [a, b] of s) {
    const l = aus[aus.length - 1];
    if (l && a <= l[1]) l[1] = Math.max(l[1], b); else aus.push([a, b]);
  }
  return aus;
}

// Freie Lücken in den Arbeitszeiten, die mindestens dauer Minuten lang sind.
export function luecken(zeiten, belegt, dauer = DAUER_VORGABE) {
  const g = [];
  const b = vereinigen(belegt);
  for (const [a, e] of zeiten || []) {
    let c = a;
    for (const [s, f] of b) {
      if (f <= a || s >= e) continue;
      if (s > c) g.push([c, s]);
      c = Math.max(c, f);
    }
    if (e > c) g.push([c, e]);
  }
  return g.filter(([a, e]) => e - a >= dauer);
}

// Wie viele Termine in die Lücken passen. Der Puffer steckt in der Termindauer.
export const freiePlaetze = (lueckenListe, dauer = DAUER_VORGABE) => lueckenListe.reduce((n, [a, e]) => n + Math.floor((e - a) / dauer), 0);

export const innerhalb = (zeiten, von, bis) => (zeiten || []).some(([a, e]) => von >= a && bis <= e);

// ---------- Termine ----------

export const terminDauer = t => Number(t.dauerMin) || DAUER_VORGABE;
export const terminSpanne = t => { const a = minuten(t.uhrzeit); return a == null ? null : [a, a + terminDauer(t)]; };

// Gültige Termine, die sich am selben Tag mit der Spanne überschneiden (ohne den Termin ausserId).
export function ueberschneidungen(datensaetze, datum, von, bis, ausserId = null) {
  return gueltig(datensaetze, 'termin').filter(s => {
    if (s.id === ausserId) return false;
    const t = aktuell(s);
    const sp = terminSpanne(t);
    return t.datum === datum && sp && sp[0] < bis && sp[1] > von;
  });
}

// Ist jede Verordnung schon voll, zählen weitere Termine zur jüngsten (und sind dann zu viele).
function juengsteVerordnung(datensaetze, pid) {
  return gueltig(datensaetze, 'verordnung').filter(s => aktuell(s).personId === pid)
    .sort((a, b) => String(aktuell(b).datum || '').localeCompare(String(aktuell(a).datum || '')))[0] || null;
}

// Welche Behandlung der laufenden Verordnung ein Termin voraussichtlich wird.
// Gezählt werden die gemachten Behandlungen und davor liegende offene Termine. Offen ist ein Termin
// ab morgen, oder heute, solange an diesem Tag noch keine Behandlung gespeichert ist.
// Ergebnis: Map Termin-ID → { nr, gesamt, letzte, zuViele }. Termine ohne laufende Verordnung fehlen.
export function terminNummern(datensaetze, heute) {
  const aus = new Map();
  const nachPerson = new Map();
  const behandeltAm = new Set(gueltig(datensaetze, 'behandlung').map(s => aktuell(s).personId + '|' + aktuell(s).datum));
  for (const s of gueltig(datensaetze, 'termin')) {
    const t = aktuell(s);
    if (!t.personId || !t.datum) continue;
    const offen = t.datum > heute || (t.datum === heute && !behandeltAm.has(t.personId + '|' + t.datum));
    if (!offen) continue;
    if (!nachPerson.has(t.personId)) nachPerson.set(t.personId, []);
    nachPerson.get(t.personId).push(s);
  }
  for (const [pid, liste] of nachPerson) {
    const v = laufendeVerordnung(datensaetze, pid) || juengsteVerordnung(datensaetze, pid);
    if (!v) continue;
    const z = zaehler(datensaetze, v);
    liste.sort((a, b) => (aktuell(a).datum + (aktuell(a).uhrzeit || '')).localeCompare(aktuell(b).datum + (aktuell(b).uhrzeit || '')));
    liste.forEach((s, i) => {
      const nr = z.gemacht + i + 1;
      aus.set(s.id, { nr, gesamt: z.gesamt, letzte: nr === z.gesamt, zuViele: nr > z.gesamt, verordnungId: v.id });
    });
  }
  return aus;
}

// Abgesagt heißt: storniert, aber nicht wegen einer Verschiebung in Cal.com.
export const istAbgesagt = t => Boolean(t.storniert && !t.calVerschobenAuf);

// Eine Verschiebung, festgehalten am Termin: von wann auf wann, wo und wann verschoben wurde.
export const verschiebung = (t, datum, uhrzeit, wo, am) => ({ vonDatum: t.datum, vonUhrzeit: t.uhrzeit || '', aufDatum: datum, aufUhrzeit: uhrzeit, wo, am });

// Was mit den Terminen einer Person passiert ist: abgesagte Termine und Verschiebungen, neueste zuerst.
// Verschiebungen in Cal.com selbst erkennt das Tool am Verweis des alten Termins auf den neuen.
export function terminVerlauf(datensaetze, personId) {
  const termine = datensaetze.filter(s => s.art === 'termin');
  const nachUid = new Map(termine.filter(s => aktuell(s).calUid).map(s => [aktuell(s).calUid, aktuell(s)]));
  const l = [];
  for (const s of termine) {
    const t = aktuell(s);
    if (t.personId !== personId) continue;
    for (const v of t.verschiebungen || []) l.push({ art: 'verschoben', id: s.id, datum: v.vonDatum, uhrzeit: v.vonUhrzeit, aufDatum: v.aufDatum, aufUhrzeit: v.aufUhrzeit, wo: v.wo });
    if (t.calVerschobenAuf) {
      const neu = nachUid.get(t.calVerschobenAuf);
      l.push({ art: 'verschoben', id: s.id, datum: t.datum, uhrzeit: t.uhrzeit || '', aufDatum: neu ? neu.datum : '', aufUhrzeit: neu ? neu.uhrzeit || '' : '', wo: 'cal.com' });
    } else if (istAbgesagt(t)) {
      l.push({ art: 'abgesagt', id: s.id, datum: t.datum, uhrzeit: t.uhrzeit || '', wo: t.calAbgesagt ? 'cal.com' : 'tool' });
    }
  }
  return l.sort((a, b) => (b.datum + b.uhrzeit).localeCompare(a.datum + a.uhrzeit));
}
