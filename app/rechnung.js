// Rechnungen, Praxis-Daten und Kassen-Tarife. Ohne Browser-Abhängigkeiten, läuft auch in Node (Tests).
//
// Eine Rechnung ist ein Datensatz der Art „rechnung“:
//   { typ: 'zahlung' | 'klein' | 'sammel', status: 'entwurf' | 'ausgestellt', nummer, ausgestelltAm,
//     personId, verordnungId, behandlungIds, mitNamen, berichtigt: { altId, altNummer, altDatum, grund } | null,
//     inhalt: null | { … }, storniert }
// Solange ein Entwurf keinen eigenen Inhalt hat, wird er bei jedem Anzeigen aus Akte, Verordnung und
// Behandlungen gebildet. Bearbeiten oder Ausstellen halten den Inhalt fest. Ausgestellte Rechnungen
// ändern sich nicht mehr; eine Korrektur ist eine neue Rechnung mit Verweis auf die alte.

import { DAUER_VORGABE } from './kalender.js';
import { SMS_EINSTELLUNGEN } from './sms.js';
import { aktuell, gueltig, gewerbeVon, behandlungenZu, serienLaenge, leistungenLautVerordnung, leistungenDerBehandlung, neueFassung, centZuEuro, euroZuCent, textSicher as esc, STANDARDPREISE, testpersonen, MINUTEN, mitMinuten } from './daten.js';

export const TYPEN = {
  zahlung: 'Zahlungsbestätigung',
  klein: 'Kleinbetragsrechnung',
  sammel: 'Sammelrechnung',
};

// ---------- Praxis-Daten ----------
// Ein einziger Eintrag mit fester ID, damit er beim Zusammenführen zweier Geräte derselbe bleibt.

export const PRAXIS_ID = 'praxis-daten';

export const PRAXIS_VORGABE = {
  name: '',
  beruf: 'Heilmasseur und gewerblicher Masseur',
  adresse: '',
  ort: '',
  telefon: '',
  email: '',
  bank: '',
  iban: '',
  bic: '',
  steuerMitVerordnung: 'Umsatzsteuerfrei gemäß § 6 Abs. 1 Z 19 UStG (Heilbehandlung).',
  steuerOhneVerordnung: 'Umsatzsteuerfrei aufgrund der Kleinunternehmerregelung gemäß § 6 Abs. 1 Z 27 UStG.',
  nummerAb: '',
  dauerMin: 50,
  terminMin: DAUER_VORGABE,
  hausbesuchCent: 500,
  mieteFixCent: 0,
  mieteProzent: 0,
  preise: STANDARDPREISE,
  tarife: null,
  ...SMS_EINSTELLUNGEN,
};

export function praxisSatz(datensaetze) {
  return datensaetze.find(s => s.id === PRAXIS_ID && s.art === 'praxis') || null;
}

export function praxisDaten(datensaetze) {
  const s = praxisSatz(datensaetze);
  const p = s ? aktuell(s) : {};
  return { ...PRAXIS_VORGABE, ...p, preise: { ...PRAXIS_VORGABE.preise, ...(p.preise || {}) } };
}

export function steuerhinweis(praxis, mitVerordnung) {
  return mitVerordnung ? praxis.steuerMitVerordnung : praxis.steuerOhneVerordnung;
}

// ---------- Nummern ----------
// Eine Nummernreihe für alle Belege: JJJJ-NNN, jedes Jahr wieder ab 001.

const NUMMER = /^(\d{4})-(\d{1,6})$/;

export function nummerTeile(n) {
  const m = NUMMER.exec(String(n ?? '').trim());
  return m ? { jahr: Number(m[1]), lfd: Number(m[2]) } : null;
}

export const nummerFormat = (jahr, lfd) => `${jahr}-${String(lfd).padStart(3, '0')}`;

// Belege von Testpersonen haben eine eigene Reihe: TEST-001, TEST-002 …, über alle Jahre.
const TESTNUMMER = /^TEST-(\d{1,6})$/;
export function naechsteTestNummer(datensaetze) {
  let max = 0;
  for (const s of ausgestellte(datensaetze)) { const m = TESTNUMMER.exec(String(aktuell(s).nummer || '')); if (m) max = Math.max(max, Number(m[1])); }
  return `TEST-${String(max + 1).padStart(3, '0')}`;
}

// Ein Beleg einer Testperson zählt in keiner Geld-Auswertung.
export const istTestbeleg = r => !!(r && r.inhalt && r.inhalt.test);

// Behandlungen, die für Geld zählen: gültig und nicht von einer Testperson.
export function geldBehandlungen(datensaetze) {
  const t = testpersonen(datensaetze);
  return gueltig(datensaetze, 'behandlung').filter(s => !t.has(aktuell(s).personId));
}

const ausgestellte = datensaetze => datensaetze.filter(s => s.art === 'rechnung' && aktuell(s).status === 'ausgestellt');

// Nächste freie Nummer im Jahr. nummerAb (z. B. „2026-050“) gilt als Untergrenze für dieses Jahr.
export function naechsteNummer(datensaetze, jahr, nummerAb = '') {
  let max = 0;
  for (const s of ausgestellte(datensaetze)) {
    const t = nummerTeile(aktuell(s).nummer);
    if (t && t.jahr === jahr) max = Math.max(max, t.lfd);
  }
  const ab = nummerTeile(nummerAb);
  return nummerFormat(jahr, Math.max(max + 1, ab && ab.jahr === jahr ? ab.lfd : 1));
}

// Nummern, die mehr als einmal ausgestellt wurden (z. B. auf zwei Geräten gleichzeitig).
export function doppelteNummern(datensaetze) {
  const n = new Map();
  for (const s of ausgestellte(datensaetze)) { const x = aktuell(s).nummer; n.set(x, (n.get(x) || 0) + 1); }
  return [...n].filter(([, k]) => k > 1).map(([x]) => x).sort();
}

// ---------- Beziehungen ----------

// Die ausgestellte Rechnung, die eine andere berichtigt.
export function ersetztDurch(datensaetze, rechnungId) {
  return ausgestellte(datensaetze).find(s => aktuell(s).berichtigt?.altId === rechnungId) || null;
}

// Gültige Belege einer Art zu einer Behandlung oder Verordnung: nicht verworfen, nicht berichtigt.
export function rechnungenZu(datensaetze, { typ, behandlungId, verordnungId }) {
  return gueltig(datensaetze, 'rechnung').filter(s => {
    const r = aktuell(s);
    if (typ && r.typ !== typ) return false;
    if (behandlungId && !(r.behandlungIds || []).includes(behandlungId)) return false;
    if (verordnungId && r.verordnungId !== verordnungId) return false;
    return r.status === 'entwurf' || !ersetztDurch(datensaetze, s.id);
  });
}

// Ausgestellte Kleinbetragsrechnung einer Behandlung. Mit ihr lässt sich die Behandlung keiner Verordnung mehr zuordnen.
export const kleinAusgestellt = (datensaetze, behandlungId) =>
  rechnungenZu(datensaetze, { typ: 'klein', behandlungId }).find(s => aktuell(s).status === 'ausgestellt') || null;

// Behandlungen ohne Verordnung, die einer neuen Verordnung noch zugeordnet werden können: dieselbe Person, höchstens 7 Tage alt.
export function zuordenbareBehandlungen(datensaetze, verordnungSatz, heute) {
  const v = aktuell(verordnungSatz);
  const d = new Date(heute + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - 7);
  const ab = d.toISOString().slice(0, 10);
  return gueltig(datensaetze, 'behandlung')
    .filter(s => { const b = aktuell(s); return b.personId === v.personId && !b.verordnungId && !b.storniert && b.datum >= ab && b.datum <= heute && !kleinAusgestellt(datensaetze, s.id); })
    .sort(datumSortiert);
}

// Neue Fassungen, die Behandlungen einer Verordnung zuordnen. Entwürfe von Kleinbetragsrechnungen dazu werden verworfen.
export function zuordnen(datensaetze, verordnungSatz, behandlungSaetze) {
  const v = aktuell(verordnungSatz);
  const neu = [];
  for (const s of behandlungSaetze) {
    if (kleinAusgestellt(datensaetze, s.id)) throw new Error('Für diese Behandlung ist schon eine Kleinbetragsrechnung ausgestellt.');
    neu.push(neueFassung(s, { ...aktuell(s), verordnungId: verordnungSatz.id, leistungen: leistungenLautVerordnung(v) }));
    for (const r of rechnungenZu(datensaetze, { typ: 'klein', behandlungId: s.id })) if (aktuell(r).status === 'entwurf') neu.push(neueFassung(r, { ...aktuell(r), storniert: true }));
  }
  return neu;
}

// Beleg-Nr. einer Behandlung: von Hand eingetragen, sonst die Nummer der ausgestellten Zahlungsbestätigung.
export function belegNummer(datensaetze, behandlungSatz) {
  const b = aktuell(behandlungSatz);
  if (b.belegNr) return b.belegNr;
  const z = rechnungenZu(datensaetze, { typ: 'zahlung', behandlungId: behandlungSatz.id }).find(s => aktuell(s).status === 'ausgestellt');
  return z ? aktuell(z).nummer : '';
}

// Abgeschlossene Serien ohne Sammelrechnung.
export function faelligeSammelrechnungen(datensaetze) {
  return gueltig(datensaetze, 'verordnung').filter(v => {
    const gesamt = serienLaenge(aktuell(v));
    return gesamt > 0 && behandlungenZu(datensaetze, v.id).length >= gesamt && !rechnungenZu(datensaetze, { typ: 'sammel', verordnungId: v.id }).length;
  });
}

// ---------- Inhalt ----------

// Zahlungsarten: Wert, Text auf dem Papier, kurzer Text auf Knöpfen.
export const ZAHLUNGSARTEN = [['bankomat', 'Bankomat', 'Bankomat'], ['bar', 'bar', 'bar'], ['ueberweisung', 'Überweisung', 'ÜW']];
export const zahlungArt = z => (ZAHLUNGSARTEN.some(a => a[0] === z) ? z : 'bankomat');
export const zahlungKurz = z => ZAHLUNGSARTEN.find(a => a[0] === zahlungArt(z))[1];
// Ist das Geld da? Bar und Bankomat beim Termin, Überweisung erst mit dem Häkchen.
export const bezahlt = x => zahlungArt(x.zahlung) !== 'ueberweisung' || !!x.eingegangen;

// Behandlungen mit Überweisung, die noch nicht eingegangen ist. Älteste zuerst.
export function offeneUeberweisungen(datensaetze) {
  return gueltig(datensaetze, 'behandlung')
    .filter(s => { const b = aktuell(s); return zahlungArt(b.zahlung) === 'ueberweisung' && !b.uewEingegangen; })
    .sort((a, b) => aktuell(a).datum.localeCompare(aktuell(b).datum))
    .map(s => { const b = aktuell(s); return { satz: s, personId: b.personId, datum: b.datum, betragCent: (b.preisCent || 0) + (b.hausbesuchCent || 0) }; });
}

// Titel eines Belegs: ein Beleg zum Termin, dessen Geld noch nicht da ist, ist keine Zahlungsbestätigung.
export function belegTitel(r, inhalt) {
  if (r.typ === 'zahlung' && inhalt && inhalt.positionen.some(x => !bezahlt(x))) return 'Rechnung';
  return TYPEN[r.typ];
}

const personName = p => [p.vorname, p.nachname].filter(Boolean).join(' ');
const datumSortiert = (a, b) => (aktuell(a).datum + a.angelegt).localeCompare(aktuell(b).datum + b.angelegt);

export function praxisAuszug(praxis) {
  const { name, beruf, adresse, ort, telefon, email, bank, iban, bic } = praxis;
  return { name, beruf, adresse, ort, telefon, email, bank, iban, bic };
}

function personAuszug(p, voll) {
  if (!p) return null;
  return voll ? { name: personName(p), adresse: p.adresse || '', geburtsdatum: p.geburtsdatum || '', svnr: p.svnr || '', kasse: p.kasse || '' } : { name: personName(p), adresse: '', geburtsdatum: '', svnr: '', kasse: '' };
}

// ---------- Leistungen auf die Behandlungsdauer aufgefüllt ----------
// Auf den Belegen steht die ganze Dauer der Behandlung. Die Minuten stehen im Wortlaut der Verordnung
// („Heilmassage 20 Minuten“). Den Rest bis zur Dauer bekommt die Heilmassage; ist nur Lymphdrainage verordnet,
// die Lymphdrainage; sonst kommt Heilmassage vorn dazu. Fehlt in einem Wortlaut die Minutenzahl oder ist die
// Dauer schon erreicht, bleibt alles, wie es verordnet ist.

// Dauer einer Behandlung in Minuten: eigene Angabe, sonst die Behandlungsdauer aus den Praxis-Daten.
export const behandlungsDauer = (b, praxis) => Number(b && b.dauer) || Number(praxis && praxis.dauerMin) || PRAXIS_VORGABE.dauerMin;

// Vorgabe für eine neue Behandlung: Dauer der letzten Behandlung derselben Verordnung, sonst die Praxis-Daten.
// Wortlaut des Hausbesuchs auf neuen Belegen. Früher ausgestellte zeigen weiter „Hausbesuch“.
export const HAUSBESUCH_TEXT = 'Hausbesuch, ärztlich verordnet';

// Was die Kasse für einen verordneten Hausbesuch zahlt, aus der Zeile „Hausbesuch …“ der Kassen-Tarife (Cent, sonst null).
export function hausbesuchKasseCent(praxis, kasse) {
  const i = KASSEN_SPALTEN.indexOf(kasse);
  const zeile = tarife(praxis).find(z => /^\s*hausbesuch/i.test(String(z[0])));
  if (i < 0 || !zeile) return null;
  const zahl = String(zeile[i + 1] ?? '').match(/\d+(?:[.,]\d+)?/);
  return zahl ? euroZuCent(zahl[0]) : null;
}

// Preis und Hausbesuch für eine neue Behandlung auf einer Verordnung mit Hausbesuch.
// Gibt es bei der Person schon eine Behandlung mit Hausbesuch, gilt deren Aufteilung. Sonst bleibt der Gesamtpreis
// (Preis plus Hausbesuch-Zuschlag der Praxis-Daten), der Hausbesuch bekommt mindestens den Betrag der Kasse und die
// Behandlung den Rest.
export function hausbesuchVorgabe(datensaetze, personId, kasse, preisCent, praxis = praxisDaten(datensaetze)) {
  const letzte = gueltig(datensaetze, 'behandlung')
    .filter(s => { const b = aktuell(s); return b.personId === personId && b.verordnungId && b.hausbesuchCent != null; })
    .sort(datumSortiert).pop();
  if (letzte) { const b = aktuell(letzte); return { preisCent: b.preisCent ?? 0, hausbesuchCent: b.hausbesuchCent }; }
  const gesamt = (Number(preisCent) || 0) + (Number(praxis.hausbesuchCent) || 0);
  const hb = Math.min(gesamt, Math.max(Number(praxis.hausbesuchCent) || 0, hausbesuchKasseCent(praxis, kasse) || 0));
  return { preisCent: gesamt - hb, hausbesuchCent: hb };
}

export function dauerVorgabe(datensaetze, verordnungId, praxis = praxisDaten(datensaetze)) {
  const letzte = verordnungId ? behandlungenZu(datensaetze, verordnungId).sort(datumSortiert).pop() : null;
  return letzte ? behandlungsDauer(aktuell(letzte), praxis) : behandlungsDauer(null, praxis);
}

// wortlaute: Leistungen im Wortlaut der Verordnung. Ergebnis: leistungen (aufgefüllt), hinweis (leer, wenn alles klar ist).
export function aufgefuellt(wortlaute, dauer) {
  const teile = (wortlaute || []).map(w => String(w)).filter(Boolean).map(w => { const m = w.match(MINUTEN); return { w, min: m ? Number(m[1]) : null }; });
  const ohne = teile.filter(t => t.min == null);
  const summe = teile.reduce((a, t) => a + (t.min || 0), 0);
  const rest = Number(dauer) - summe;
  const unveraendert = hinweis => ({ leistungen: teile.map(t => t.w), hinweis });
  if (!teile.length || !(Number(dauer) > 0)) return unveraendert('');
  if (ohne.length) return unveraendert(`Bei „${ohne.map(t => t.w).join('“, „')}“ steht keine Minutenzahl. Die Leistung ist nicht auf ${dauer} Minuten aufgefüllt.`);
  if (rest < 0) return unveraendert(`Laut Verordnung zusammen ${summe} Minuten, mehr als die ${dauer} Minuten der Behandlung.`);
  if (rest === 0) return unveraendert('');
  const hm = teile.findIndex(t => /heilmassage/i.test(t.w));
  const ziel = hm >= 0 ? hm : teile.every(t => /lymph/i.test(t.w)) ? 0 : -1;
  if (ziel < 0) return { leistungen: [`Heilmassage ${rest} Minuten`, ...teile.map(t => t.w)], hinweis: '' };
  return { leistungen: teile.map((t, i) => (i === ziel ? mitMinuten(t.w, t.min + rest) : t.w)), hinweis: '' };
}

function leistungAufBeleg(wortlaute, dauer) {
  const a = aufgefuellt(wortlaute, dauer);
  return { text: a.leistungen.join(' + '), hinweis: a.hinweis };
}

// Leistung je Termin auf der Sammelrechnung: die häufigste der Termine, ohne Termine die aufgefüllte Verordnung.
function haeufigsteLeistung(positionen) {
  const n = new Map();
  for (const x of positionen) n.set(x.text, (n.get(x.text) || 0) + 1);
  return [...n].reduce((best, e) => (e[1] > best[1] ? e : best), ['', 0])[0];
}

function verordnungAuszug(v, praxis, positionen = []) {
  const leistung = positionen.length ? haeufigsteLeistung(positionen) : leistungAufBeleg(leistungenLautVerordnung(v), behandlungsDauer(null, praxis)).text;
  return { datum: v.datum || '', aerztin: v.aerztin || '', diagnose: v.diagnose || '', leistung, anzahl: serienLaenge(v), hausbesuch: !!v.hausbesuch, ...(v.hausbesuch ? { hausbesuchText: HAUSBESUCH_TEXT } : {}) };
}

// Leistung auf einer Zahlungsbestätigung, deren Verordnung noch folgt: die gewählte Leistung, geschrieben wie auf
// einer Verordnung („Lymphdrainage 50 Minuten“). „Massage“ heißt mit Verordnung „Heilmassage“.
function leistungVerordnungFolgt(leistungen, dauer) {
  const namen = leistungen.map(w => String(w).replace(MINUTEN, '').replace(/[\s,]+$/, '')).filter(Boolean).map(n => (/^massage$/i.test(n) ? 'Heilmassage' : n));
  return `${namen.join(' + ') || 'Heilmassage'} ${dauer} Minuten`;
}

function position(datensaetze, s, praxis, typ = '') {
  const b = aktuell(s);
  const laut = leistungenDerBehandlung(datensaetze, b);
  const l = b.verordnungId ? leistungAufBeleg(laut, behandlungsDauer(b, praxis))
    : typ === 'zahlung' ? { text: leistungVerordnungFolgt(laut, behandlungsDauer(b, praxis)), hinweis: '' }
    : { text: laut.join(' + '), hinweis: '' };
  return {
    datum: b.datum,
    text: l.text,
    hinweis: l.hinweis,
    dauer: null,
    zahlung: zahlungArt(b.zahlung),
    eingegangen: zahlungArt(b.zahlung) === 'ueberweisung' ? !!b.uewEingegangen : true,
    beleg: belegNummer(datensaetze, s),
    betragCent: b.preisCent ?? 0,
    hausbesuchCent: b.hausbesuchCent ?? null,
    ...(b.hausbesuchCent ? { hausbesuchText: HAUSBESUCH_TEXT } : {}),
    vermerk: b.vermerk || '',
  };
}

// Bildet den Inhalt einer Rechnung aus den aktuellen Daten.
export function inhaltBilden(datensaetze, r, datum) {
  const praxis = praxisDaten(datensaetze);
  const satz = id => datensaetze.find(s => s.id === id) || null;
  const p = r.personId && satz(r.personId) ? aktuell(satz(r.personId)) : null;
  const vSatz = r.verordnungId ? satz(r.verordnungId) : null;
  const v = vSatz ? aktuell(vSatz) : null;
  const basis = { datum, praxis: praxisAuszug(praxis), person: null, verordnung: null, behandlungNr: null, positionen: [], steuerhinweis: '', ...(p && p.test === true ? { test: true } : {}) };

  if (r.typ === 'sammel') {
    const bs = vSatz ? behandlungenZu(datensaetze, vSatz.id).sort(datumSortiert) : [];
    const positionen = bs.map(s => position(datensaetze, s, praxis));
    return { ...basis, person: personAuszug(p, true), verordnung: v ? verordnungAuszug(v, praxis, positionen) : null, positionen, steuerhinweis: steuerhinweis(praxis, true), behandlungIds: bs.map(s => s.id) };
  }
  const bSatz = (r.behandlungIds || []).map(satz).find(Boolean);
  if (r.typ === 'zahlung') {
    const b = bSatz ? aktuell(bSatz) : null;
    const vz = b && b.verordnungId ? satz(b.verordnungId) : vSatz;
    const reihe = vz ? behandlungenZu(datensaetze, vz.id).sort(datumSortiert) : [];
    const nr = bSatz ? reihe.findIndex(s => s.id === bSatz.id) + 1 : 0;
    return { ...basis, person: personAuszug(p, false), verordnung: vz ? verordnungAuszug(aktuell(vz), praxis) : null, behandlungNr: nr > 0 ? nr : null, positionen: bSatz ? [position(datensaetze, bSatz, praxis, 'zahlung')] : [], steuerhinweis: steuerhinweis(praxis, true) };
  }
  // Kleinbetragsrechnung: ohne Verordnung, Name nur auf Wunsch.
  return { ...basis, person: r.mitNamen ? personAuszug(p, false) : null, positionen: bSatz ? [{ ...position(datensaetze, bSatz, praxis), beleg: '' }] : [], steuerhinweis: steuerhinweis(praxis, false) };
}

// Inhalt, wie er angezeigt wird: festgehalten oder frisch gebildet.
// Entwürfe zeigen immer die aktuellen Praxis-Daten, ausgestellte die vom Tag des Ausstellens.
export function rechnungsInhalt(datensaetze, r, heute) {
  if (!r.inhalt) return inhaltBilden(datensaetze, r, heute);
  return r.status === 'entwurf' ? { ...r.inhalt, praxis: praxisAuszug(praxisDaten(datensaetze)) } : r.inhalt;
}

export const positionSumme = x => (Number(x.betragCent) || 0) + (Number(x.hausbesuchCent) || 0);
export const summeCent = inhalt => inhalt.positionen.reduce((a, x) => a + positionSumme(x), 0);

// ---------- Kleinunternehmergrenze ----------
// Jahresumsatz brutto gegen die Grenze nach § 6 Abs. 1 Z 27 UStG. Umsätze mit Verordnung (Z 19) zählen nicht mit.
// Gezählt werden gültige Behandlungen ohne Verordnung (Preis und Hausbesuch, nach Behandlungsdatum) und
// ausgestellte Kleinbetragsrechnungen ohne Behandlung (nach Rechnungsdatum, ohne berichtigte).

export const KLEINUNTERNEHMERGRENZE_CENT = 5500000;
export const TOLERANZ_PROZENT = 10;
export const WARNUNG_AB_PROZENT = 90;

export function umsatzGewerblich(datensaetze, jahr) {
  const imJahr = d => String(d || '').slice(0, 4) === String(jahr);
  let cent = 0;
  for (const s of geldBehandlungen(datensaetze)) {
    const b = aktuell(s);
    if (gewerbeVon(b) === 'gewerblich' && imJahr(b.datum)) cent += positionSumme({ betragCent: b.preisCent, hausbesuchCent: b.hausbesuchCent });
  }
  for (const s of gueltig(datensaetze, 'rechnung')) {
    const r = aktuell(s);
    if (r.typ !== 'klein' || r.status !== 'ausgestellt' || (r.behandlungIds || []).length || !r.inhalt || istTestbeleg(r) || ersetztDurch(datensaetze, s.id)) continue;
    if (imJahr(r.inhalt.datum)) cent += summeCent(r.inhalt);
  }
  return cent;
}

// Stufe: ok, nah (ab 90 %), ueber (über der Grenze, innerhalb der Toleranz), ueberToleranz.
export function grenzeStand(cent, grenzeCent = KLEINUNTERNEHMERGRENZE_CENT) {
  const toleranzCent = grenzeCent + Math.round(grenzeCent * TOLERANZ_PROZENT / 100);
  const stufe = cent > toleranzCent ? 'ueberToleranz' : cent > grenzeCent ? 'ueber' : cent * 100 >= grenzeCent * WARNUNG_AB_PROZENT ? 'nah' : 'ok';
  return { cent, grenzeCent, toleranzCent, prozent: Math.floor(cent * 100 / grenzeCent), stufe };
}

// Daten einer ausgestellten Rechnung. Der Inhalt wird festgehalten, die Nummer vergeben.
export function ausstellen(datensaetze, r, heute) {
  if (r.status !== 'entwurf') throw new Error('Diese Rechnung ist schon ausgestellt.');
  if (r.berichtigt && !String(r.berichtigt.grund || '').trim()) throw new Error('Bitte bei „Bearbeiten“ den Grund der Berichtigung eintragen.');
  const inhalt = { ...rechnungsInhalt(datensaetze, r, heute) };
  if (!inhalt.positionen.length) throw new Error('Die Rechnung hat keine Positionen.');
  if (!r.inhalt) inhalt.datum = heute;
  const jahr = Number(String(inhalt.datum).slice(0, 4));
  if (!(jahr > 2000)) throw new Error('Das Rechnungsdatum fehlt.');
  // Ob Testbeleg, entscheidet das Häkchen der Akte beim Ausstellen.
  if (r.personId && testpersonen(datensaetze).has(r.personId)) inhalt.test = true; else delete inhalt.test;
  const nummer = inhalt.test ? naechsteTestNummer(datensaetze) : naechsteNummer(datensaetze, jahr, praxisDaten(datensaetze).nummerAb);
  const behandlungIds = inhalt.behandlungIds || r.behandlungIds || [];
  return { ...r, status: 'ausgestellt', nummer, ausgestelltAm: heute, inhalt, behandlungIds };
}

// Was vor dem Ausstellen auffallen sollte. Hindert nicht am Ausstellen.
export function pruefpunkte(r, inhalt) {
  const punkte = [];
  const pr = inhalt.praxis || {};
  if (!pr.name) punkte.push('Dein Name fehlt in den Praxis-Daten.');
  if (!pr.adresse) punkte.push('Die Adresse fehlt in den Praxis-Daten.');
  if (!pr.iban) punkte.push('Die Bankverbindung fehlt in den Praxis-Daten.');
  if (r.typ === 'sammel') {
    const p = inhalt.person;
    if (!p) punkte.push('Die Rechnung hat keine Patientin.');
    else {
      if (!p.svnr) punkte.push('Die SV-Nr. fehlt.');
      if (!p.geburtsdatum) punkte.push('Das Geburtsdatum fehlt.');
      if (!p.kasse) punkte.push('Die Kasse fehlt.');
      if (!p.adresse) punkte.push('Die Adresse der Patientin fehlt.');
    }
    const v = inhalt.verordnung;
    if (!v) punkte.push('Die Verordnung fehlt.');
    else if (v.anzahl && inhalt.positionen.length < v.anzahl) punkte.push(`Erst ${inhalt.positionen.length} von ${v.anzahl} Behandlungen.`);
  }
  const mehrere = inhalt.positionen.length > 1;
  inhalt.positionen.forEach((x, i) => {
    const wer = mehrere ? `Behandlung ${i + 1} hat` : 'Die Behandlung hat';
    if (!x.zahlung) punkte.push(`${wer} keine Zahlungsart.`);
    if (!positionSumme(x)) punkte.push(`${wer} keinen Betrag.`);
    if (r.typ === 'sammel' && !String(x.beleg || '').trim()) punkte.push(`${wer} keine Beleg-Nr.`);
    if (r.typ === 'sammel' && !bezahlt(x)) punkte.push(`Überweisung für Behandlung ${i + 1} noch nicht eingegangen.`);
  });
  for (const h of new Set(inhalt.positionen.map(x => x.hinweis).filter(Boolean))) punkte.push(h);
  return punkte;
}

// Entwurf für die Berichtigung einer ausgestellten Rechnung.
export function berichtigungEntwurf(altId, alt) {
  if (alt.status !== 'ausgestellt') throw new Error('Nur ausgestellte Rechnungen werden korrigiert.');
  return {
    typ: alt.typ, status: 'entwurf', nummer: null, ausgestelltAm: null,
    personId: alt.personId || null, verordnungId: alt.verordnungId || null, behandlungIds: [...(alt.behandlungIds || [])], mitNamen: !!alt.mitNamen,
    berichtigt: { altId, altNummer: alt.nummer, altDatum: alt.inhalt.datum, grund: '' },
    inhalt: JSON.parse(JSON.stringify(alt.inhalt)),
  };
}

// ---------- Papier ----------

const datumText = iso => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : esc(iso || ''));
const zeilen = (...x) => x.filter(Boolean).map(esc).join('<br>');

function briefkopf(pr) {
  const kontakt = [pr.telefon && `Tel. ${pr.telefon}`, pr.email].filter(Boolean).join(' · ');
  return `<div class="briefkopf"><div><b>${esc(pr.name || 'Name in den Praxis-Daten eintragen')}</b>${pr.beruf ? '<br>' + esc(pr.beruf) : ''}</div><div class="r2">${zeilen(pr.adresse, kontakt)}</div></div>`;
}

function fusszeile(pr) {
  const bank = [pr.bank, pr.iban && `IBAN ${pr.iban}`, pr.bic && `BIC ${pr.bic}`].filter(Boolean).join(' · ');
  return bank ? `<div class="fuss">Bankverbindung für Überweisungen: ${esc(bank)}</div>` : '';
}

const euro = c => esc(centZuEuro(c));

// Satz unter der Tabelle der Sammelrechnung: nichts offen, oder was noch offen ist.
function sammelZahlungssatz(inhalt) {
  const ps = inhalt.positionen;
  const offen = ps.map((x, i) => ({ x, nr: i + 1 })).filter(o => !bezahlt(o.x));
  if (!offen.length) {
    return ps.some(x => zahlungArt(x.zahlung) === 'ueberweisung')
      ? 'Alle Beträge sind bezahlt (siehe Beleg-Nr.), es ist nichts offen.'
      : 'Alle Beträge wurden bei den Terminen bezahlt (siehe Beleg-Nr.), es ist nichts offen.';
  }
  const betrag = offen.reduce((a, o) => a + positionSumme(o.x), 0);
  const termine = offen.map(o => o.nr).join(', ');
  return `Offen: ${euro(betrag)} (${offen.length === 1 ? 'Termin' : 'Termine'} ${termine}). Bitte auf das unten angegebene Konto überweisen.${offen.length < ps.length ? ' Die übrigen Beträge sind bezahlt (siehe Beleg-Nr.).' : ''}`;
}

// Dateiname beim Speichern als PDF, ohne Endung: Rechnung-26012-121226-NACHNAME (Nummer 2026-012, Datum TTMMJJ).
// Der Nachname steht nur dabei, wenn der Beleg einen Namen trägt. person: Stammdaten der Akte oder null.
// Der Beleg kennt nur den ganzen Namen. Passt er nicht mehr zur Akte, gilt das letzte Wort als Nachname.
export function pdfName(r, inhalt, person = null) {
  const t = nummerTeile(r.nummer);
  const nummer = t ? nummerFormat(t.jahr, t.lfd).slice(2).replace('-', '') : String(r.nummer || '').replace('-', '');
  const d = /^\d\d(\d\d)-(\d\d)-(\d\d)$/.exec(inhalt.datum || '');
  const ganz = inhalt.person ? String(inhalt.person.name || '').trim() : '';
  const nachname = person && ganz === personName(person) ? person.nachname || '' : ganz.split(/\s+/).slice(1).pop() || '';
  const sauber = nachname.toLocaleUpperCase('de').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
  return ['Rechnung', nummer, d && d[3] + d[2] + d[1], sauber].filter(Boolean).join('-');
}

// Das Papier einer Rechnung als HTML. r: Rechnungsdaten, inhalt: Inhalt, sonst wie angezeigt.
export function papierHtml(r, inhalt) {
  const pr = inhalt.praxis;
  const nr = r.status === 'ausgestellt' ? esc(r.nummer) : '<span class="ohnenr">(wird beim Ausstellen vergeben)</span>';
  const kopfOrt = `${esc(pr.ort)}${pr.ort ? ', ' : ''}${datumText(inhalt.datum)}`;
  const test = inhalt.test ? '<p class="testbeleg">Testbeleg, nicht gültig</p>' : '';
  const berichtigt = r.berichtigt ? `<p class="hinweis"><b>Berichtigte Rechnung.</b> Ersetzt die Rechnung Nr. ${esc(r.berichtigt.altNummer)} vom ${datumText(r.berichtigt.altDatum)}.${r.berichtigt.grund ? ` Grund: ${esc(r.berichtigt.grund)}` : ''}</p>` : '';
  const summe = summeCent(inhalt);
  const p = inhalt.person;
  const v = inhalt.verordnung;

  if (r.typ === 'sammel') {
    const hb = inhalt.positionen.some(x => x.hausbesuchCent);
    // Die Spalte Dauer gibt es nur noch auf früher ausgestellten Rechnungen.
    const mitDauer = inhalt.positionen.some(x => x.dauer);
    const sp = 5 + (hb ? 1 : 0) + (mitDauer ? 1 : 0);
    const reihen = inhalt.positionen.map((x, i) => `<tr><td>${i + 1}</td><td>${datumText(x.datum)}</td>${mitDauer ? `<td>${x.dauer ? esc(x.dauer) + ' Min.' : ''}</td>` : ''}<td>${zahlungKurz(x.zahlung)}</td><td>${esc(x.beleg)}</td>${hb ? `<td class="r">${x.hausbesuchCent ? euro(x.hausbesuchCent) : ''}</td>` : ''}<td class="r">${euro(positionSumme(x))}</td></tr>${v && x.text && x.text !== v.leistung ? `<tr class="vm"><td></td><td colspan="${sp - 1}">${esc(x.text)}</td></tr>` : ''}${x.vermerk ? `<tr class="vm"><td></td><td colspan="${sp - 1}">${esc(x.vermerk)}</td></tr>` : ''}`).join('');
    return `<article class="paper a4">${briefkopf(pr)}${test}${berichtigt}
  <div class="kopf"><p class="titel">Honorarnote Nr. ${nr}</p>${kopfOrt}</div>
  <div class="two"><div><b>Patientin</b><br>${zeilen(p && [p.name, p.geburtsdatum && `geb. ${datumText(p.geburtsdatum)}`].filter(Boolean).join(', '), p?.adresse, p && [p.svnr && `SV-Nr. ${p.svnr}`, p.kasse].filter(Boolean).join(' · '))}</div>
  <div>${v ? `<b>Ärztliche Verordnung</b> vom ${datumText(v.datum)}<br>${zeilen(v.aerztin, v.diagnose && `Diagnose: ${v.diagnose}`)}` : ''}</div></div>
  ${v ? `<p class="leist"><b>Leistung je Termin:</b> ${esc(v.leistung)}${hb ? (v.hausbesuchText ? `, dazu ${esc(v.hausbesuchText)}` : ', dazu Hausbesuch (verordnet)') : ''}${v.lautVerordnung ? `<span class="zeile2">laut Verordnung: ${esc(v.lautVerordnung)}</span>` : ''}</p>` : ''}
  <div class="scroll"><table class="kompakt"><thead><tr><th>Nr.</th><th>Datum</th>${mitDauer ? '<th>Dauer</th>' : ''}<th>Zahlung</th><th>Beleg-Nr.</th>${hb ? '<th class="r">Hausbesuch</th>' : ''}<th class="r">Betrag</th></tr></thead><tbody>${reihen}
  <tr class="tot"><td colspan="${sp - 1}">Summe, ${inhalt.positionen.length} ${inhalt.positionen.length === 1 ? 'Behandlung' : 'Behandlungen'}</td><td class="r">${euro(summe)}</td></tr></tbody></table></div>
  <p class="note">${sammelZahlungssatz(inhalt)}<br>${esc(inhalt.steuerhinweis)}</p>
  <div class="sig2"><div><div class="l">Unterschrift</div></div><div>${p && p.kasse === 'BVAEB' ? '<div class="l">Bestätigung Patientin</div>' : ''}</div></div>
  ${fusszeile(pr)}</article>`;
  }

  const titel = r.typ === 'zahlung' ? belegTitel(r, inhalt) : 'Rechnung';
  const reihen = inhalt.positionen.map(x => `<tr><td>${r.typ === 'klein' ? '1 × ' : ''}${esc(x.text)}${x.lautVerordnung ? `<span class="zeile2">laut Verordnung: ${esc(x.lautVerordnung)}</span>` : ''}${x.dauer ? `<span class="zeile2">Behandlungsdauer gesamt ${esc(x.dauer)} Minuten</span>` : ''}${x.vermerk ? `<span class="vermerk">${esc(x.vermerk)}</span>` : ''}</td><td class="r">${euro(x.betragCent)}</td></tr>${x.hausbesuchCent ? `<tr><td>${esc(x.hausbesuchText || 'Hausbesuch')}</td><td class="r">${euro(x.hausbesuchCent)}</td></tr>` : ''}`).join('');
  const x0 = inhalt.positionen[0];
  const zahlsatz = !x0 ? '' : bezahlt(x0) ? `Bezahlt: ${zahlungKurz(x0.zahlung)}. Betrag dankend erhalten.` : 'Zahlung per Überweisung auf das unten angegebene Konto erbeten.';
  const fuer = p ? `<p class="fuer"><b>${esc(p.name)}</b>${v && r.typ === 'zahlung' ? `<br><span class="klein">${inhalt.behandlungNr ? `Behandlung ${inhalt.behandlungNr} von ${v.anzahl} laut ` : 'Laut '}Verordnung vom ${datumText(v.datum)}</span>` : ''}</p>` : '';
  return `<article class="paper bon">${briefkopf(pr)}${test}${berichtigt}
  <p class="titel">${titel}</p><p class="klein nrzeile">Nr. ${nr} · ${kopfOrt}</p>
  ${fuer}
  <table><tbody>${reihen}<tr class="tot"><td>Summe</td><td class="r">${euro(summe)}</td></tr></tbody></table>
  <p class="note">${zahlsatz}<br>${esc(inhalt.steuerhinweis)}</p>
  ${fusszeile(pr)}</article>`;
}

// ---------- Kassen-Tarife ----------
// Zuschüsse pro Sitzung laut WKO „Heilmasseurzuschüsse nach Kassen 2026“. In den Praxis-Daten änderbar.

export const KASSEN_SPALTEN = ['ÖGK', 'BVAEB', 'SVS'];
export const KASSEN_TARIFE = [
  ['Heilmassage 10 Min', '5,40 €', '5,70 €', '–'],
  ['Heilmassage 20 Min', '10,60 €', '11,20 €', '5,66 € (ab 15 Min)'],
  ['Bindegewebsmassage', '4,80 € (20 Min)', '5,30 €', '15,47 € (laut Blatt, Betrag prüfen)'],
  ['Lymphdrainage 30 Min', '11,20 € (Lymphödem)', '11,90 € (Lymphödem)', '10,62 €'],
  ['Lymphdrainage 45 Min', '16,90 € (Lymphödem)', '17,70 € (Lymphödem)', '15,91 € (Lymphödem, Phlebödem mit Ulcus cruris)'],
  ['Lymphdrainage 60 Min', '–', '–', '21,22 € (wie 45 Min)'],
  ['Hausbesuch, verordnet (Zuschlag)', '21,20 €', '22,20 €', '16,20 €'],
];

export const tarife = praxis => (Array.isArray(praxis.tarife) && praxis.tarife.length ? praxis.tarife : KASSEN_TARIFE);
