// SMS an Personen mit Termin: Bestätigung nach der Buchung und Erinnerung vor dem Termin.
// Das Tool verschickt nichts selbst. Es baut Nummer und Text, geöffnet wird die SMS-App
// (am Handy) oder der Text kommt in die Zwischenablage (am PC).
//
// Am Termin steht, was schon verschickt ist:
//   sms: { bestaetigung: { am, fuer }, erinnerung: { am, fuer } }
// am: Tag des Verschickens (JJJJ-MM-TT), fuer: Datum und Uhrzeit des Termins zu diesem Zeitpunkt.
// Passt fuer nicht mehr zur Zeit des Termins, wurde er seither verschoben.

import { aktuell, angelegtAm, gueltig } from './daten.js';
import { telefonInternational } from './calcom.js';
import { namenTeilen } from './vornamen.js';
import { WOCHENTAGE, plusTage, wochentag, minuten, isoAus } from './kalender.js';

export const SMS_VORLAGEN = {
  smsBestaetigung: 'Hallo {Vorname}, danke für deine Buchung! Dein Termin: {Tag}, {Datum}, um {Uhrzeit}, {Adresse}. Bitte bring ein Handtuch zum Drauflegen mit. Falls du nicht kannst, gib mir bitte kurz Bescheid. Liebe Grüße, {Absender}',
  smsBestaetigungHausbesuch: 'Hallo {Vorname}, danke für deine Buchung! Ich komme am {Tag}, {Datum}, um {Uhrzeit} zu dir. Falls du nicht kannst, gib mir bitte kurz Bescheid. Liebe Grüße, {Absender}',
  smsErinnerung: 'Hallo {Vorname}, ich erinnere dich an deinen Termin am {Tag}, {Datum}, um {Uhrzeit}. Falls du nicht kannst, gib mir bitte kurz Bescheid. Liebe Grüße, {Absender}',
};

// Ob ein Tipp auf „SMS“ oder „Kopieren“ die SMS gleich als verschickt abhakt (in den Praxis-Daten einstellbar).
export const SMS_EINSTELLUNGEN = { ...SMS_VORLAGEN, smsGleichAbhaken: false };

export const SMS_PLATZHALTER = ['{Vorname}', '{Tag}', '{Datum}', '{Uhrzeit}', '{Adresse}', '{Absender}'];

// Wie lange nach dem Anlegen ein Termin als neue Buchung gilt, die eine Bestätigung braucht.
export const NEU_TAGE = 7;
// Eine Bestätigung, die höchstens so viele Tage vor dem Termin geschickt wurde, gilt auch als Erinnerung.
export const BESTAETIGUNG_ALS_ERINNERUNG_TAGE = 2;

export const smsSchluessel = t => `${t.datum} ${t.uhrzeit || ''}`;

export function smsTelefon(t, person) {
  return telefonInternational(person && person.telefon) || telefonInternational(t.telefon) || '';
}

// Mit welchem Namen die SMS beginnt: „In der SMS ansprechen mit“, sonst Vorname, ohne Akte geschätzt aus dem Namen der Buchung.
export const anspracheVon = (t, person) => String((person && (person.ansprache || person.vorname || person.nachname)) || namenTeilen(t.name).vorname || '').trim();

export function smsText(vorlage, t, person, praxis) {
  const [, m, d] = t.datum.split('-').map(Number);
  const werte = {
    Vorname: anspracheVon(t, person),
    Tag: WOCHENTAGE[wochentag(t.datum)],
    Datum: `${d}.${m}.`,
    Uhrzeit: t.uhrzeit || '',
    Adresse: [praxis.adresse, praxis.ort].map(x => String(x || '').trim()).filter(Boolean).join(', '),
    Absender: String(praxis.name || '').trim().split(/\s+/)[0] || '',
  };
  return String(vorlage || '').replace(/\{(\w+)\}/g, (ganz, k) => (k in werte ? werte[k] : ganz)).replace(/[ \t]+([,.!?])/g, '$1').replace(/,+/g, ',').replace(/,([.!?])/g, '$1').replace(/[ \t]*,[ \t]*$/gm, '').trim();
}

// Link, der die SMS-App mit Nummer und Text öffnet.
export const smsLink = (telefon, text) => `sms:${telefon}?body=${encodeURIComponent(text)}`;

const passt = (eintrag, t) => Boolean(eintrag && eintrag.fuer === smsSchluessel(t));

function erinnert(t) {
  const s = t.sms || {};
  if (passt(s.erinnerung, t)) return s.erinnerung;
  if (passt(s.bestaetigung, t) && s.bestaetigung.am >= plusTage(t.datum, -BESTAETIGUNG_ALS_ERINNERUNG_TAGE)) return s.bestaetigung;
  return null;
}

// Was heute für die jetzige Zeit des Termins verschickt wurde; bleibt bis Mitternacht auf der Liste.
function heuteVerschickt(t, heute) {
  const s = t.sms || {};
  return [s.erinnerung, s.bestaetigung].find(x => passt(x, t) && x.am === heute) || null;
}

// Letzter Tag, für den Erinnerungen gezeigt werden: Sonntag dieser Woche, mindestens aber morgen.
export const erinnerungBis = heute => {
  const sonntag = plusTage(heute, 6 - wochentag(heute));
  const morgen = plusTage(heute, 1);
  return sonntag > morgen ? sonntag : morgen;
};

// Alle SMS, die auf „Heute“ stehen, und ihr Stand.
// art: 'bestaetigung' (neue Buchung), 'neueZeit' (nach Verschieben), 'erinnerung', 'erledigt'.
// Offene zuerst, nach Termin sortiert, danach die erledigten.
export function smsListe(datensaetze, jetztDatum = new Date()) {
  const heute = isoAus(jetztDatum);
  const jetztMin = jetztDatum.getHours() * 60 + jetztDatum.getMinutes();
  const bis = erinnerungBis(heute);
  const neuAb = plusTage(heute, -NEU_TAGE);
  const personen = new Map(gueltig(datensaetze, 'person').map(s => [s.id, aktuell(s)]));
  const alle = datensaetze.filter(s => s.art === 'termin');
  // Bei einer Verschiebung in Cal.com entsteht ein neuer Termin; der alte verweist auf ihn.
  const vorgaenger = new Map(alle.filter(s => aktuell(s).calVerschobenAuf).map(s => [aktuell(s).calVerschobenAuf, aktuell(s)]));
  const l = [];
  for (const s of gueltig(datensaetze, 'termin')) {
    const t = aktuell(s);
    if (!t.datum || t.datum < heute) continue;
    if (t.datum === heute) { const m = minuten(t.uhrzeit); if (m != null && m < jetztMin) continue; }
    const person = t.personId ? personen.get(t.personId) || null : null;
    const sms = t.sms || {};
    const alt = t.calUid ? vorgaenger.get(t.calUid) : null;
    const frueher = sms.bestaetigung || sms.erinnerung || (alt && alt.sms && (alt.sms.bestaetigung || alt.sms.erinnerung));
    const bestaetigt = passt(sms.bestaetigung, t);
    let art = null;
    if (frueher && !bestaetigt && !passt(sms.erinnerung, t)) art = 'neueZeit';
    else if (!bestaetigt && !sms.erinnerung && isoAus(new Date(angelegtAm(s))) >= neuAb) art = 'bestaetigung';
    else if (t.datum <= bis) art = erinnert(t) ? 'erledigt' : 'erinnerung';
    else if (heuteVerschickt(t, heute)) art = 'erledigt';
    if (!art) continue;
    const fertig = art === 'erledigt' ? erinnert(t) || heuteVerschickt(t, heute) : null;
    l.push({
      satz: s, t, person, art,
      telefon: smsTelefon(t, person),
      erledigtAm: fertig ? fertig.am : null,
      erledigtWie: fertig ? (fertig === sms.erinnerung ? 'erinnert' : 'bestätigt') : null,
    });
  }
  const rang = { bestaetigung: 0, neueZeit: 0, erinnerung: 0, erledigt: 1 };
  return l.sort((a, b) => rang[a.art] - rang[b.art] || smsSchluessel(a.t).localeCompare(smsSchluessel(b.t)));
}

export const smsOffen = liste => liste.filter(e => e.art !== 'erledigt');

// Termine, die noch eine Bestätigung oder die neue Zeit per SMS brauchen (Zeichen im Kalender).
export const ohneBestaetigung = liste => new Set(liste.filter(e => e.art === 'bestaetigung' || e.art === 'neueZeit').map(e => e.satz.id));

// Welche Vorlage zu einer Art gehört. Ein erledigter Eintrag schickt nochmal, was zuletzt geschickt wurde.
// Personen mit dem Häkchen „Hausbesuch“ in den Stammdaten bekommen die Bestätigung ohne Praxisadresse.
export const vorlageFuer = (art, wie = null, person = null) => (art === 'erinnerung' || (art === 'erledigt' && wie === 'erinnert') ? 'smsErinnerung'
  : person && person.hausbesuch === true ? 'smsBestaetigungHausbesuch' : 'smsBestaetigung');

// Termin-Daten nach dem Verschicken. Eine Bestätigung oder neue Zeit wird als Bestätigung gemerkt.
export function smsMerken(t, art, heute) {
  const feld = art === 'erinnerung' ? 'erinnerung' : 'bestaetigung';
  return { ...t, sms: { ...(t.sms || {}), [feld]: { am: heute, fuer: smsSchluessel(t) } } };
}

// Termin-Daten, wenn das Häkchen wieder weggenommen wird: was für die jetzige Zeit gemerkt ist, fällt weg.
export function smsVergessen(t) {
  const sms = { ...(t.sms || {}) };
  for (const k of ['bestaetigung', 'erinnerung']) if (passt(sms[k], t)) delete sms[k];
  const n = { ...t, sms };
  if (!Object.keys(sms).length) delete n.sms;
  return n;
}
